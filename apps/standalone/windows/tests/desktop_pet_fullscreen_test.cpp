#include <cassert>

#include "../runner/desktop_pet_fullscreen.h"

int main() {
  using namespace desktop_pet_fullscreen;
  // Negative coordinates are normal for an external display on the left.
  const Bounds external{-1920, -120, 0, 960};
  const Bounds primary{0, 0, 2560, 1440};
  assert(CoversMonitor(external, external));
  assert(CoversMonitor({-1922, -122, 2, 962}, external));
  assert(!CoversMonitor({-1920, -120, 0, 920}, external));  // Taskbar.
  assert(!CoversMonitor(external, primary));
  assert(!CoversMonitor(primary, {10, 0, 0, 0}));
  assert(!CoversMonitor({0, 1, 2560, 1440}, primary));
  assert(!CoversMonitor({0, 0, 2559, 1440}, primary));
  assert(CoversMonitor(primary, primary));

  assert(ShouldWatch(true, true, true, false, false));
  assert(!ShouldWatch(false, true, true, false, false));
  assert(!ShouldWatch(true, false, true, false, false));
  assert(!ShouldWatch(true, true, false, false, false));
  assert(!ShouldWatch(true, true, true, true, false));
  assert(!ShouldWatch(true, true, true, false, true));
}
