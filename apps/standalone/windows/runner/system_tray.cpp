#include "system_tray.h"

#include <windowsx.h>

#include "desktop_companion.h"
#include "resource.h"
#include "tray_message_alert_policy.h"

namespace {

constexpr UINT kIconId = 1;
constexpr UINT kTrayCallback = WM_APP + 0x81;
constexpr UINT kShowCommand = 1;
constexpr UINT kCloseToTrayCommand = 2;
constexpr UINT kQuitCommand = 3;
constexpr UINT kPetCommand = 4;
constexpr UINT kPetClickThroughCommand = 5;
constexpr UINT kPetPauseCommand = 6;
constexpr UINT kPetFullScreenPauseCommand = 7;
constexpr wchar_t kPreferenceKey[] = L"Software\\MineCord\\Standalone\\Preferences";
constexpr wchar_t kPreferenceName[] = L"CloseToTray";

constexpr bool CloseToTrayPreference(LSTATUS result, DWORD value) {
  // A missing preference is a fresh default, not an explicit opt-out.
  // Invalid or inaccessible settings fail closed rather than hiding the app.
  return (result == ERROR_SUCCESS && value == 1) ||
         result == ERROR_FILE_NOT_FOUND || result == ERROR_PATH_NOT_FOUND;
}

static_assert(CloseToTrayPreference(ERROR_FILE_NOT_FOUND, 0));
static_assert(CloseToTrayPreference(ERROR_PATH_NOT_FOUND, 0));
static_assert(CloseToTrayPreference(ERROR_SUCCESS, 1));
static_assert(!CloseToTrayPreference(ERROR_SUCCESS, 0));
static_assert(!CloseToTrayPreference(ERROR_SUCCESS, 2));
static_assert(!CloseToTrayPreference(ERROR_ACCESS_DENIED, 1));

bool ReadCloseToTray() {
  DWORD value = 0;
  DWORD size = sizeof(value);
  const LSTATUS result = RegGetValueW(
      HKEY_CURRENT_USER, kPreferenceKey, kPreferenceName, RRF_RT_REG_DWORD,
      nullptr, &value, &size);
  return CloseToTrayPreference(result, value);
}

bool SaveCloseToTray(bool enabled) {
  const DWORD value = enabled ? 1 : 0;
  return RegSetKeyValueW(HKEY_CURRENT_USER, kPreferenceKey, kPreferenceName,
                        REG_DWORD, &value, sizeof(value)) == ERROR_SUCCESS;
}

}  // namespace

SystemTray::~SystemTray() { Shutdown(); }

void SystemTray::Initialize(HWND window, DesktopCompanion* companion) {
  Shutdown();
  window_ = window;
  companion_ = companion;
  if (!window_) {
    return;
  }
  quitting_ = false;
  close_to_tray_ = ReadCloseToTray();
  // Explorer broadcasts this message when creating a replacement taskbar.
  taskbar_created_message_ = RegisterWindowMessageW(L"TaskbarCreated");
  // If recovery cannot be registered, do not enable background hiding.
  if (taskbar_created_message_) {
    AddIcon();
  }
}

void SystemTray::Shutdown() {
  if (window_ && icon_added_) {
    auto data = IconData();
    Shell_NotifyIconW(NIM_DELETE, &data);
  }
  window_ = nullptr;
  companion_ = nullptr;
  icon_added_ = false;
  icon_version_4_ = false;
  taskbar_created_message_ = 0;
  message_alert_pending_ = false;
  last_message_alert_ = 0;
}

NOTIFYICONDATAW SystemTray::IconData() const {
  NOTIFYICONDATAW data{};
  data.cbSize = sizeof(data);
  data.hWnd = window_;
  data.uID = kIconId;
  return data;
}

bool SystemTray::AddIcon() {
  if (!window_ || !taskbar_created_message_) {
    return false;
  }
  auto data = IconData();
  data.hIcon = static_cast<HICON>(LoadImageW(
      GetModuleHandleW(nullptr), MAKEINTRESOURCEW(IDI_APP_ICON), IMAGE_ICON,
      GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED));
  if (!data.hIcon) {
    return false;
  }
  data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
  data.uCallbackMessage = kTrayCallback;
  lstrcpynW(data.szTip, L"MineCord", ARRAYSIZE(data.szTip));

  icon_added_ = Shell_NotifyIconW(NIM_ADD, &data) != FALSE;
  icon_version_4_ = false;
  if (icon_added_) {
    data.uVersion = NOTIFYICON_VERSION_4;
    icon_version_4_ = Shell_NotifyIconW(NIM_SETVERSION, &data) != FALSE;
  }
  return icon_added_;
}

