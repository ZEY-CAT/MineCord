#ifndef RUNNER_SYSTEM_TRAY_H_
#define RUNNER_SYSTEM_TRAY_H_

#include <windows.h>

#include <shellapi.h>

class DesktopCompanion;

// Win32 notification-area integration. Owns no Flutter or session state.
class SystemTray final {
 public:
  SystemTray() = default;
  ~SystemTray();
  SystemTray(const SystemTray&) = delete;
  SystemTray& operator=(const SystemTray&) = delete;

  void Initialize(HWND window, DesktopCompanion* companion);
  void Shutdown();
  bool HandleMessage(UINT message, WPARAM wparam, LPARAM lparam);

  // Returns true only when close-to-tray is enabled and Windows has
  // confirmed that a usable icon is present. Callers should close otherwise.
  bool HideOnClose();
  bool close_to_tray() const { return close_to_tray_; }
  // Settings and the notification-area menu share this stored preference.
  bool SetCloseToTray(bool enabled);
  bool AlertsAvailable();
  bool ShowMessageAlert();
  bool ClearMessageAlert();

 private:
  bool AddIcon();
  bool ConfirmIcon();
  NOTIFYICONDATAW IconData() const;
  void ShowWindowFromTray() const;
  void OpenMenu(POINT point);
  void ToggleCloseToTray();

  HWND window_ = nullptr;
  DesktopCompanion* companion_ = nullptr;
  UINT taskbar_created_message_ = 0;
  bool icon_added_ = false;
  bool icon_version_4_ = false;
  bool close_to_tray_ = false;
  bool quitting_ = false;
  bool message_alert_pending_ = false;
  ULONGLONG last_message_alert_ = 0;
};

#endif  // RUNNER_SYSTEM_TRAY_H_
