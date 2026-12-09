#include "flutter_window.h"

#include <flutter/standard_method_codec.h>

#include <optional>
#include <string>
#include <variant>

#include "flutter/generated_plugin_registrant.h"

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());
  minecraft_presence_ = std::make_unique<minecraft_presence::MinecraftPresence>(
      flutter_controller_->engine()->messenger());
  browser_auth_ = std::make_unique<browser_auth::BrowserAuth>(
      flutter_controller_->engine()->messenger(), GetHandle());
  performance_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(), "net.minecord/performance",
          &flutter::StandardMethodCodec::GetInstance());
  performance_channel_->SetMethodCallHandler(
      [this](const auto& call, auto result) {
        if (call.method_name() != "setMode") {
          result->NotImplemented();
          return;
        }
        const auto* value = call.arguments()
                                ? std::get_if<std::string>(call.arguments())
                                : nullptr;
        const auto mode = value ? desktop_pet_animation::ParseMode(*value)
                                : std::nullopt;
        if (!mode) {
          result->Error("invalid_mode", "Expected performance, balanced or quality.");
          return;
        }
        companion_.SetPerformanceMode(*mode);
        result->Success();
      });
  SetChildContent(flutter_controller_->view()->GetNativeWindow());

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();
  system_tray_.Initialize(GetHandle(), &companion_);
  message_alert_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(), "net.minecord/alerts",
          &flutter::StandardMethodCodec::GetInstance());
  message_alert_channel_->SetMethodCallHandler(
      [this](const auto& call, auto result) {
        const auto& method = call.method_name();
        if (method == "enable") {
          result->Success(flutter::EncodableValue(system_tray_.AlertsAvailable()));
        } else if (method == "show") {
          result->Success(flutter::EncodableValue(system_tray_.ShowMessageAlert()));
        } else if (method == "clear") {
          result->Success(flutter::EncodableValue(system_tray_.ClearMessageAlert()));
        } else {
          result->NotImplemented();
        }
      });

  desktop_companion_channel_ =
      std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
          flutter_controller_->engine()->messenger(), "net.minecord/desktop-companion",
          &flutter::StandardMethodCodec::GetInstance());
  desktop_companion_channel_->SetMethodCallHandler(
      [this](const auto& call, auto result) {
        const auto& method = call.method_name();
        if (method != "getState") {
          if (method != "setCloseToTray" && method != "setVisible" &&
              method != "setClickThrough" && method != "setAnimationPaused" &&
              method != "setPauseInFullScreen") {
            result->NotImplemented();
            return;
          }
          const auto* enabled = call.arguments()
                                    ? std::get_if<bool>(call.arguments())
                                    : nullptr;
          if (!enabled) {
            result->Error("invalid_setting", "Expected a boolean value.");
            return;
          }
          if (method == "setCloseToTray") {
            if (!system_tray_.SetCloseToTray(*enabled)) {
              result->Error("tray_unavailable",
                            "Windows could not change this tray setting.");
              return;
            }
          } else if (method == "setVisible") {
            if (*enabled) {
              if (!companion_.visible() && !companion_.Show(GetHandle())) {
                result->Error("pet_unavailable",
                              "Windows could not open the floating pet.");
                return;
              }
            } else {
              companion_.Hide();
            }
          } else if (method == "setClickThrough") {
            companion_.SetClickThrough(*enabled);
            if (companion_.click_through() != *enabled) {
              result->Error("pet_unavailable",
                            "Windows could not change floating pet input.");
              return;
            }
          } else if (method == "setAnimationPaused") {
            companion_.SetAnimationPaused(*enabled);
          } else if (method == "setPauseInFullScreen") {
            companion_.SetPauseInFullScreen(*enabled);
          }
        }
        using Value = flutter::EncodableValue;
        result->Success(Value(flutter::EncodableMap{
            {Value("closeToTray"), Value(system_tray_.close_to_tray())},
            {Value("visible"), Value(companion_.visible())},
            {Value("clickThrough"), Value(companion_.click_through())},
            {Value("animationPaused"), Value(companion_.animation_paused())},
            {Value("pauseInFullScreen"),
             Value(companion_.pause_in_full_screen())},
        }));
      });

  return true;
}

void FlutterWindow::OnDestroy() {
  if (message_alert_channel_) {
    message_alert_channel_->SetMethodCallHandler(nullptr);
    message_alert_channel_.reset();
  }
  if (desktop_companion_channel_) {
    desktop_companion_channel_->SetMethodCallHandler(nullptr);
    desktop_companion_channel_.reset();
  }
  if (performance_channel_) {
    performance_channel_->SetMethodCallHandler(nullptr);
    performance_channel_.reset();
  }
  minecraft_presence_.reset();
  browser_auth_.reset();
  system_tray_.Shutdown();
  companion_.Shutdown();
  if (flutter_controller_) {
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  if (message == WM_COPYDATA && browser_auth_ &&
      browser_auth_->HandleCopyData(reinterpret_cast<const COPYDATASTRUCT*>(lparam))) {
    return TRUE;
  }
  if (system_tray_.HandleMessage(message, wparam, lparam) ||
      (message == WM_CLOSE && system_tray_.HideOnClose())) {
    return 0;
  }

  if (message == WM_ENDSESSION && wparam != FALSE) {
    // No independent popup, timer or tray icon should outlive session exit.
    system_tray_.Shutdown();
    companion_.Shutdown();
  }
  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_FONTCHANGE:
      if (flutter_controller_) {
        flutter_controller_->engine()->ReloadSystemFonts();
      }
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
