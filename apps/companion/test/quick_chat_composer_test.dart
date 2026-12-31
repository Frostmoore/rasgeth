// 3.20.10: the field over the bar is the conversation's composer (attach, «…», the microphone,
// send), on every tab; what it sends starts a conversation with Chat that carries its attachments.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/screens/conversation_screen.dart';
import 'package:rgcompanion/screens/talk_button.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  late FakeRedGiant server;
  late AppController app;
  setUp(() async {
    HttpOverrides.global = null;
    server = await FakeRedGiant.start();
  });
  tearDown(() => server.close());

  Future<void> open(WidgetTester tester) async {
    app = AppController(
      tokens: MemoryTokenStore(),
      prefs: MemoryAppPrefs(),
      platform: DevicePlatform.android,
    )..locale = const Locale('it');
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await _settle(tester);
  }

  Future<void> done(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  }

  testWidgets('every tab shows the full composer: attach, «…», microphone, send', (tester) async {
    await open(tester);
    for (final tab in AppTab.values) {
      app.tab = tab;
      app.notifyListeners();
      await _settle(tester, 2);
      for (final k in ['quick-attach', 'quick-more', 'quick-send', 'quick-text']) {
        expect(find.byKey(Key(k)), findsOneWidget, reason: '$k on ${tab.name}');
      }
      expect(find.byType(TalkButton), findsOneWidget, reason: 'microphone on ${tab.name}');
    }
    await done(tester);
  });

  testWidgets('«…» keeps mode and model, without the entries of an open conversation', (
    tester,
  ) async {
    await open(tester);
    await tester.tap(find.byKey(const Key('quick-more')));
    await _settle(tester);
    expect(find.byKey(const Key('more-sheet')), findsOneWidget);
    expect(find.byKey(const Key('more-model')), findsOneWidget);
    for (final k in ['more-aside', 'more-compact', 'more-room']) {
      expect(find.byKey(Key(k)), findsNothing, reason: k);
    }
    await done(tester);
  });

  testWidgets('send with an attachment: the new conversation carries it to the agent', (
    tester,
  ) async {
    await open(tester);
    final long = List.filled(60, 'riga di log').join('\n');
    await tester.enterText(find.byKey(const Key('quick-text')), 'guarda: ');
    await _settle(tester, 2);
    await tester.enterText(find.byKey(const Key('quick-text')), 'guarda: $long');
    await _settle(tester, 2);
    expect(find.byKey(const Key('quick-pasted-0')), findsOneWidget);
    await tester.tap(find.byKey(const Key('quick-send')));
    await _settle(tester, 40);
    final sends = server.received.where((m) => m['type'] == 'session.send').toList();
    expect(sends, hasLength(1));
    final text = '${sends.single['text']}';
    expect(text, startsWith('guarda:'));
    expect(text, contains('<attachment name="pasted-'));
    expect(text, contains('riga di log'));
    // The field is empty again, with no chips.
    expect(app.chatDraft, isNull);
    expect(app.chatDraftAttached, isEmpty);
    await done(tester);
  });

  testWidgets('an empty field with no files sends nothing', (tester) async {
    await open(tester);
    await tester.tap(find.byKey(const Key('quick-send')));
    await _settle(tester, 2);
    expect(app.tab, AppTab.team);
    expect(app.chatDraft, isNull);
    await done(tester);
  });
}
