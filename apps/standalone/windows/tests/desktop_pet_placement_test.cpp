#include "../runner/desktop_pet_placement.h"

#include <cassert>

using desktop_pet_placement::Clamp;
using desktop_pet_placement::CursorTopLeft;
using desktop_pet_placement::PixelScale;
using desktop_pet_placement::Point;

int main() {
  assert(PixelScale(0) == 4);
  assert(PixelScale(72) == 3);
  assert(PixelScale(96) == 4);
  assert(PixelScale(120) == 5);
  assert(PixelScale(144) == 6);
  assert(PixelScale(192) == 8);
  assert(PixelScale(528) == 10);

  const auto left_screen = Clamp({-4000, 1400}, {-1920, -80, 0, 1000}, 6);
  assert(left_screen.x == -1920);
  assert(left_screen.y == 832);
  const auto clamp_right = Clamp({-12, 30}, {-1920, -80, 0, 1000}, 6);
  assert(clamp_right.x == -228);
  assert(clamp_right.y == 30);

  const auto removed_monitor = Clamp({-1600, -300}, {0, 0, 1920, 1040}, 4);
  assert(removed_monitor.x == 0);
  assert(removed_monitor.y == 0);
  const auto work_area_change = Clamp({1790, 985}, {0, 0, 1920, 1000}, 4);
  assert(work_area_change.x == 1768);
  assert(work_area_change.y == 888);
  const auto tiny_area = Clamp({900, -82}, {-23, 7, 7, 31}, 10);
  assert(tiny_area.x == -23);
  assert(tiny_area.y == 7);

  const Point cursor_left{-900, 300};
  const Point original_grab{26, 17};
  const auto drag_normal = CursorTopLeft(cursor_left, original_grab, 4, 4);
  assert(drag_normal.x == -926);
  assert(drag_normal.y == 283);
  const auto drag_high_dpi = CursorTopLeft(cursor_left, original_grab, 4, 6);
  assert(drag_high_dpi.x == -939);
  assert(drag_high_dpi.y == 274);
  const auto drag_higher_dpi = CursorTopLeft(cursor_left, original_grab, 4, 8);
  assert(drag_higher_dpi.x == -952);
  assert(drag_higher_dpi.y == 266);
  // Original grab unchanged after moving onto a different scale and back.
  const auto drag_back = CursorTopLeft(cursor_left, original_grab, 4, 4);
  assert(drag_back.x == drag_normal.x);
  assert(drag_back.y == drag_normal.y);
}
