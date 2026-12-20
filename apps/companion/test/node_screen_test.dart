// 3.19: Settings › This device. «Rasgeth can use this computer» is off until the person switches
// it on; commands and files appear under it; a phone shows a line instead; no native switches.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/settings/this_device_screen.dart';
import 'package:rgcompanion/theme/theme.dart';

Widget _app(AppController c) => AppScope(
  controller: c,
  child: MaterialApp(
    locale: const Locale('it'),
    supportedLocales: AppLocalizations.supportedLocales,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    theme: buildTheme(Brightness.light),
    home: const ThisDeviceScreen(),
  ),
);

void main() {
  testWidgets('off by default; switching on shows commands and files, off hides them', (t) async {
    final c = AppController(platform: DevicePlatform.linux);
    await c.nodes.load();
    await t.pumpWidget(_app(c));
    expect(find.text('Rasgeth può usare questo computer'), findsOneWidget);
    expect(c.nodes.switches.on, isFalse);
    expect(find.byKey(const Key('this-device-commands')), findsNothing);
    expect(find.byType(Switch), findsNothing);
    expect(find.byType(Checkbox), findsNothing);

    // No server saved here: switching on pairs with none, and the screen says what to do.
    await t.tap(find.byKey(const Key('this-device-use')));
    await t.pumpAndSettle();
    expect(c.nodes.switches.on, isTrue);
    expect(find.byKey(const Key('this-device-commands')), findsOneWidget);
    expect(find.byKey(const Key('this-device-files')), findsOneWidget);
    expect(find.textContaining('Accedi prima a un Rasgeth'), findsOneWidget);

    await t.tap(find.byKey(const Key('this-device-files')));
    await t.pumpAndSettle();
    expect(c.nodes.switches.fs, isFalse);
    expect(c.nodes.switches.abilities, {'exec'});
    await t.tap(find.byKey(const Key('this-device-commands')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-both-off')), findsOneWidget);

    await t.tap(find.byKey(const Key('this-device-use')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-commands')), findsNothing);
  });

  testWidgets('a phone: nothing to switch, a line says so', (t) async {
    final c = AppController(platform: DevicePlatform.android);
    await t.pumpWidget(_app(c));
    expect(find.byKey(const Key('this-device-not-here')), findsOneWidget);
    expect(find.byKey(const Key('this-device-use')), findsNothing);
    c.servers = const [SavedServer(id: 'a', label: 'Casa', address: 'http://127.0.0.1:1')];
    await c.nodes.sync();
    expect(c.nodes.states, isEmpty);
  });
}
