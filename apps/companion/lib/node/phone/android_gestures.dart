// The screen's gestures on Android, as a pure table (3.19, phase 3): how each `ScreenInput` of
// the protocol becomes strokes for `AccessibilityService.dispatchGesture`, a global key, or text.
// Coordinates arrive as fractions of the screen and leave as pixels.
import '../screen/driver.dart';
import '../screen/geometry.dart';
import '../screen/input.dart';

/// One finger's path: pixel points (a single point is a tap or a press), when it starts after the
/// gesture begins, and how long it lasts.
class GestureStroke {
  const GestureStroke(this.points, {this.startMs = 0, required this.durationMs});

  final List<(int, int)> points;
  final int startMs;
  final int durationMs;

  Map<String, Object?> toJson() => {
    'points': [
      for (final (x, y) in points) [x, y],
    ],
    'startMs': startMs,
    'durationMs': durationMs,
  };

  @override
  bool operator ==(Object other) =>
      other is GestureStroke &&
      other.startMs == startMs &&
      other.durationMs == durationMs &&
      other.points.length == points.length &&
      Iterable<int>.generate(points.length).every((i) => other.points[i] == points[i]);

  @override
  int get hashCode => Object.hash(startMs, durationMs, points.length);

  @override
  String toString() => 'Stroke($points, +${startMs}ms, ${durationMs}ms)';
}

sealed class AndroidAction {
  const AndroidAction();
}

/// Fingers on the screen.
class GestureAction extends AndroidAction {
  const GestureAction(this.strokes);
  final List<GestureStroke> strokes;
}

/// `performGlobalAction`: `back`, `home` or `recents`.
class GlobalKeyAction extends AndroidAction {
  const GlobalKeyAction(this.name);
  final String name;
}

/// Text appended to the focused field.
class TypeTextAction extends AndroidAction {
  const TypeTextAction(this.text);
  final String text;
}

/// The keyboard's Enter in the focused field.
class EnterAction extends AndroidAction {
  const EnterAction();
}

/// A phone has no pointer to move: said done, nothing happens.
class NoAction extends AndroidAction {
  const NoAction();
}

const int kTapMs = 50;
const int kLongPressMs = 700;
const int kDoubleTapGapMs = 130;
const int kDragMs = 450;
const int kSwipeMs = 350;

/// A wheel step is this share of the screen's side; one scroll never travels more than the cap.
const double kScrollStep = 0.12;
const double kScrollCap = 0.7;

const Set<String> kGlobalKeys = {'back', 'home', 'recents'};

AndroidAction mapAndroidInput(ScreenInput i, int width, int height) {
  (int, int) at(double x, double y) => (pixelOf(x, width), pixelOf(y, height));
  switch (i) {
    case MoveInput():
      return const NoAction();
    case ClickInput():
      final p = at(i.x, i.y);
      if (i.button == 'right') {
        return GestureAction([
          GestureStroke([p], durationMs: kLongPressMs),
        ]);
      }
      final tap = GestureStroke([p], durationMs: kTapMs);
      if (i.twice) {
        return GestureAction([
          tap,
          GestureStroke([p], startMs: kTapMs + kDoubleTapGapMs, durationMs: kTapMs),
        ]);
      }
      return GestureAction([tap]);
    case DragInput():
      return GestureAction([
        GestureStroke([at(i.fromX, i.fromY), at(i.toX, i.toY)], durationMs: kDragMs),
      ]);
    case ScrollInput():
      // Wheel steps down mean the content moves up: the finger goes up (and left for steps right).
      final fx = i.x ?? 0.5;
      final fy = i.y ?? 0.5;
      double travel(int steps) => (steps * kScrollStep).clamp(-kScrollCap, kScrollCap);
      final tx = (fx - travel(i.dx)).clamp(0.02, 0.98);
      final ty = (fy - travel(i.dy)).clamp(0.02, 0.98);
      final from = at(fx, fy);
      final to = at(tx, ty);
      if (from == to) return const NoAction();
      return GestureAction([
        GestureStroke([from, to], durationMs: kSwipeMs),
      ]);
    case TypeInput():
      return TypeTextAction(i.text);
    case KeyInput():
      final k = i.key.toLowerCase();
      if (i.modifiers.isNotEmpty) {
        throw const ScreenUnavailable('Key combinations are not available on a phone');
      }
      if (kGlobalKeys.contains(k)) return GlobalKeyAction(k);
      if (k == 'enter' || k == 'return') return const EnterAction();
      throw ScreenUnavailable(
        'The key "${i.key}" is not available on a phone: use back, home, recents or Enter '
        '(and "type" for text)',
      );
  }
}
