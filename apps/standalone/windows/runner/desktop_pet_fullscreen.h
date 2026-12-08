#ifndef RUNNER_DESKTOP_PET_FULLSCREEN_H_
#define RUNNER_DESKTOP_PET_FULLSCREEN_H_

namespace desktop_pet_fullscreen {

struct Bounds {
  long left;
  long top;
  long right;
  long bottom;
};

constexpr bool CoversMonitor(Bounds window, Bounds monitor) {
  return monitor.left < monitor.right && monitor.top < monitor.bottom &&
         window.left <= monitor.left && window.top <= monitor.top &&
         window.right >= monitor.right && window.bottom >= monitor.bottom;
}

constexpr bool ShouldWatch(bool enabled, bool requested_visible,
                           bool window_visible, bool manually_paused,
                           bool reduced_motion) {
  return enabled && requested_visible && window_visible && !manually_paused &&
         !reduced_motion;
}

}  // namespace desktop_pet_fullscreen

#endif  // RUNNER_DESKTOP_PET_FULLSCREEN_H_
