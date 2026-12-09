#include "browser_auth.h"

#include <flutter/method_result_functions.h>
#include <flutter/standard_method_codec.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>

#include <array>
#include <cwchar>
#include <memory>
#include <string>
#include <variant>

#include "browser_auth_urls.h"

namespace browser_auth {
namespace {
constexpr ULONG_PTR kAuthCopyData = 0x4d434131;
// ASSOCF_IS_PROTOCOL in the Windows SDK; older cross-compile headers omit it.
constexpr ASSOCF kProtocolAssociation = static_cast<ASSOCF>(0x00001000);
constexpr wchar_t kProtocol[] = L"com.onrender.minecord-8vg2";
constexpr wchar_t kProtocolKey[] =
    L"Software\\Classes\\com.onrender.minecord-8vg2";
constexpr wchar_t kOpenCommand[] =
    L"Software\\Classes\\com.onrender.minecord-8vg2\\shell\\open\\command";

std::wstring ExecutablePath(DWORD pid) {
  std::array<wchar_t, 32768> path;
  const auto capacity = static_cast<DWORD>(path.size());
  if (pid == GetCurrentProcessId()) {
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), capacity);
    if (length == 0 || length >= capacity) return {};
    return std::wstring(path.data(), length);
  }
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!process) return {};
  DWORD length = capacity;
  const BOOL ok = QueryFullProcessImageNameW(process, 0, path.data(), &length);
  CloseHandle(process);
  if (!ok || length == 0 || length >= capacity) return {};
  return std::wstring(path.data(), length);
}

bool OpenValidatedBrowserUrl(HWND owner, const std::string& url) {
  // The validated URL is ASCII, with no whitespace, escapes, shell syntax
  // except query delimiters, or arbitrary host. ShellExecute takes the URL
  // as a verb target, not a shell command or command argument.
  const std::wstring wide(url.begin(), url.end());
  const auto result = ShellExecuteW(owner, L"open", wide.c_str(), nullptr,
                                    nullptr, SW_SHOWNORMAL);
  return reinterpret_cast<INT_PTR>(result) > 32;
}
}  // namespace

bool IsRegisteredForThisExecutable() {
  const auto executable = ExecutablePath(GetCurrentProcessId());
  if (executable.empty()) return false;
  const auto expected = L"\"" + executable + L"\" --browser-auth-return \"%1\"";

  std::array<wchar_t, 32768> command{};
  DWORD bytes = static_cast<DWORD>(command.size() * sizeof(wchar_t));
  if (RegGetValueW(HKEY_CURRENT_USER, kOpenCommand, nullptr, RRF_RT_REG_SZ,
                   nullptr, command.data(), &bytes) != ERROR_SUCCESS ||
      bytes != (expected.size() + 1) * sizeof(wchar_t) ||
      _wcsicmp(command.data(), expected.c_str()) != 0) {
    return false;
  }
  DWORD marker_bytes = 0;
  if (RegGetValueW(HKEY_CURRENT_USER, kProtocolKey, L"URL Protocol",
                   RRF_RT_REG_SZ, nullptr, nullptr, &marker_bytes) !=
      ERROR_SUCCESS) {
    return false;
  }
  std::array<wchar_t, 96> marker{};
  marker_bytes = static_cast<DWORD>(marker.size() * sizeof(wchar_t));
  if (RegGetValueW(HKEY_CURRENT_USER, kProtocolKey, L"MineCordStandalonePreview",
                   RRF_RT_REG_SZ, nullptr, marker.data(), &marker_bytes) !=
          ERROR_SUCCESS ||
      std::wstring_view(marker.data()) != L"browser-sign-in-v1") {
    return false;
  }
  // A Windows per-user default or policy can override Classes. Require the
  // effective protocol command to resolve to this executable too.
  command.fill(L'\0');
  DWORD characters = static_cast<DWORD>(command.size());
  return AssocQueryStringW(kProtocolAssociation, ASSOCSTR_COMMAND, kProtocol,
                           L"open", command.data(), &characters) == S_OK &&
         _wcsicmp(command.data(), expected.c_str()) == 0;
}

// Only called after the user picks a sign-in provider. Never replace a
// handler owned by another build, app, or administrator.
bool EnableForThisExecutable() {
  if (IsRegisteredForThisExecutable()) return true;
  const auto executable = ExecutablePath(GetCurrentProcessId());
  if (executable.empty() ||
      executable.find_first_of(L"%\"") != std::wstring::npos) return false;
  for (wchar_t ch : executable) {
    if (ch < 32) return false;
  }

  wchar_t existing[32768]{};
  DWORD count = _countof(existing);
  if (AssocQueryStringW(kProtocolAssociation, ASSOCSTR_COMMAND, kProtocol,
                       L"open", existing, &count) == S_OK) return false;

  HKEY protocol = nullptr;
  DWORD disposition = 0;
  if (RegCreateKeyExW(HKEY_CURRENT_USER, kProtocolKey, 0, nullptr, 0,
                     KEY_SET_VALUE | KEY_CREATE_SUB_KEY, nullptr, &protocol,
                     &disposition) != ERROR_SUCCESS) return false;
  if (disposition != REG_CREATED_NEW_KEY) {
    RegCloseKey(protocol);
    return false;
  }
  const auto write = [](HKEY key, const wchar_t* name,
                        const std::wstring& value) {
    return RegSetValueExW(
        key, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()),
        static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t))) ==
        ERROR_SUCCESS;
  };
  const auto command = L"\"" + executable + L"\" --browser-auth-return \"%1\"";
  HKEY open = nullptr;
  const bool written =
      write(protocol, nullptr, L"URL:MineCord Preview browser sign-in") &&
      write(protocol, L"MineCordStandalonePreview", L"browser-sign-in-v1") &&
      RegCreateKeyExW(protocol, L"shell\\open\\command", 0, nullptr, 0,
                      KEY_SET_VALUE, nullptr, &open, nullptr) == ERROR_SUCCESS &&
      write(open, nullptr, command) &&
      write(protocol, L"URL Protocol", L"");
  if (open) RegCloseKey(open);
  RegCloseKey(protocol);
  SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
  if (written && IsRegisteredForThisExecutable()) return true;
  // We only enter this path for the key created by this invocation.
  RegDeleteTreeW(HKEY_CURRENT_USER, kProtocolKey);
  SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
  return false;
}

