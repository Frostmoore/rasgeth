// The text size (3.14.2), the page's `TextSizePicker`: four drawn choices and a line of text that
// follows the choice at once. Never a native radio button.
import 'package:flutter/material.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../theme/text_size.dart';
import 'model_sheet.dart' show ChoiceRow;

String textSizeName(AppLocalizations l, RgTextSize s) => switch (s) {
  RgTextSize.small => l.textSizeSmall,
  RgTextSize.normal => l.textSizeNormal,
  RgTextSize.large => l.textSizeLarge,
  RgTextSize.xlarge => l.textSizeXLarge,
};

class TextSizePicker extends StatelessWidget {
  const TextSizePicker({super.key, required this.app});

  final AppController app;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ChoiceRow(
          keyPrefix: 'text-size',
          values: [for (final s in RgTextSize.values) s.name],
          selected: app.textSize.name,
          label: (v) => textSizeName(l, RgTextSize.parse(v)),
          onChanged: (v) => app.setTextSize(RgTextSize.parse(v)),
        ),
        const SizedBox(height: 8),
        Text(
          l.textSizePreview,
          key: const Key('text-size-preview'),
          style: TextStyle(color: c.dim),
        ),
      ],
    );
  }
}
