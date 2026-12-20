// The `screen` operation's body as the app reads it (packages/protocol/src/screen.ts): `look`
// and `input` with the mouse and keyboard gestures. Coordinates are fractions of the screen.
import '../ops.dart';

sealed class ScreenInput {
  const ScreenInput();

  /// True for what moves or presses the mouse (the cursor follows).
  bool get movesMouse => false;

  static ScreenInput parse(Object? raw) {
    if (raw is! Map) throw const NodeOpError('invalid', 'No input');
    double frac(Object? v, String what) {
      if (v is num && v >= 0 && v <= 1) return v.toDouble();
      throw NodeOpError('invalid', '$what must be between 0 and 1');
    }

    double? optFrac(Object? v, String what) => v == null ? null : frac(v, what);
    (double, double) point(Object? v, String what) {
      if (v is! Map) throw NodeOpError('invalid', 'No $what');
      return (frac(v['x'], '$what x'), frac(v['y'], '$what y'));
    }

    int steps(Object? v, String what) {
      if (v == null) return 0;
      if (v is num && v == v.toInt() && v.abs() <= 100) return v.toInt();
      throw NodeOpError('invalid', '$what must be a whole number from -100 to 100');
    }

    switch (raw['kind']) {
      case 'move':
        return MoveInput(frac(raw['x'], 'x'), frac(raw['y'], 'y'));
      case 'click':
        final b = raw['button'] ?? 'left';
        if (b != 'left' && b != 'right' && b != 'middle') {
          throw const NodeOpError('invalid', 'Unknown button');
        }
        return ClickInput(
          frac(raw['x'], 'x'),
          frac(raw['y'], 'y'),
          button: b as String,
          twice: raw['double'] == true,
        );
      case 'drag':
        final (fx, fy) = point(raw['from'], 'from');
        final (tx, ty) = point(raw['to'], 'to');
        return DragInput(fx, fy, tx, ty);
      case 'scroll':
        return ScrollInput(
          x: optFrac(raw['x'], 'x'),
          y: optFrac(raw['y'], 'y'),
          dx: steps(raw['dx'], 'dx'),
          dy: steps(raw['dy'], 'dy'),
        );
      case 'type':
        final t = raw['text'];
        if (t is! String || t.isEmpty || t.length > 4000) {
          throw const NodeOpError('invalid', 'text must have 1 to 4000 characters');
        }
        return TypeInput(t);
      case 'key':
        final k = raw['key'];
        if (k is! String || k.trim().isEmpty) throw const NodeOpError('invalid', 'No key');
        final mods = [
          for (final m in (raw['modifiers'] is List ? raw['modifiers'] as List : const []))
            if (m is String) m,
        ];
        for (final m in mods) {
          if (!const {'ctrl', 'alt', 'shift', 'meta'}.contains(m)) {
            throw NodeOpError('invalid', 'Unknown modifier: $m');
          }
        }
        return KeyInput(k.trim(), mods);
      default:
        throw const NodeOpError('invalid', 'Unknown input');
    }
  }
}

class MoveInput extends ScreenInput {
  const MoveInput(this.x, this.y);
  final double x, y;
  @override
  bool get movesMouse => true;
}

class ClickInput extends ScreenInput {
  const ClickInput(this.x, this.y, {this.button = 'left', this.twice = false});
  final double x, y;
  final String button;
  final bool twice;
  @override
  bool get movesMouse => true;
}

class DragInput extends ScreenInput {
  const DragInput(this.fromX, this.fromY, this.toX, this.toY);
  final double fromX, fromY, toX, toY;
  @override
  bool get movesMouse => true;
}

class ScrollInput extends ScreenInput {
  const ScrollInput({this.x, this.y, this.dx = 0, this.dy = 0});
  final double? x, y;
  final int dx, dy;
  @override
  bool get movesMouse => x != null && y != null;
}

class TypeInput extends ScreenInput {
  const TypeInput(this.text);
  final String text;
}

class KeyInput extends ScreenInput {
  const KeyInput(this.key, this.modifiers);
  final String key;
  final List<String> modifiers;
}
