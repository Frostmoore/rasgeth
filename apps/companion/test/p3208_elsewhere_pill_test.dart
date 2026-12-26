// p3.20.8: the agents of the team at work in other conversations are one pill just above the
// composer (a line each took half the phone's screen); tapped, it lists them with «apri».
// The page's `ElsewherePill` (packages/web/src/components/Chat.tsx).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/screens/conversation_screen.dart';
import 'package:rgcompanion/ui/chat/chat_parts.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

SessionRow _row(String id, String agentId, String title, {bool running = true}) => SessionRow(
  id: id,
  agentId: agentId,
  createdAt: '2026-12-26T10:00:00.000Z',
  title: title,
  running: running,
);

void main() {
  late FakeRedGiant server;
  late AppController app;
  setUp(() async {
    HttpOverrides.global = null;
    server = await FakeRedGiant.start();
    elsewhereOpen.value = false;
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
    tester
        .state<NavigatorState>(find.byType(Navigator).first)
        .push(
          MaterialPageRoute<void>(
            builder: (_) => ConversationScreen(sessionId: 's1', agent: app.agents.first),
          ),
        )
        .ignore();
    await _settle(tester);
  }

  Future<void> finish(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  }

  void setRows(WidgetTester tester, List<SessionRow> rows) {
    app.live.sessions = rows;
    app.live.notifyListeners();
  }

  testWidgets('three elsewhere: one collapsed pill, then a row each with «apri»', (tester) async {
    await open(tester);
    final a = app.agents.first.id;
    setRows(tester, [
      _row('s1', a, 'Qui', running: false),
      _row('s2', a, 'Bilancio'),
      _row('s3', a, 'Collaudo'),
      _row('s4', a, 'Rilascio'),
    ]);
    await tester.pump();
    expect(find.byKey(const Key('elsewhere-pill')), findsOneWidget);
    expect(find.text('3 agenti al lavoro altrove'), findsOneWidget);
    expect(find.text('apri'), findsNothing);
    expect(find.textContaining("sta lavorando in un'altra"), findsNothing);

    await tester.tap(find.byKey(const Key('elsewhere-pill')));
    await tester.pump();
    expect(find.text('apri'), findsNWidgets(3));
    expect(find.text('Collaudo'), findsOneWidget);

    await tester.tap(find.byKey(const Key('elsewhere-open-s3')));
    await _settle(tester);
    final screen = tester.widget<ConversationScreen>(find.byType(ConversationScreen).last);
    expect(screen.sessionId, 's3');
    await finish(tester);
  });

  testWidgets('two elsewhere count two; the open list follows live', (tester) async {
    await open(tester);
    final a = app.agents.first.id;
    setRows(tester, [
      _row('s1', a, 'Qui', running: false),
      _row('s2', a, 'Uno'),
      _row('s3', a, 'Due'),
    ]);
    await tester.pump();
    expect(find.text('2 agenti al lavoro altrove'), findsOneWidget);
    await tester.tap(find.byKey(const Key('elsewhere-pill')));
    await tester.pump();
    expect(find.text('apri'), findsNWidgets(2));
    // One finishes while the list is open: one agent left, the list stays open and updates.
    setRows(tester, [_row('s1', a, 'Qui', running: false), _row('s2', a, 'Uno')]);
    await tester.pump();
    expect(find.text('apri'), findsOneWidget);
    expect(find.textContaining('al lavoro altrove'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('nothing elsewhere: no pill', (tester) async {
    await open(tester);
    final a = app.agents.first.id;
    setRows(tester, [_row('s1', a, 'Qui', running: false), _row('s2', a, 'Fermo', running: false)]);
    await tester.pump();
    expect(find.byKey(const Key('elsewhere-pill')), findsNothing);
    await finish(tester);
  });
}
