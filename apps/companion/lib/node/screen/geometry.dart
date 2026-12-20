// The arithmetic of the screen, pure: fractions to pixels, the size a picture is sent at, and
// Windows' normalised absolute coordinates over the virtual desktop.
import 'dart:math' as math;

/// The pixel of a fraction (0..1) on an axis [size] pixels long: the last pixel for 1.
int pixelOf(double fraction, int size) => (fraction * (size - 1)).round().clamp(0, size - 1);

/// The size a picture of [width]x[height] is sent at for [maxWidth] (default 1280): never larger
/// than the screen, the proportions kept.
(int, int) scaledSize(int width, int height, int? maxWidth) {
  final cap = maxWidth ?? kDefaultLookWidth;
  if (width <= cap) return (width, height);
  return (cap, math.max(1, (height * cap / width).round()));
}

const int kDefaultLookWidth = 1280;

/// Windows' MOUSEEVENTF_ABSOLUTE|VIRTUALDESK coordinate (0..65535 over the virtual desktop that
/// starts at [origin] and is [span] pixels long) for the pixel [px]: the middle of the pixel.
int winAbsolute(int px, int origin, int span) =>
    (((px - origin) + 0.5) * 65536 / span).floor().clamp(0, 65535);

/// Pixels per inch to a scale factor (96 dpi is 1.0): what a DPI-unaware process would be off by.
double dpiScale(int dpi) => dpi / 96.0;
