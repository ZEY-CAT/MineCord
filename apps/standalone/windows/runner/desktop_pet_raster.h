#ifndef RUNNER_DESKTOP_PET_RASTER_H_
#define RUNNER_DESKTOP_PET_RASTER_H_

#include <algorithm>
#include <array>
#include <cstdint>

#include "desktop_pet_placement.h"

namespace desktop_pet_raster {

using desktop_pet_placement::kColumns;
using desktop_pet_placement::kRows;

struct IgnoreWrites {
  constexpr void operator()(int) const {}
};

constexpr std::uint32_t Color(std::uint8_t r, std::uint8_t g, std::uint8_t b,
                              std::uint8_t a = 255) {
  return (static_cast<std::uint32_t>(a) << 24) |
         (static_cast<std::uint32_t>(r) * a / 255 << 16) |
         (static_cast<std::uint32_t>(g) * a / 255 << 8) |
         (static_cast<std::uint32_t>(b) * a / 255);
}

template <typename WriteObserver>
class PixelArt {
 public:
  PixelArt(std::uint32_t* pixels, int scale, WriteObserver count)
      : pixels_(pixels), scale_(scale), width_(kColumns * scale), count_(count) {}

  void Rect(int x, int y, int w, int h, std::uint32_t color) {
    const int left = std::max(0, x);
    const int right = std::min(x + w, kColumns);
    const int top = std::max(0, y);
    const int bottom = std::min(y + h, kRows);
    if (left >= right || top >= bottom) return;
    count_((right - left) * (bottom - top) * scale_ * scale_);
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
  WriteObserver count_;
};

template <typename Raster>
void DrawTabby(Raster& art, unsigned int frame) {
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

// Shapes paint into one temporary 38x28 canvas. Expand each pixel exactly
// once into the existing DIB; copy repeated rows instead of painting the
// same full-resolution shapes repeatedly. No persistent bitmap is retained.
template <typename WriteObserver = IgnoreWrites>
void DrawScaledTabby(std::uint32_t* pixels, int scale, unsigned frame,
                    WriteObserver count = {}) {
  std::array<std::uint32_t, kColumns * kRows> logical{};
  count(kColumns * kRows);
  PixelArt art(logical.data(), 1, count);
  DrawTabby(art, frame);

  const int width = kColumns * scale;
  count(width * kRows * scale);
  for (int y = 0; y < kRows; ++y) {
    auto* row = pixels + y * scale * width;
    for (int x = 0; x < kColumns; ++x) {
      std::fill_n(row + x * scale, scale, logical[y * kColumns + x]);
    }
    for (int dy = 1; dy < scale; ++dy) {
      std::copy_n(row, width, row + dy * width);
    }
  }
}

}  // namespace desktop_pet_raster

#endif  // RUNNER_DESKTOP_PET_RASTER_H_
