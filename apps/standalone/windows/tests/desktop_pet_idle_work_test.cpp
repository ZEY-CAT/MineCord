#include "../runner/desktop_pet_animation.h"
#include "../runner/desktop_pet_raster.h"

#include <cassert>
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

int main() {
  using desktop_pet_animation::CanArm;
  using desktop_pet_animation::Next;
  using Event = std::pair<unsigned, unsigned>;
  assert(CanArm(true, true, false, false));
  assert(!CanArm(false, true, false, false));  // User hid the desktop pet.
  assert(!CanArm(true, false, false, false));  // OS hid its popup.
  assert(!CanArm(true, true, true, false));    // User paused animation.
  assert(!CanArm(true, true, false, true));    // Do not queue another timer.

  constexpr unsigned duration = 40500;
  std::vector<Event> baseline, next_pose;
  unsigned baseline_callbacks = 0;
  for (unsigned ms = 450, frame = 1; ms <= duration;
       ms += 450, frame = (frame + 1) % 9) {
    ++baseline_callbacks;
    if (frame == 3 || frame == 5 || frame == 7 || frame == 8)
      baseline.emplace_back(ms, frame);
  }
  unsigned ms = 0;
  for (unsigned frame = 0;;) {
    const auto step = Next(frame);
    ms += step.delay_ms;
    if (ms > duration) break;
    frame = step.frame;
    next_pose.emplace_back(ms, frame);
  }
  assert(baseline == next_pose);
  assert(baseline_callbacks == 90);
  assert(next_pose.size() == 40);
  std::cout << duration << "ms timer callbacks: "
            << baseline_callbacks << " to " << next_pose.size()
            << "; same " << next_pose.size() << " pose changes\n";

  using desktop_pet_raster::DrawScaledTabby;
  using desktop_pet_raster::DrawTabby;
  using desktop_pet_raster::kColumns;
  using desktop_pet_raster::kRows;
  using desktop_pet_raster::PixelArt;
  for (int scale = 3; scale <= 10; ++scale) {
    const int pixel_count = kColumns * kRows * scale * scale;
    std::vector<std::uint32_t> before(pixel_count);
    std::vector<std::uint32_t> after(pixel_count);
    unsigned before_total = 0, after_total = 0;
    for (unsigned frame = 0; frame < 9; ++frame) {
      std::fill(before.begin(), before.end(), 0);
      std::fill(after.begin(), after.end(), 0xA5A5A5A5);
      unsigned baseline_writes = static_cast<unsigned>(pixel_count);
      PixelArt old_style(before.data(), scale, [&baseline_writes](int n) {
        baseline_writes += n;
      });
      DrawTabby(old_style, frame);
      unsigned scaled_writes = 0;
      DrawScaledTabby(after.data(), scale, frame, [&scaled_writes](int n) {
        scaled_writes += n;
      });
      assert(before == after);
      assert(scaled_writes < baseline_writes);
      before_total += baseline_writes;
      after_total += scaled_writes;
    }
    if (scale == 4 || scale == 6 || scale == 8) {
      std::cout << scale << "x pixel writes, 9 fixture frames: "
                << before_total << " to " << after_total << '\n';
    }
  }
}
