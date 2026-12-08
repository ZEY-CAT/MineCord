#ifndef RUNNER_DESKTOP_COMPANION_H_
#define RUNNER_DESKTOP_COMPANION_H_

#include <windows.h>

#include "desktop_pet_animation.h"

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
  void SetAnimationPaused(bool paused);
  void SetPauseInFullScreen(bool enabled);
  void SetPerformanceMode(desktop_pet_animation::Mode mode);

  bool visible() const { return visible_; }
  bool click_through() const { return click_through_; }
  bool animation_paused() const { return animation_paused_; }
  bool pause_in_full_screen() const { return pause_in_full_screen_; }

 private:
  static LRESULT CALLBACK WindowProc(HWND window, UINT message, WPARAM wparam,
                                     LPARAM lparam) noexcept;
  LRESULT HandleMessage(HWND window, UINT message, WPARAM wparam,
                        LPARAM lparam) noexcept;

  bool EnsureWindow(HWND owner);
  bool Draw();
  void ArmIdleTimer(bool reported_shown = false);
  void StopIdleTimer();
  void RefreshMotionPreference();
  void SyncFullScreenWatch();
  void StopFullScreenWatch();
  void UpdateFullScreenPause();
  void RefreshIdleAnimation();
  bool IsAnimationPaused() const;
  void StopDrag();
  void ClampToMonitor(POINT proposed, POINT monitor_hint);
  void ClampToCursor(POINT cursor);
  POINT StartingPosition() const;

  HWND window_ = nullptr;
  HWND owner_ = nullptr;
  POINT position_{};
  POINT drag_offset_{};
  bool visible_ = false;
  bool positioned_ = false;
  bool click_through_ = false;
  bool dragging_ = false;
  bool animation_paused_ = false;
  bool reduced_motion_ = true;
  bool pause_in_full_screen_ = false;
  bool full_screen_watch_armed_ = false;
  bool full_screen_paused_ = false;
  desktop_pet_animation::Mode mode_ = desktop_pet_animation::Mode::kBalanced;
  int scale_ = 4;
  int drag_start_scale_ = 4;
  unsigned int frame_ = 0;
  ULONGLONG idle_due_ = 0;
};

#endif  // RUNNER_DESKTOP_COMPANION_H_
