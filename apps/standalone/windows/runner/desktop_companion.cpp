#include "desktop_companion.h"

#include "desktop_pet_animation.h"
#include "desktop_pet_placement.h"
#include "desktop_pet_raster.h"

#include <cstdint>

namespace {

constexpr wchar_t kWindowClass[] = L"MineCord.Standalone.DesktopCompanion";
constexpr UINT_PTR kIdleTimer = 1;
constexpr UINT_PTR kDragTimer = 2;
using desktop_pet_placement::kColumns;
using desktop_pet_placement::kRows;
constexpr int kMargin = 12;
constexpr DWORD kStyle = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;

RECT MonitorWorkArea(POINT hint) {
  MONITORINFO monitor{};
  monitor.cbSize = sizeof(monitor);
  if (GetMonitorInfoW(MonitorFromPoint(hint, MONITOR_DEFAULTTONEAREST),
                      &monitor)) {
    return monitor.rcWork;
  }
  RECT area{};
  if (SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0)) return area;
  return {0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)};
}

}  // namespace

DesktopCompanion::~DesktopCompanion() { Shutdown(); }

bool DesktopCompanion::EnsureWindow(HWND owner) {
  if (window_) return owner_ == owner;
  if (!IsWindow(owner)) return false;
  WNDCLASSW wc{};
  wc.lpfnWndProc = WindowProc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.hCursor = LoadCursorW(nullptr, IDC_HAND);
  wc.lpszClassName = kWindowClass;
  if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    return false;
  }

  owner_ = owner;
  // This is an independent tool window, deliberately not an owned popup.
  // Windows hides owned popups when their owner minimizes. Keep the desktop
  // pet independent of the MineCord window and destroy it explicitly on exit.
  const DWORD style = kStyle | (click_through_ ? WS_EX_TRANSPARENT : 0);
  window_ = CreateWindowExW(style, kWindowClass, L"MineCord desktop pet",
                           WS_POPUP, 0, 0, 0, 0, nullptr, nullptr,
                           wc.hInstance, this);
  if (!window_) owner_ = nullptr;
  return window_ != nullptr;
}

POINT DesktopCompanion::StartingPosition() const {
  RECT bounds{};
  GetWindowRect(owner_, &bounds);
  const POINT center{bounds.left + (bounds.right - bounds.left) / 2,
                     bounds.top + (bounds.bottom - bounds.top) / 2};
  const RECT work = MonitorWorkArea(center);
  const int scale = desktop_pet_placement::PixelScale(GetDpiForWindow(owner_));
  return {work.right - kColumns * scale - kMargin,
          work.bottom - kRows * scale - kMargin};
}

void DesktopCompanion::ClampToMonitor(POINT proposed, POINT monitor_hint) {
  const RECT work = MonitorWorkArea(monitor_hint);
  const auto placement = desktop_pet_placement::Clamp(
      {proposed.x, proposed.y},
      {work.left, work.top, work.right, work.bottom}, scale_);
  position_ = {placement.x, placement.y};
}

void DesktopCompanion::ClampToCursor(POINT cursor) {
  const auto origin = desktop_pet_placement::CursorTopLeft(
      {cursor.x, cursor.y}, {drag_offset_.x, drag_offset_.y},
      drag_start_scale_, scale_);
  ClampToMonitor({origin.x, origin.y}, cursor);
}

bool DesktopCompanion::Show(HWND owner) {
  if (!EnsureWindow(owner)) return false;
  if (!positioned_) {
    scale_ = desktop_pet_placement::PixelScale(GetDpiForWindow(owner));
    position_ = StartingPosition();
  }
  const POINT hint = position_;
  // Place the popup on the selected monitor first so its DPI is accurate.
  SetWindowPos(window_, nullptr, hint.x, hint.y, 0, 0,
               SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSIZE | SWP_NOZORDER);
  // SetWindowPos can synchronously deliver WM_DPICHANGED. The final
  // window DPI also covers a hidden popup that did not receive that message.
  scale_ = desktop_pet_placement::PixelScale(GetDpiForWindow(window_));
  ClampToMonitor(hint, hint);
  positioned_ = true;
  if (!Draw()) {
    Hide();
    return false;
  }
  if (!SetWindowPos(window_, HWND_TOPMOST, 0, 0, 0, 0,
                    SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOMOVE |
                        SWP_NOSIZE | SWP_SHOWWINDOW)) {
    Hide();
    return false;
  }
  visible_ = true;
  ArmIdleTimer();
  return true;
}

