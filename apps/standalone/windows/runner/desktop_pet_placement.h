#ifndef RUNNER_DESKTOP_PET_PLACEMENT_H_
#define RUNNER_DESKTOP_PET_PLACEMENT_H_

#include <algorithm>
#include <cstdint>

namespace desktop_pet_placement {

constexpr int kColumns = 38;
constexpr int kRows = 28;

struct Point {
  long x;
  long y;
};

struct WorkArea {
  long left;
  long top;
  long right;
  long bottom;
};

constexpr int PixelScale(unsigned int dpi) {
  if (!dpi) dpi = 96;
  const auto rounded = (4LL * dpi + 48) / 96;
  return static_cast<int>(std::clamp(rounded, 3LL, 10LL));
}

constexpr Point Clamp(Point proposed, WorkArea work, int scale) {
  const auto right = std::max(work.left, work.right - kColumns * scale);
  const auto bottom = std::max(work.top, work.bottom - kRows * scale);
  return {std::clamp(proposed.x, work.left, right),
          std::clamp(proposed.y, work.top, bottom)};
}

// The mouse-down offset is relative to the old display's pixel scale.
// Scale it from that original anchor on each move, not from the last screen,
// to avoid accumulating round-off when dragging across mixed-DPI monitors.
constexpr Point CursorTopLeft(Point cursor, Point grab, int grab_scale,
                             int draw_scale) {
  const long denominator = std::max(1, grab_scale);
  const auto scale_offset = [denominator, draw_scale](long value) {
    const auto scaled = static_cast<std::int64_t>(value) * draw_scale;
    const auto rounding = scaled < 0 ? -denominator / 2 : denominator / 2;
    return static_cast<long>((scaled + rounding) / denominator);
  };
  return {cursor.x - scale_offset(grab.x), cursor.y - scale_offset(grab.y)};
}

}  // namespace desktop_pet_placement

#endif  // RUNNER_DESKTOP_PET_PLACEMENT_H_
