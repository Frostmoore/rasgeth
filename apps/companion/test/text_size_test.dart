// 3.14.2: the text size: four steps, the root text scaler follows the choice at once, and the
// choice is kept on the device.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/theme/theme.dart';
import 'package:rgcompanion/theme/text_size.dart';
import 'package:rgcompanion/ui/text_size_picker.dart';

void main() {
  late MemoryAppPrefs prefs;
  late AppController app;
  setUp(() {
    prefs = MemoryAppPrefs();
    app = AppController(
      tokens: MemoryTokenStore(),
      prefs: prefs,
      platform: DevicePlatform.android,
      liveEnabled: false,
    )..locale = const Locale('it');
  });

  Widget host() => ListenableBuilder(
    listenable: app,
    builder: (context, _) => MaterialApp(
      theme: buildTheme(Brightness.light, app.accent),
      locale: const Locale('it'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) => RgTextScale(size: app.textSize, child: child!),
      home: Scaffold(
        body: Builder(
          builder: (context) => Column(
            children: [
              TextSizePicker(app: app),
              Text('${MediaQuery.textScalerOf(context).scale(10)}', key: const Key('probe')),
            ],
          ),
        ),
      ),
    ),
  );

  String probe(WidgetTester t) => (t.widget(find.byKey(const Key('probe'))) as Text).data!;

  testWidgets('the four steps scale the whole app and are remembered', (tester) async {
    expect(RgTextSize.values.map((s) => s.scale), [0.9, 1.0, 1.15, 1.3]);
    await tester.pumpWidget(host());
    expect(probe(tester), '10.0');
    expect(find.text('Dimensione del testo'), findsNothing);

    await tester.tap(find.byKey(const Key('text-size-xlarge')));
    await tester.pump();
    expect(app.textSize, RgTextSize.xlarge);
    expect(double.parse(probe(tester)), closeTo(13.0, 0.001));
    expect(await prefs.get('textSize'), 'xlarge');

    await tester.tap(find.byKey(const Key('text-size-small')));
    await tester.pump();
    expect(double.parse(probe(tester)), closeTo(9.0, 0.001));

    await tester.tap(find.byKey(const Key('text-size-normal')));
    await tester.pump();
    expect(probe(tester), '10.0');
    expect(await prefs.get('textSize'), isNull);
  });

  test('restores the saved size, normal for anything unknown', () async {
    await prefs.set('textSize', 'large');
    await app.restore();
    expect(app.textSize, RgTextSize.large);
    expect(RgTextSize.parse('huge'), RgTextSize.normal);
  });
}
