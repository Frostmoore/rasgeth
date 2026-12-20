// What a computer must be able to do for the `screen` operation, one implementation per system
// (Windows: user32/gdi32, macOS: CoreGraphics, Linux: X11). The service above it knows nothing of
// the system; the key names, the arithmetic and the stop logic are pure and tested on their own.
import 'dart:io';
import 'dart:typed_data';

import 'input.dart';

/// A picture taken by a driver: raw pixels, not yet scaled or compressed.
class RawShot {
  const RawShot({
    required this.width,
    required this.height,
    required this.stride,
    required this.bytes,
    this.bgra = true,
  });

  final int width;
  final int height;

  /// Bytes per row (at least width * 4).
  final int stride;
  final Uint8List bytes;

  /// True for B, G, R, X bytes (Windows, X11); false for R, G, B, A.
  final bool bgra;
}

/// The JPEG sent back and the screen's real size in pixels.
class ScreenShot {
  const ScreenShot(this.jpeg, this.width, this.height);

  final Uint8List jpeg;
  final int width;
  final int height;
}

/// A refusal the person can fix (a permission, Wayland): said as it is.
class ScreenUnavailable implements Exception {
  const ScreenUnavailable(this.message);
  final String message;
  @override
  String toString() => message;
}

abstract class ScreenDriver {
  /// The screen as raw pixels (its real size).
  Future<RawShot> grab();

  /// Does one gesture or key press. Throws [ScreenUnavailable] when the system forbids it.
  Future<void> input(ScreenInput i);

  /// Where the mouse is, in the pixels `input` uses; null when it cannot be read.
  Future<(int, int)?> cursor();

  /// Whether the Escape key is held down now.
  Future<bool> escapeDown();
}

/// A driver that learns of the person's own touches (a phone, which has no cursor to compare).
abstract interface class PersonTouchSource {
  /// Called when the person touches the screen while no agent gesture is in flight.
  abstract void Function()? onPersonTouch;
}

/// Opens the right system settings pane when a permission is missing (macOS only; a no-op
/// elsewhere). [which]: `screen` (Screen Recording) or `input` (Accessibility).
Future<void> openPermissionPane(String which) async {
  if (!Platform.isMacOS) return;
  final pane = which == 'screen' ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility';
  await Process.run('open', ['x-apple.systempreferences:com.apple.preference.security?$pane']);
}
