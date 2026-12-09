#ifndef RUNNER_FLUTTER_WINDOW_H_
#define RUNNER_FLUTTER_WINDOW_H_

#include <flutter/dart_project.h>
#include <flutter/flutter_view_controller.h>
#include <flutter/method_channel.h>

#include <memory>

#include "browser_auth.h"
#include "desktop_companion.h"
#include "minecraft_presence.h"
#include "system_tray.h"
#include "win32_window.h"

// A window that does nothing but host a Flutter view.
class FlutterWindow : public Win32Window {
 public:
  // Creates a new FlutterWindow hosting a Flutter view running |project|.
  explicit FlutterWindow(const flutter::DartProject& project);
  virtual ~FlutterWindow();

 protected:
  // Win32Window:
  bool OnCreate() override;
  void OnDestroy() override;
  LRESULT MessageHandler(HWND window, UINT const message, WPARAM const wparam,
                         LPARAM const lparam) noexcept override;

 private:
  DesktopCompanion companion_;
  SystemTray system_tray_;
  std::unique_ptr<minecraft_presence::MinecraftPresence> minecraft_presence_;
  std::unique_ptr<browser_auth::BrowserAuth> browser_auth_;
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>>
      performance_channel_;
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>>
      desktop_companion_channel_;
  std::unique_ptr<flutter::MethodChannel<flutter::EncodableValue>>
      message_alert_channel_;

  // The project to run.
  flutter::DartProject project_;

  // The Flutter instance hosted by this window.
  std::unique_ptr<flutter::FlutterViewController> flutter_controller_;
};

#endif  // RUNNER_FLUTTER_WINDOW_H_