bool ForwardActivation(std::string_view url) {
  if (!IsBrowserReturn(url) || !IsRegisteredForThisExecutable()) return false;
  const HWND destination =
      FindWindowW(L"FLUTTER_RUNNER_WIN32_WINDOW", kWindowTitle);
  if (!destination) return false;

  DWORD pid = 0;
  GetWindowThreadProcessId(destination, &pid);
  if (pid == 0 || pid == GetCurrentProcessId()) return false;
  const auto destination_path = ExecutablePath(pid);
  const auto own_path = ExecutablePath(GetCurrentProcessId());
  if (destination_path.empty() || own_path.empty() ||
      _wcsicmp(own_path.c_str(), destination_path.c_str()) != 0) {
    return false;
  }

  COPYDATASTRUCT message{kAuthCopyData, static_cast<DWORD>(url.size()),
                         const_cast<char*>(url.data())};
  // Permit normal activation, but let the receiver decide whether a valid
  // pending sign-in exists. Never wait indefinitely for another process.
  AllowSetForegroundWindow(pid);
  DWORD_PTR receiver_result = 0;
  return SendMessageTimeoutW(destination, WM_COPYDATA, 0,
                             reinterpret_cast<LPARAM>(&message),
                             SMTO_ABORTIFHUNG | SMTO_BLOCK, 1200,
                             &receiver_result) != 0 &&
         receiver_result != 0;
}

BrowserAuth::BrowserAuth(flutter::BinaryMessenger* messenger, HWND owner)
    : owner_(owner),
      channel_(messenger, "net.minecord/browser-auth",
               &flutter::StandardMethodCodec::GetInstance()) {
  using Value = flutter::EncodableValue;
  channel_.SetMethodCallHandler(
      [this](const auto& call, std::unique_ptr<flutter::MethodResult<Value>> result) {
        if (call.method_name() == "isReady") {
          result->Success(Value(IsRegisteredForThisExecutable()));
        } else if (call.method_name() == "enableForSignIn") {
          result->Success(Value(EnableForThisExecutable()));
        } else if (call.method_name() == "openWebApp") {
          const auto opened = reinterpret_cast<INT_PTR>(ShellExecuteW(
              owner_, L"open", L"https://minecord-8vg2.onrender.com/app",
              nullptr, nullptr, SW_SHOWNORMAL));
          result->Success(Value(opened > 32));
        } else if (call.method_name() == "supportsMinecraftLink") {
          result->Success(Value(true));
        } else if (call.method_name() == "openMinecraftLink") {
          const auto* url = call.arguments()
                                ? std::get_if<std::string>(call.arguments())
                                : nullptr;
          result->Success(Value(url && IsMinecraftLink(*url) &&
                                OpenValidatedBrowserUrl(owner_, *url)));
        } else if (call.method_name() == "open") {
          const auto* url = call.arguments()
                                ? std::get_if<std::string>(call.arguments())
                                : nullptr;
          result->Success(Value(url && IsBrowserStart(*url) &&
                                IsRegisteredForThisExecutable() &&
                                OpenValidatedBrowserUrl(owner_, *url)));
        } else {
          result->NotImplemented();
        }
      });
}

BrowserAuth::~BrowserAuth() {
  channel_.SetMethodCallHandler(nullptr);
}

bool BrowserAuth::HandleCopyData(const COPYDATASTRUCT* data) {
  if (!data || data->dwData != kAuthCopyData || !data->lpData ||
      data->cbData == 0 || data->cbData > 2048) return false;
  const std::string_view url(static_cast<const char*>(data->lpData), data->cbData);
  if (!IsBrowserReturn(url) || !IsRegisteredForThisExecutable()) return false;
  using Value = flutter::EncodableValue;
  const HWND owner = owner_;
  channel_.InvokeMethod(
      "return", std::make_unique<Value>(std::string(url)),
      std::make_unique<flutter::MethodResultFunctions<Value>>(
          [owner](const Value* value) {
            const auto* accepted = value ? std::get_if<bool>(value) : nullptr;
            DWORD pid = 0;
            if (!accepted || !*accepted ||
                !GetWindowThreadProcessId(owner, &pid) ||
                pid != GetCurrentProcessId()) return;
            ShowWindow(owner, IsIconic(owner) ? SW_RESTORE : SW_SHOW);
            SetForegroundWindow(owner);
          }, nullptr, nullptr));
  return true;
}

}  // namespace browser_auth