bool SystemTray::ConfirmIcon() {
  if (icon_added_) {
    auto data = IconData();
    data.uFlags = NIF_MESSAGE;
    data.uCallbackMessage = kTrayCallback;
    if (Shell_NotifyIconW(NIM_MODIFY, &data)) {
      return true;
    }
    icon_added_ = false;
    icon_version_4_ = false;
  }
  return AddIcon();
}

bool SystemTray::HideOnClose() {
  if (quitting_ || !close_to_tray_ || !ConfirmIcon()) {
    return false;
  }
  ShowWindow(window_, SW_HIDE);
  return true;
}

bool SystemTray::AlertsAvailable() {
  return !quitting_ && ConfirmIcon();
}

bool SystemTray::ShowMessageAlert() {
  // Check actual Win32 state: closing to tray does not reliably produce the
  // same Flutter lifecycle transitions as sending a mobile app to background.
  if (!window_) return false;
  const auto now = GetTickCount64();
  if (!tray_message_alert_policy::CanPost(
          IsWindowVisible(window_) != FALSE, IsIconic(window_) != FALSE,
          quitting_, now, last_message_alert_)) {
    return false;
  }
  if (!AlertsAvailable()) return false;
  auto data = IconData();
  data.uFlags = NIF_INFO | NIF_REALTIME;
  data.dwInfoFlags = NIIF_INFO | NIIF_NOSOUND | NIIF_RESPECT_QUIET_TIME;
  lstrcpynW(data.szInfoTitle, L"MineCord", ARRAYSIZE(data.szInfoTitle));
  lstrcpynW(data.szInfo, L"You have an unread MineCord message.",
            ARRAYSIZE(data.szInfo));
  if (!Shell_NotifyIconW(NIM_MODIFY, &data)) return false;
  message_alert_pending_ = true;
  last_message_alert_ = now;
  return true;
}

bool SystemTray::ClearMessageAlert() {
  if (!message_alert_pending_) return true;
  message_alert_pending_ = false;
  if (!window_ || !icon_added_) return false;
  auto data = IconData();
  data.uFlags = NIF_INFO;  // Empty szInfo dismisses the current balloon.
  return Shell_NotifyIconW(NIM_MODIFY, &data) != FALSE;
}

void SystemTray::ShowWindowFromTray() const {
  if (!window_) {
    return;
  }
  // SW_SHOW preserves a previously maximized window. Restore only when iconic.
  ShowWindow(window_, IsIconic(window_) ? SW_RESTORE : SW_SHOW);
  SetForegroundWindow(window_);
}

bool SystemTray::SetCloseToTray(bool enabled) {
  if (close_to_tray_ == enabled) return true;
  // Do not promise a recoverable background window without a usable icon.
  if (enabled && !ConfirmIcon()) return false;
  if (!SaveCloseToTray(enabled)) return false;
  close_to_tray_ = enabled;
  return true;
}

void SystemTray::ToggleCloseToTray() {
  if (!SetCloseToTray(!close_to_tray_)) {
    MessageBoxW(window_,
                L"Windows could not change this tray setting.",
                L"MineCord", MB_OK | MB_ICONWARNING);
  }
}

