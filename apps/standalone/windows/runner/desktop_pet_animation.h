#ifndef RUNNER_DESKTOP_PET_ANIMATION_H_
#define RUNNER_DESKTOP_PET_ANIMATION_H_

namespace desktop_pet_animation {

// These are the original visible poses, not the intermediate 450 ms ticks.
// Timeline: rest (1350 ms initially), tail up (900 ms), rest (900 ms),
// blink (450 ms), rest (1800 ms), then repeat from tail up.
constexpr unsigned kInitialRest = 0;
constexpr unsigned kTailUp = 3;
constexpr unsigned kRestAfterTail = 5;
constexpr unsigned kBlink = 7;
constexpr unsigned kRestAfterBlink = 8;

struct Transition {
  unsigned frame;
  unsigned delay_ms;
};

constexpr bool CanArm(bool requested_visible, bool window_visible,
                      bool paused, bool already_armed) {
  return requested_visible && window_visible && !paused && !already_armed;
}

constexpr Transition Next(unsigned frame) {
  switch (frame) {
    case kTailUp: return {kRestAfterTail, 900};
    case kRestAfterTail: return {kBlink, 900};
    case kBlink: return {kRestAfterBlink, 450};
    case kRestAfterBlink: return {kTailUp, 1800};
    default: return {kTailUp, 1350};
  }
}

}  // namespace desktop_pet_animation

#endif  // RUNNER_DESKTOP_PET_ANIMATION_H_
