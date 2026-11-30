// The text size (3.14.2), the page's `textsize.ts`: four steps that scale every text in the app
// through the root `MediaQuery`'s text scaler. Kept on this device like the accent.
import 'package:flutter/widgets.dart';

enum RgTextSize {
  small(0.9),
  normal(1.0),
  large(1.15),
  xlarge(1.3);

  const RgTextSize(this.scale);

  final double scale;

  /// The saved name, or [normal] for nothing or something unknown.
  static RgTextSize parse(String? name) =>
      RgTextSize.values.firstWhere((s) => s.name == name, orElse: () => RgTextSize.normal);
}

/// Wraps the app's pages so every text follows [size]. A phone's own font setting still counts:
/// the two multiply.
class RgTextScale extends StatelessWidget {
  const RgTextScale({super.key, required this.size, required this.child});

  final RgTextSize size;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    if (size == RgTextSize.normal) return child;
    final base = mq.textScaler.scale(1.0);
    return MediaQuery(
      data: mq.copyWith(textScaler: TextScaler.linear(base * size.scale)),
      child: child,
    );
  }
}