void SystemTray::OpenMenu(POINT point) {
  HMENU menu = CreatePopupMenu();
  if (!menu) {
    // If a native menu cannot be shown, at least provide a route back.
    ShowWindowFromTray();
    return;
  }
  const UINT flags = close_to_tray_ ? MF_STRING | MF_CHECKED : MF_STRING;
  const UINT pet_flags = companion_ && companion_->visible()
                             ? MF_STRING | MF_CHECKED : MF_STRING;
  const UINT click_flags = !companion_ || !companion_->visible()
                               ? MF_STRING | MF_GRAYED
                               : companion_->click_through()
                                     ? MF_STRING | MF_CHECKED : MF_STRING;
  const UINT pause_flags = companion_ && companion_->animation_paused()
                               ? MF_STRING | MF_CHECKED : MF_STRING;
  const UINT full_screen_flags =
      companion_ && companion_->pause_in_full_screen()
          ? MF_STRING | MF_CHECKED : MF_STRING;
  const bool complete =
      AppendMenuW(menu, MF_STRING, kShowCommand, L"Show MineCord") &&
      AppendMenuW(menu, flags, kCloseToTrayCommand, L"Close window to tray") &&
      (!companion_ ||
       (AppendMenuW(menu, pet_flags, kPetCommand, L"Show desktop pet") &&
        AppendMenuW(menu, click_flags, kPetClickThroughCommand,
                    L"Desktop pet click-through") &&
        AppendMenuW(menu, pause_flags, kPetPauseCommand,
                    L"Pause desktop pet animation") &&
        AppendMenuW(menu, full_screen_flags, kPetFullScreenPauseCommand,
                    L"Pause desktop pet in full screen"))) &&
      AppendMenuW(menu, MF_SEPARATOR, 0, nullptr) &&
      AppendMenuW(menu, MF_STRING, kQuitCommand, L"Quit MineCord");
  if (!complete) {
    DestroyMenu(menu);
    ShowWindowFromTray();
    return;
  }
  SetMenuDefaultItem(menu, kShowCommand, FALSE);
  SetForegroundWindow(window_);
  // TrackPopupMenu returns the command ID with TPM_RETURNCMD instead of
  // dispatching WM_COMMAND. Using TPM_NONOTIFY keeps commands local to the menu.
  const auto command = TrackPopupMenu(
      menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, point.x, point.y, 0,
      window_, nullptr);
  DestroyMenu(menu);
  PostMessageW(window_, WM_NULL, 0, 0);

  switch (command) {
    case kShowCommand:
      ShowWindowFromTray();
      break;
    case kCloseToTrayCommand:
      ToggleCloseToTray();
      break;
    case kPetCommand:
      if (companion_ && companion_->visible()) {
        companion_->Hide();
      } else if (companion_ && !companion_->Show(window_)) {
        MessageBoxW(window_, L"The desktop pet could not open on this desktop.",
                    L"MineCord", MB_OK | MB_ICONWARNING);
      }
      break;
    case kPetClickThroughCommand:
      if (companion_) companion_->SetClickThrough(!companion_->click_through());
      break;
    case kPetPauseCommand:
      if (companion_) {
        companion_->SetAnimationPaused(!companion_->animation_paused());
      }
      break;
    case kPetFullScreenPauseCommand:
      if (companion_) {
        companion_->SetPauseInFullScreen(!companion_->pause_in_full_screen());
      }
      break;
    case kQuitCommand:
      quitting_ = true;  // Bypass close-to-tray for this explicit request.
      if (!PostMessageW(window_, WM_CLOSE, 0, 0)) {
        quitting_ = false;
      }
      break;
    default: {
      // Restore keyboard focus to the notification area on dismissal.
      auto data = IconData();
      Shell_NotifyIconW(NIM_SETFOCUS, &data);
      break;
    }
  }
}

bool SystemTray::HandleMessage(UINT message, WPARAM wparam, LPARAM lparam) {
  if ((message == WM_SIZE && wparam != SIZE_MINIMIZED) ||
      (message == WM_SHOWWINDOW && wparam != FALSE)) {
    ClearMessageAlert();
  }
  if (taskbar_created_message_ && message == taskbar_created_message_) {
    if (!ConfirmIcon()) {
      // Do not strand a click-through popup if Explorer loses its controls.
      if (companion_) companion_->Hide();
      if (window_ && !IsWindowVisible(window_)) ShowWindowFromTray();
    }
    return true;
  }
  if (!icon_added_ || message != kTrayCallback) {
    return false;
  }

  const UINT event = icon_version_4_ ? LOWORD(lparam) : static_cast<UINT>(lparam);
  const UINT icon_id = icon_version_4_ ? HIWORD(lparam) : static_cast<UINT>(wparam);
  if (icon_id != kIconId) {
    return false;
  }
  switch (event) {
    case NIN_SELECT:
    case NIN_KEYSELECT:
    case WM_LBUTTONDBLCLK:
      ShowWindowFromTray();
      break;
    case NIN_BALLOONUSERCLICK:
      ClearMessageAlert();
      ShowWindowFromTray();
      break;
    case NIN_BALLOONHIDE:
    case NIN_BALLOONTIMEOUT:
      message_alert_pending_ = false;
      break;
    case WM_CONTEXTMENU:
    case WM_RBUTTONUP: {
      if (icon_version_4_ && event == WM_RBUTTONUP) {
        break;  // In version 4, WM_CONTEXTMENU follows and also handles keyboard.
      }
      POINT point{GET_X_LPARAM(wparam), GET_Y_LPARAM(wparam)};
      if (!icon_version_4_ || (point.x == -1 && point.y == -1)) {
        NOTIFYICONIDENTIFIER id{};
        id.cbSize = sizeof(id);
        id.hWnd = window_;
        id.uID = kIconId;
        RECT bounds{};
        if (SUCCEEDED(Shell_NotifyIconGetRect(&id, &bounds))) {
          point = {bounds.left, bounds.bottom};
        } else if (!GetCursorPos(&point)) {
          ShowWindowFromTray();
          break;
        }
      }
      OpenMenu(point);
      break;
    }
    case WM_LBUTTONUP:
      if (!icon_version_4_) {
        ShowWindowFromTray();
      }
      break;
    default:
      break;
  }
  return true;
}
