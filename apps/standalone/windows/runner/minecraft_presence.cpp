#include "minecraft_presence.h"

#include <flutter/standard_method_codec.h>
#include <windows.h>

#include <appmodel.h>
#include <shlobj.h>

#include <array>
#include <memory>
#include <string>
#include <string_view>

#include "minecraft_presence_classifier.h"

namespace minecraft_presence {
namespace {
constexpr std::size_t kWindowBudget = 256;

std::wstring RuntimeRoot(REFKNOWNFOLDERID id, const wchar_t* suffix) {
  PWSTR resolved = nullptr;
  if (FAILED(SHGetKnownFolderPath(id, KF_FLAG_DONT_VERIFY, nullptr, &resolved)) ||
      !resolved) {
    if (resolved) CoTaskMemFree(resolved);
    return {};
  }
  std::wstring root(resolved);
  CoTaskMemFree(resolved);
  // Local DOS path only. Never traverse a path or access an executable file.
  if (root.size() < 3 || root[1] != L':' || root[2] != L'\\') return {};
  if (root.back() == L'\\') root.pop_back();
  root += suffix;
  return root;
}

struct Scan {
  const std::array<std::wstring, 3> java_roots = {
      RuntimeRoot(FOLDERID_ProgramFilesX86, L"\\Minecraft Launcher\\runtime\\"),
      RuntimeRoot(FOLDERID_ProgramFiles, L"\\Minecraft Launcher\\runtime\\"),
      RuntimeRoot(FOLDERID_LocalAppData,
          L"\\Packages\\Microsoft.4297127D64EC6_8wekyb3d8bbwe\\LocalCache\\Local\\runtime\\"),
  };
  std::size_t windows = 0;
  bool java = false;
  bool bedrock = false;
  bool incomplete = false;
};

BOOL CALLBACK InspectWindow(HWND window, LPARAM context) {
  auto& scan = *reinterpret_cast<Scan*>(context);
  if (++scan.windows > kWindowBudget) {
    scan.incomplete = true;
    return FALSE;
  }
  if (!IsWindowVisible(window) || GetWindow(window, GW_OWNER) ||
      (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW)) {
    return TRUE;
  }

  std::array<wchar_t, 128> window_class{};
  std::array<wchar_t, 132> title{};
  const int class_length = GetClassNameW(window, window_class.data(),
                                         static_cast<int>(window_class.size()));
  if (class_length <= 0 ||
      static_cast<std::size_t>(class_length) >= window_class.size() - 1 ||
      EqualFold(window_class.data(), L"ApplicationFrameWindow")) {
    return TRUE;
  }
  // Do not ask the other process to respond to custom window messages. For a
  // different process, GetWindowTextW reads only its existing caption.
  DWORD pid = 0;
  GetWindowThreadProcessId(window, &pid);
  if (!pid || pid == GetCurrentProcessId()) return TRUE;
  const int title_length = GetWindowTextW(window, title.data(),
                                         static_cast<int>(title.size()));
  if (title_length <= 0 ||
      static_cast<std::size_t>(title_length) >= title.size() - 1) {
    return TRUE;
  }
  const auto candidate = WindowCandidate(window_class.data(), title.data());
  if (candidate == Edition::kNone ||
      (candidate == Edition::kJava && scan.java) ||
      (candidate == Edition::kBedrock && scan.bedrock)) return TRUE;

  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!process) return TRUE;
  // Reconfirm that the window still belongs to the PID just opened.
  DWORD still_owner = 0;
  GetWindowThreadProcessId(window, &still_owner);
  if (still_owner != pid) {
    CloseHandle(process);
    return TRUE;
  }

  // No capture of argv, memory, IDs, or paths beyond this temporary lookup.
  std::array<wchar_t, 4096> image{};
  auto image_length = static_cast<DWORD>(image.size());
  if (QueryFullProcessImageNameW(process, 0, image.data(), &image_length) &&
      image_length != 0 &&
      image_length < static_cast<DWORD>(image.size())) {
    const std::wstring_view executable(image.data(), image_length);
    if (candidate == Edition::kJava) {
      for (const auto& root : scan.java_roots) {
        if (IsOfficialJavaRuntime(executable, root)) {
          scan.java = true;
          break;
        }
      }
    } else {
      std::array<wchar_t, 128> family{};
      auto family_length = static_cast<UINT32>(family.size());
      if (GetPackageFamilyName(process, &family_length, family.data()) ==
              ERROR_SUCCESS &&
          family_length > 1 &&
          family_length <= static_cast<UINT32>(family.size()) &&
          family[family_length - 1] == L'\0' &&
          IsOfficialBedrock(executable,
                             std::wstring_view(family.data(), family_length - 1))) {
        scan.bedrock = true;
      }
    }
  }
  CloseHandle(process);
  if (scan.java && scan.bedrock) return FALSE;
  return TRUE;
}

Edition DetectOnce() {
  Scan scan;
  const BOOL complete = EnumWindows(InspectWindow, reinterpret_cast<LPARAM>(&scan));
  return PickEdition(complete && !scan.incomplete, scan.java, scan.bedrock);
}
}  // namespace

MinecraftPresence::MinecraftPresence(flutter::BinaryMessenger* messenger)
    : channel_(messenger, "net.minecord/minecraft-presence",
               &flutter::StandardMethodCodec::GetInstance()) {
  using Value = flutter::EncodableValue;
  channel_.SetMethodCallHandler(
      [](const auto& call, std::unique_ptr<flutter::MethodResult<Value>> result) {
        if (call.method_name() != "detect") {
          result->NotImplemented();
          return;
        }
        if (call.arguments() && !call.arguments()->IsNull()) {
          result->Error("invalid_arguments", "Detection does not take arguments.");
          return;
        }
        switch (DetectOnce()) {
          case Edition::kJava:
            result->Success(Value("java"));
            return;
          case Edition::kBedrock:
            result->Success(Value("bedrock"));
            return;
          case Edition::kNone:
            result->Success();
            return;
        }
      });
}

MinecraftPresence::~MinecraftPresence() {
  channel_.SetMethodCallHandler(nullptr);
}

}  // namespace minecraft_presence
