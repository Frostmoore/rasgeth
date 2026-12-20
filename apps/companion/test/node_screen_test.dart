// 3.19: Settings › This device. «Rasgeth can use this computer» is off until the person switches
// it on; commands and files appear under it; a phone shows a line instead; no native switches.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/node/screen/banner.dart';
import 'package:rgcompanion/node/screen/window.dart';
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
    expect(find.byKey(const Key('this-device-screen')), findsOneWidget);
    expect(c.nodes.switches.abilities, {'exec', 'fs', 'screen'});
    expect(find.textContaining('Accedi prima a un Rasgeth', skipOffstage: false), findsOneWidget);

    await t.tap(find.byKey(const Key('this-device-files')));
    await t.pumpAndSettle();
    expect(c.nodes.switches.fs, isFalse);
    expect(c.nodes.switches.abilities, {'exec', 'screen'});
    await t.tap(find.byKey(const Key('this-device-screen')));
    await t.pumpAndSettle();
    expect(c.nodes.switches.abilities, {'exec'});
    await t.tap(find.byKey(const Key('this-device-commands')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-both-off')), findsOneWidget);

    await t.tap(find.byKey(const Key('this-device-use')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-commands')), findsNothing);
  });

  testWidgets('the person took control back: a line and «Riprendi» in Settings', (t) async {
    final c = AppController(platform: DevicePlatform.linux);
    await c.nodes.load();
    await t.pumpWidget(_app(c));
    await t.tap(find.byKey(const Key('this-device-use')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-screen-stopped')), findsNothing);
    c.nodes.guard.beforeInput('Rasgeth', (1, 1));
    c.nodes.guard.stop();
    await t.pumpAndSettle();
    expect(find.byKey(const Key('this-device-screen-stopped')), findsOneWidget);
    await t.tap(find.byKey(const Key('this-device-screen-resume')));
    await t.pumpAndSettle();
    expect(c.nodes.guard.stopped, isFalse);
    expect(find.byKey(const Key('this-device-screen-stopped')), findsNothing);
    // Switched off and on again also gives control back.
    c.nodes.guard.stop();
    await c.nodes.setScreen(false);
    await c.nodes.setScreen(true);
    expect(c.nodes.guard.stopped, isFalse);
  });

  testWidgets('the banner: who is driving, «Ferma» stops, «Riprendi» resumes', (t) async {
    final c = AppController(platform: DevicePlatform.linux);
    await t.pumpWidget(
      AppScope(
        controller: c,
        child: MaterialApp(
          locale: const Locale('it'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          theme: buildTheme(Brightness.light),
          home: ScreenControlLayer(
            host: c.nodes,
            child: const Scaffold(body: Text('app')),
          ),
        ),
      ),
    );
    expect(find.byKey(const Key('control-banner')), findsNothing);
    c.nodes.guard.beforeInput('Atlas', (1, 1));
    await t.pump();
    expect(find.text('Atlas sta usando il computer'), findsOneWidget);
    expect(find.text('app'), findsOneWidget);
    await t.tap(find.byKey(const Key('control-stop')));
    await t.pump();
    expect(c.nodes.guard.stopped, isTrue);
    expect(find.text('Hai ripreso il controllo del computer'), findsOneWidget);
    await t.tap(find.byKey(const Key('control-resume')));
    await t.pump();
    expect(find.byKey(const Key('control-banner')), findsNothing);
  });

  testWidgets('the window is the banner while an agent drives, and is given back', (t) async {
    final w = _FakeWindow();
    final c = AppController(platform: DevicePlatform.linux);
    c.nodes.controlWindow = w;
    await t.pumpWidget(
      AppScope(
        controller: c,
        child: MaterialApp(
          locale: const Locale('it'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          theme: buildTheme(Brightness.light),
          home: ScreenControlLayer(
            host: c.nodes,
            child: const Scaffold(body: Text('app')),
          ),
        ),
      ),
    );
    c.nodes.guard.beforeInput('Rasgeth', (1, 1));
    await t.pump();
    expect(w.calls, ['compact']);
    expect(find.text('app'), findsNothing);
    expect(find.byKey(const Key('control-stop')), findsOneWidget);
    c.nodes.guard.stop();
    await t.pump();
    expect(w.calls, ['compact', 'restore']);
    expect(find.text('app'), findsOneWidget);
  });

  testWidgets('a device with nothing to lend (not a computer, phone or tablet): a line says so', (
    t,
  ) async {
    final c = AppController(platform: DevicePlatform.other);
    await t.pumpWidget(_app(c));
    expect(find.byKey(const Key('this-device-not-here')), findsOneWidget);
    expect(find.byKey(const Key('this-device-use')), findsNothing);
    c.servers = const [SavedServer(id: 'a', label: 'Casa', address: 'http://127.0.0.1:1')];
    await c.nodes.sync();
    expect(c.nodes.states, isEmpty);
  });
}

class _FakeWindow implements ControlWindow {
  final List<String> calls = [];
  @override
  Future<void> compact() async => calls.add('compact');
  @override
  Future<void> restore() async => calls.add('restore');
}
