#include "desktop_companion.h"

#include "desktop_pet_placement.h"

#include <algorithm>
#include <cstdint>

namespace {

constexpr wchar_t kWindowClass[] = L"MineCord.Standalone.DesktopCompanion";
constexpr UINT_PTR kIdleTimer = 1;
constexpr UINT_PTR kDragTimer = 2;
using desktop_pet_placement::kColumns;
using desktop_pet_placement::kRows;
constexpr int kMargin = 12;
constexpr DWORD kStyle = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;

constexpr std::uint32_t Color(std::uint8_t r, std::uint8_t g, std::uint8_t b,
                              std::uint8_t a = 255) {
  return (static_cast<std::uint32_t>(a) << 24) |
         (static_cast<std::uint32_t>(r) * a / 255 << 16) |
         (static_cast<std::uint32_t>(g) * a / 255 << 8) |
         (static_cast<std::uint32_t>(b) * a / 255);
}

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

class PixelArt {
 public:
  PixelArt(std::uint32_t* pixels, int scale)
      : pixels_(pixels), scale_(scale), width_(kColumns * scale) {}

  void Rect(int x, int y, int w, int h, std::uint32_t color) {
    const int left = std::max(0, x);
    const int right = std::min(x + w, kColumns);
    const int top = std::max(0, y);
    const int bottom = std::min(y + h, kRows);
    if (left >= right || top >= bottom) return;
    for (int row = top * scale_; row < bottom * scale_; ++row) {
      auto* scan = pixels_ + row * width_;
      std::fill(scan + left * scale_, scan + right * scale_, color);
    }
  }

  void Ellipse(int x, int y, int rx, int ry, std::uint32_t color) {
    for (int dy = -ry; dy <= ry; ++dy) {
      for (int dx = -rx; dx <= rx; ++dx) {
        if (dx * dx * ry * ry + dy * dy * rx * rx <= rx * rx * ry * ry) {
          Rect(x + dx, y + dy, 1, 1, color);
        }
      }
    }
  }

 private:
  std::uint32_t* pixels_;
  int scale_;
  int width_;
};

void DrawTabby(PixelArt& art, unsigned int frame) {
  constexpr auto outline = Color(46, 38, 41);
  constexpr auto fur = Color(156, 130, 109);
  constexpr auto light = Color(198, 170, 145);
  constexpr auto stripe = Color(91, 73, 65);
  constexpr auto chin = Color(227, 205, 177);
  constexpr auto ear = Color(193, 127, 125);
  constexpr auto iris = Color(148, 182, 112);
  constexpr auto highlight = Color(247, 245, 224);
  const int tail_y = frame == 3 || frame == 4 ? 13 : 15;
  art.Ellipse(18, 25, 16, 2, Color(10, 12, 13, 65));
  art.Ellipse(29, 22, 6, 3, outline);
  art.Rect(31, tail_y + 1, 5, 9 - (tail_y - 13), outline);
  art.Ellipse(33, tail_y, 2, 2, outline);
  art.Rect(32, tail_y + 1, 3, 7 - (tail_y - 13), stripe);
  art.Rect(32, tail_y + 2, 3, 2, fur);
  art.Ellipse(24, 19, 9, 5, outline);
  art.Ellipse(24, 19, 8, 4, fur);
  art.Rect(21, 20, 3, 4, stripe);
  art.Rect(26, 16, 2, 5, stripe);
  art.Rect(30, 18, 2, 3, stripe);
  art.Ellipse(24, 23, 4, 2, outline);
  art.Rect(21, 22, 7, 2, light);
  art.Ellipse(11, 23, 4, 2, outline);
  art.Rect(8, 22, 7, 2, light);
  art.Ellipse(14, 15, 10, 8, outline);
  art.Ellipse(14, 15, 9, 7, fur);
  // Square-pixel ears, the tabby forehead and cheek markings, then muzzle.
  art.Rect(5, 4, 4, 7, outline);
  art.Rect(6, 5, 4, 5, fur);
  art.Rect(6, 6, 2, 3, ear);
  art.Rect(19, 4, 4, 7, outline);
  art.Rect(18, 5, 4, 5, fur);
  art.Rect(20, 6, 2, 3, ear);
  art.Rect(11, 9, 2, 3, stripe);
  art.Rect(15, 9, 2, 3, stripe);
  art.Rect(13, 10, 2, 3, stripe);
  art.Rect(5, 15, 3, 2, stripe);
  art.Rect(20, 15, 3, 2, stripe);
  art.Ellipse(14, 19, 5, 2, chin);
  art.Rect(13, 17, 3, 1, ear);
  art.Rect(14, 18, 1, 2, outline);
  art.Rect(12, 20, 5, 1, stripe);
  art.Rect(3, 18, 5, 1, chin);
  art.Rect(21, 18, 5, 1, chin);
  if (frame == 7) {
    art.Rect(8, 15, 4, 1, outline);
    art.Rect(17, 15, 4, 1, outline);
  } else {
    art.Rect(8, 13, 4, 3, outline);
    art.Rect(17, 13, 4, 3, outline);
    art.Rect(9, 14, 2, 2, iris);
    art.Rect(18, 14, 2, 2, iris);
    art.Rect(10, 13, 1, 1, highlight);
    art.Rect(19, 13, 1, 1, highlight);
  }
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
  window_ = CreateWindowExW(kStyle, kWindowClass, L"MineCord desktop pet",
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
  if (!animation_paused_) SetTimer(window_, kIdleTimer, 450, nullptr);
  return true;
}

void DesktopCompanion::Hide() {
  visible_ = false;
  if (!window_) return;
  StopDrag();
  KillTimer(window_, kIdleTimer);
  ShowWindow(window_, SW_HIDE);
}

void DesktopCompanion::Shutdown() {
  Hide();
  if (window_) DestroyWindow(window_);
  window_ = nullptr;
  owner_ = nullptr;
  positioned_ = false;
  click_through_ = false;
  animation_paused_ = false;
  frame_ = 0;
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
  if (!window_ || !visible_) return;
  if (paused) {
    KillTimer(window_, kIdleTimer);
    frame_ = 0;
    Draw();
  } else {
    SetTimer(window_, kIdleTimer, 450, nullptr);
  }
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
      auto* colors = static_cast<std::uint32_t*>(pixels);
      std::fill_n(colors, size.cx * size.cy, 0);
      PixelArt art(colors, scale);
      DrawTabby(art, frame_);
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
      if (wparam == kIdleTimer && !animation_paused_ && visible_ &&
          IsWindowVisible(window)) {
        frame_ = (frame_ + 1) % 9;
        if (frame_ == 3 || frame_ == 5 || frame_ == 7 || frame_ == 8) Draw();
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
      KillTimer(window, kDragTimer);
      SetWindowLongPtrW(window, GWLP_USERDATA, 0);
      window_ = nullptr;
      owner_ = nullptr;
      visible_ = false;
      dragging_ = false;
      click_through_ = false;
      break;
  }
  return DefWindowProcW(window, message, wparam, lparam);
}