void DesktopCompanion::Hide() {
  visible_ = false;
  if (!window_) return;
  StopDrag();
  StopIdleTimer();
  // Release the native window and its compositor surface. Only the position
  // and session choices stay in memory; the next explicit Show recreates it.
  if (!DestroyWindow(window_)) ShowWindow(window_, SW_HIDE);
}

void DesktopCompanion::Shutdown() {
  Hide();
  window_ = nullptr;
  owner_ = nullptr;
  positioned_ = false;
  click_through_ = false;
  animation_paused_ = false;
  frame_ = desktop_pet_animation::kInitialRest;
}

void DesktopCompanion::SetClickThrough(bool enabled) {
  if (!visible_ || !window_ || enabled == click_through_) return;
  StopDrag();
  const LONG_PTR current = GetWindowLongPtrW(window_, GWL_EXSTYLE);
  SetLastError(ERROR_SUCCESS);
  const LONG_PTR mask = WS_EX_TRANSPARENT;
  const LONG_PTR previous = SetWindowLongPtrW(
      window_, GWL_EXSTYLE, enabled ? current | mask : current & ~mask);
  if (previous != 0 || GetLastError() == ERROR_SUCCESS) {
    click_through_ = enabled;
    SetWindowPos(window_, nullptr, 0, 0, 0, 0,
                 SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOMOVE | SWP_NOSIZE |
                     SWP_NOZORDER | SWP_FRAMECHANGED);
  }
}

void DesktopCompanion::SetAnimationPaused(bool paused) {
  if (animation_paused_ == paused) return;
  animation_paused_ = paused;
  if (paused) {
    StopIdleTimer();
    const bool repaint = frame_ == desktop_pet_animation::kTailUp ||
                         frame_ == desktop_pet_animation::kBlink;
    frame_ = desktop_pet_animation::kInitialRest;
    if (repaint && window_ && visible_ && IsWindowVisible(window_)) Draw();
  } else {
    ArmIdleTimer();
  }
}

void DesktopCompanion::ArmIdleTimer(bool reported_shown) {
  if (!window_ || !desktop_pet_animation::CanArm(
          visible_, reported_shown || IsWindowVisible(window_),
          animation_paused_, idle_due_ != 0)) return;
  const auto next = desktop_pet_animation::Next(frame_);
  const auto due = GetTickCount64() + next.delay_ms;
  if (SetTimer(window_, kIdleTimer, next.delay_ms, nullptr) != 0) {
    idle_due_ = due;
  }
}

void DesktopCompanion::StopIdleTimer() {
  if (window_) KillTimer(window_, kIdleTimer);
  idle_due_ = 0;
}

void DesktopCompanion::StopDrag() {
  if (window_) KillTimer(window_, kDragTimer);
  dragging_ = false;
}

