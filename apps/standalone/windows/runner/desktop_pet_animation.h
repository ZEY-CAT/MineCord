#ifndef RUNNER_DESKTOP_PET_ANIMATION_H_
#define RUNNER_DESKTOP_PET_ANIMATION_H_

#include <optional>
#include <string_view>

namespace desktop_pet_animation {

enum class Mode { kPerformance, kBalanced, kQuality };

constexpr std::optional<Mode> ParseMode(std::string_view value) {
  if (value == "performance") return Mode::kPerformance;
  if (value == "balanced") return Mode::kBalanced;
  if (value == "quality") return Mode::kQuality;
  return std::nullopt;
}

constexpr bool IsPaused(bool manually_paused, bool os_reduced_motion,
                        bool full_screen_paused = false) {
  return manually_paused || os_reduced_motion || full_screen_paused;
}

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

constexpr Transition FullRateNext(unsigned frame) {
  switch (frame) {
    case kTailUp: return {kRestAfterTail, 900};
    case kRestAfterTail: return {kBlink, 900};
    case kBlink: return {kRestAfterBlink, 450};
    case kRestAfterBlink: return {kTailUp, 1800};
    default: return {kTailUp, 1350};
  }
}

constexpr Transition Next(unsigned frame, Mode mode = Mode::kBalanced) {
  auto next = FullRateNext(frame);
  // Preserve every pose and its full native artwork. Performance spends
  // longer in the rest poses rather than making active poses linger.
  if (mode == Mode::kPerformance && next.frame != kRestAfterTail &&
      next.frame != kRestAfterBlink) {
    next.delay_ms *= 3;
  }
  return next;
}

}  // namespace desktop_pet_animation

#endif  // RUNNER_DESKTOP_PET_ANIMATION_H_
