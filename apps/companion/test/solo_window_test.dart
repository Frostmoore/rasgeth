// p3.20.0: a conversation in a window of its own on computers. The argument that starts the second
// process, what that process may not write (the main copy's tokens and preferences), the menu's
// entry (computers only) and what it starts.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/brand.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/solo_window.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  group('the argument', () {
    test('--conversation <server>:<session>, with a space or an equals sign', () {
      expect(
        parseSoloTarget(['--conversation', 'srv_1:sess_9']),
        const SoloTarget('srv_1', 'sess_9'),
      );
      expect(
        parseSoloTarget(['--x', '--conversation=srv_1:sess_9']),
        const SoloTarget('srv_1', 'sess_9'),
      );
      // A server id with a colon of its own (an address): the session is after the last one.
      expect(
        parseSoloTarget(['--conversation', 'https://a.b:7:sess_9']),
        const SoloTarget('https://a.b:7', 'sess_9'),
      );
      expect(const SoloTarget('s', 'c').argument, 's:c');
    });

    test('absent or malformed: the app starts as usual', () {
      expect(parseSoloTarget(const []), isNull);
      expect(parseSoloTarget(['--conversation']), isNull);
      expect(parseSoloTarget(['--conversation', 'nocolon']), isNull);
      expect(parseSoloTarget(['--conversation', ':sess']), isNull);
      expect(parseSoloTarget(['--conversation', 'srv:']), isNull);
      expect(parseSoloTarget(['--conversation', 'srv:a b']), isNull);
      expect(parseSoloTarget(['--unifiedpush-bg']), isNull);
    });

    test('computers have it, phones do not', () {
      for (final p in [DevicePlatform.windows, DevicePlatform.macos, DevicePlatform.linux]) {
        expect(canOpenConversationWindow(p), isTrue);
      }
      for (final p in [DevicePlatform.android, DevicePlatform.ios, DevicePlatform.other]) {
        expect(canOpenConversationWindow(p), isFalse);
      }
    });
  });

  group('the second window writes nothing of the main copy', () {
    test('tokens and preferences are read, never written or deleted', () async {
      final tokens = MemoryTokenStore()..values['rgcompanion.token.s'] = 'tok';
      final ro = ReadOnlyTokenStore(tokens);
      expect(await ro.read('s'), 'tok');
      await ro.write('s', 'other');
      await ro.delete('s');
      expect(tokens.values, {'rgcompanion.token.s': 'tok'});
      final prefs = MemoryAppPrefs()..values['current'] = 'a';
      final rp = ReadOnlyPrefs(prefs);
      expect(await rp.get('current'), 'a');
      await rp.set('current', 'b');
      await rp.set('new', '1');
      expect(prefs.values, {'current': 'a'});
    });
  });

  group('the menu entry', () {
    late FakeRedGiant server;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
    });
    tearDown(() => server.close());

    test('the window is named after its conversation, else its agent (p3.20.5)', () {
      final l = lookupAppLocalizations(const Locale('it'));
      SessionRow row(Map<String, dynamic> j) => SessionRow.fromJson({
        'id': 's9',
        'agentId': 'a0',
        'createdAt': '2026-12-24T00:00:00Z',
        ...j,
      });
      const ada = Agent(id: 'a0', kind: AgentKind.agent, name: 'Ada', active: true);
      expect(soloWindowTitle(l, row({'title': 'Newsletter Ortelia'}), ada), 'Newsletter Ortelia');
      expect(soloWindowTitle(l, row({'title': ''}), ada), 'Ada');
      expect(soloWindowTitle(l, null, null), kAppName);
    });

    testWidgets('the second window gives its conversation\'s title to the taskbar (p3.20.5)', (
      tester,
    ) async {
      final titles = <String>[];
      final was = soloWindowTitleSetter;
      soloWindowTitleSetter = (t) async => titles.add(t);
      addTearDown(() => soloWindowTitleSetter = was);
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.linux,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      await tester.pumpWidget(
        SoloConversationApp(controller: app, target: SoloTarget(app.server!.id, 's1')),
      );
      await _settle(tester);
      expect(titles.last, 'Ieri');
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('«Apri in una nuova finestra» starts the second window for that conversation', (
      tester,
    ) async {
      final started = <SoloTarget>[];
      final was = conversationWindowSpawner;
      conversationWindowSpawner = (t) async {
        started.add(t);
        return true;
      };
      addTearDown(() => conversationWindowSpawner = was);
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.linux,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      tester.view.physicalSize = const Size(1440, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyK);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await _settle(tester, 4);
      await tester.tap(find.byKey(const Key('palette-session-s1')), buttons: kSecondaryButton);
      await _settle(tester, 4);
      expect(find.text('Apri in una nuova finestra'), findsOneWidget);
      await tester.tap(find.byKey(const Key('conv-menu-new-window')));
      await _settle(tester);
      expect(started, [SoloTarget(app.server!.id, 's1')]);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('a conversation followed before the link is up is followed once it opens: the '
        'window of its own is not empty (p3.20.4)', (tester) async {
      final app = AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.linux,
      );
      // The window of its own builds its conversation before the link exists.
      app.follow('s1');
      await tester.runAsync(() async {
        await app.connect(server.base.toString(), 'secret');
        for (var i = 0; i < 100 && !server.follows.values.any((f) => f.contains('s1')); i++) {
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
      });
      expect(server.follows.values.any((f) => f.contains('s1')), isTrue);
      await tester.runAsync(app.disconnect);
    });

    testWidgets('an open conversation has its «new window» button: a real window, the panel closes '
        '(p3.20.4)', (tester) async {
      final started = <SoloTarget>[];
      final was = conversationWindowSpawner;
      conversationWindowSpawner = (t) async {
        started.add(t);
        return true;
      };
      addTearDown(() => conversationWindowSpawner = was);
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.linux,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      tester.view.physicalSize = const Size(1440, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyK);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await _settle(tester, 4);
      await tester.tap(find.byKey(const Key('palette-session-s1')));
      await _settle(tester);
      expect(find.byKey(const Key('desk-panel')), findsOneWidget);
      await tester.tap(find.byKey(const Key('panel-new-window')));
      await _settle(tester);
      expect(started, [SoloTarget(app.server!.id, 's1')]);
      expect(find.byKey(const Key('desk-panel')), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    });
  });
}