bool DesktopCompanion::Draw() {
  const int scale = scale_;
  SIZE size{kColumns * scale, kRows * scale};
  HDC screen = GetDC(nullptr);
  if (!screen) return false;
  HDC buffer = CreateCompatibleDC(screen);
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = size.cx;
  info.bmiHeader.biHeight = -size.cy;  // Top-down, 32-bit premultiplied BGRA.
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* pixels = nullptr;
  HBITMAP bitmap = buffer
                       ? CreateDIBSection(screen, &info, DIB_RGB_COLORS, &pixels,
                                          nullptr, 0)
                       : nullptr;
  bool painted = false;
  if (bitmap && pixels) {
    const auto original = SelectObject(buffer, bitmap);
    if (original && original != HGDI_ERROR) {
      desktop_pet_raster::DrawScaledTabby(
          static_cast<std::uint32_t*>(pixels), scale, frame_);
      POINT source{};
      BLENDFUNCTION blend{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
      painted = UpdateLayeredWindow(window_, screen, &position_, &size, buffer,
                                    &source, 0, &blend, ULW_ALPHA) != FALSE;
      SelectObject(buffer, original);
    }
  }
  if (bitmap) DeleteObject(bitmap);
  if (buffer) DeleteDC(buffer);
  ReleaseDC(nullptr, screen);
  return painted;
}

LRESULT CALLBACK DesktopCompanion::WindowProc(HWND window, UINT message,
                                             WPARAM wparam,
                                             LPARAM lparam) noexcept {
  if (message == WM_NCCREATE) {
    const auto* create = reinterpret_cast<const CREATESTRUCTW*>(lparam);
    SetWindowLongPtrW(window, GWLP_USERDATA,
                      reinterpret_cast<LONG_PTR>(create->lpCreateParams));
  }
  auto* companion = reinterpret_cast<DesktopCompanion*>(
      GetWindowLongPtrW(window, GWLP_USERDATA));
  if (companion) return companion->HandleMessage(window, message, wparam, lparam);
  return DefWindowProcW(window, message, wparam, lparam);
}

LRESULT DesktopCompanion::HandleMessage(HWND window, UINT message,
                                       WPARAM wparam, LPARAM lparam) noexcept {
  switch (message) {
    case WM_MOUSEACTIVATE:
      return MA_NOACTIVATE;
    case WM_NCHITTEST:
      return click_through_ ? HTTRANSPARENT : HTCLIENT;
    case WM_SHOWWINDOW:
      if (wparam == FALSE) {
        StopIdleTimer();
        StopDrag();
      } else {
        // WM_SHOWWINDOW can precede the style visible bit being updated.
        ArmIdleTimer(true);
      }
      break;
    case WM_LBUTTONDOWN: {
      POINT cursor{};
      if (!click_through_ && GetCursorPos(&cursor)) {
        drag_offset_ = {cursor.x - position_.x, cursor.y - position_.y};
        drag_start_scale_ = scale_;
        // Track pointer movement only after a user explicitly grabs the pet.
        // This avoids foreground-only mouse capture and never steals focus.
        dragging_ = SetTimer(window, kDragTimer, 20, nullptr) != 0;
      }
      return 0;
    }
    case WM_LBUTTONUP:
    case WM_CANCELMODE:
      StopDrag();
      return 0;
    case WM_TIMER:
      if (wparam == kDragTimer && dragging_) {
        POINT cursor{};
        const auto held = GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON)
                                               ? VK_RBUTTON
                                               : VK_LBUTTON);
        if (!visible_ || !(held & 0x8000) || !GetCursorPos(&cursor)) {
          StopDrag();
          return 0;
        }
        const auto previous = position_;
        ClampToCursor(cursor);
        if (position_.x == previous.x && position_.y == previous.y) return 0;
        SetWindowPos(window, nullptr, position_.x, position_.y, 0, 0,
                     SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSIZE |
                         SWP_NOZORDER);
        return 0;
      }
      if (wparam == kIdleTimer) {
        if (idle_due_ == 0 || GetTickCount64() < idle_due_) return 0;
        // WM_TIMER is repeating by default. Kill it before painting and
        // schedule the next actual pose change, with no catch-up on restore.
        StopIdleTimer();
        if (!animation_paused_ && visible_ && IsWindowVisible(window)) {
          frame_ = desktop_pet_animation::Next(frame_).frame;
          Draw();
          ArmIdleTimer();
        }
        return 0;
      }
      break;
    case WM_DPICHANGED: {
      const int new_scale = desktop_pet_placement::PixelScale(LOWORD(wparam));
      if (scale_ == new_scale) return 0;
      scale_ = new_scale;
      if (!window_ || !visible_) return 0;
      POINT cursor{};
      if (dragging_ && GetCursorPos(&cursor)) {
        // The original grab point moves with the pixels. Do not snap to a
        // suggested window origin halfway through a drag.
        ClampToCursor(cursor);
      } else {
        const auto* suggested = reinterpret_cast<const RECT*>(lparam);
        const POINT monitor_hint = suggested
            ? POINT{suggested->left + (suggested->right - suggested->left) / 2,
                    suggested->top + (suggested->bottom - suggested->top) / 2}
            : position_;
        ClampToMonitor(position_, monitor_hint);
      }
      Draw();
      return 0;
    }
    case WM_DISPLAYCHANGE:
    case WM_SETTINGCHANGE:
      if (visible_ &&
          (message == WM_DISPLAYCHANGE || wparam == SPI_SETWORKAREA)) {
        StopDrag();
        ClampToMonitor(position_, position_);
        Draw();
      }
      break;
    case WM_NCDESTROY:
      KillTimer(window, kIdleTimer);
      idle_due_ = 0;
      KillTimer(window, kDragTimer);
      SetWindowLongPtrW(window, GWLP_USERDATA, 0);
      window_ = nullptr;
      owner_ = nullptr;
      visible_ = false;
      dragging_ = false;
      break;
  }
  return DefWindowProcW(window, message, wparam, lparam);
}
