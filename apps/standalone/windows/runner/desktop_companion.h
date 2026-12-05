#ifndef RUNNER_DESKTOP_COMPANION_H_
#define RUNNER_DESKTOP_COMPANION_H_

#include <windows.h>

// A local, in-process Win32 desktop pet. No web content or account access.
class DesktopCompanion final {
 public:
  DesktopCompanion() = default;
  ~DesktopCompanion();
  DesktopCompanion(const DesktopCompanion&) = delete;
  DesktopCompanion& operator=(const DesktopCompanion&) = delete;

  bool Show(HWND owner);
  void Hide();
  void Shutdown();
  void SetClickThrough(bool enabled);
  void RestoreAfterOwnerChange();

  bool visible() const { return visible_; }
  bool click_through() const { return click_through_; }

 private:
  static LRESULT CALLBACK WindowProc(HWND window, UINT message, WPARAM wparam,
                                     LPARAM lparam) noexcept;
  LRESULT HandleMessage(HWND window, UINT message, WPARAM wparam,
                        LPARAM lparam) noexcept;

  bool EnsureWindow(HWND owner);
  bool Draw();
  void StopDrag();
  void ClampToMonitor(POINT proposed, POINT monitor_hint);
  POINT StartingPosition() const;

  HWND window_ = nullptr;
  HWND owner_ = nullptr;
  POINT position_{};
  POINT drag_offset_{};
  bool visible_ = false;
  bool positioned_ = false;
  bool click_through_ = false;
  bool dragging_ = false;
  unsigned int frame_ = 0;
};

#endif  // RUNNER_DESKTOP_COMPANION_H_
