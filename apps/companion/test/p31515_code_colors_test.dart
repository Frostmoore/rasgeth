// p3.15.15: text on the code background (always dark) is light in both themes, and an inline code
// span's background lets the selection highlight show through.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/theme/colors.dart';
import 'package:rgcompanion/theme/theme.dart';
import 'package:rgcompanion/ui/chat/tool_line.dart';
import 'package:rgcompanion/ui/markdown.dart';

double _contrast(Color a, Color b) {
  final la = a.computeLuminance(), lb = b.computeLuminance();
  final hi = la > lb ? la : lb, lo = la > lb ? lb : la;
  return (hi + .05) / (lo + .05);
}

Widget _app(Brightness b, Widget child) => MaterialApp(
  theme: buildTheme(b),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

void main() {
  test('what is drawn on the code background reads in both themes', () {
    for (final c in [RgColors.light, RgColors.dark]) {
      expect(_contrast(c.codeText, c.code), greaterThanOrEqualTo(4.5));
      expect(_contrast(c.codeDim, c.code), greaterThanOrEqualTo(4.5));
      expect(_contrast(c.codeOk, c.code), greaterThanOrEqualTo(4.5));
      expect(_contrast(c.codeErr, c.code), greaterThanOrEqualTo(4.5));
    }
    final mid = RgColors.light.lerp(RgColors.dark, .5);
    expect(_contrast(mid.codeText, mid.code), greaterThanOrEqualTo(4.5));
  });

  testWidgets('light theme: a tool\'s detail text has contrast with its dark box', (tester) async {
    final item = ToolItem(key: 'e1', callId: 'c', tool: 'bash', input: {'command': 'ls'})
      ..ok = true
      ..output = 'a.txt';
    await tester.pumpWidget(_app(Brightness.light, ToolLine(item: item)));
    await tester.tap(find.byType(InkWell).first);
    await tester.pump();
    final box = tester.widget<Container>(find.byKey(const Key('tool-detail-e1')));
    final fill = (box.decoration! as BoxDecoration).color!;
    final text = tester.widget<SelectableText>(
      find.descendant(
        of: find.byKey(const Key('tool-detail-e1')),
        matching: find.byType(SelectableText),
      ),
    );
    expect(_contrast(text.style!.color!, fill), greaterThanOrEqualTo(4.5));
  });

  testWidgets('an inline code span has a translucent background, so selection shows', (
    tester,
  ) async {
    for (final b in [Brightness.light, Brightness.dark]) {
      await tester.pumpWidget(_app(b, const SafeMarkdown('say `code` here')));
      final alphas = <double>[];
      void take(InlineSpan s) {
        if (s is TextSpan && s.style?.backgroundColor != null) {
          alphas.add(s.style!.backgroundColor!.a);
        }
      }

      void walk(InlineSpan? root) {
        if (root == null) return;
        take(root);
        root.visitChildren((s) {
          take(s);
          return true;
        });
      }

      for (final t in tester.widgetList<Text>(find.byType(Text))) {
        walk(t.textSpan);
      }
      for (final t in tester.widgetList<SelectableText>(find.byType(SelectableText))) {
        walk(t.textSpan);
      }
      for (final r in tester.widgetList<RichText>(find.byType(RichText))) {
        walk(r.text);
      }
      expect(alphas, isNotEmpty);
      expect(alphas.every((a) => a < 1), isTrue);
    }
  });
}
