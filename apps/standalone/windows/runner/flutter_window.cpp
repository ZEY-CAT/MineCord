#include "flutter_window.h"

#include <optional>

#include "flutter/generated_plugin_registrant.h"

namespace {
constexpr UINT kRestorePetAfterMinimize = WM_APP + 0x82;
}  // namespace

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
  SetChildContent(flutter_controller_->view()->GetNativeWindow());

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();
  system_tray_.Initialize(GetHandle(), &companion_);

  return true;
}

void FlutterWindow::OnDestroy() {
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

  if (message == kRestorePetAfterMinimize) {
    companion_.RestoreAfterOwnerChange();
    return 0;
  }
  if (message == WM_SIZE && wparam == SIZE_MINIMIZED && companion_.visible()) {
    // Windows may hide owned popups when the owner minimizes.
    PostMessageW(hwnd, kRestorePetAfterMinimize, 0, 0);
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
