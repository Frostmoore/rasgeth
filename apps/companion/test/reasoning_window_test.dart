// p3.20.6: the reasoning of a conversation in a window of its own on computers. The argument that
// starts the second process, the window following the live reasoning (and moving to the next
// turn's), the way back to live from a past answer, and the buttons that start it.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/reasoning_window.dart';
import 'package:rgcompanion/desktop/solo_window.dart';
import 'package:rgcompanion/screens/conversation_screen.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

RgEvent _answer(int seq, String thinking, String text) => RgEvent(
  seq: seq,
  ts: '2026-12-26T10:00:00Z',
  type: 'message.assistant',
  payload: {
    'stopReason': 'end_turn',
    'parts': [
      {'type': 'thinking', 'text': thinking},
      {'type': 'text', 'text': text},
    ],
  },
);

void main() {
  group('the argument', () {
    test('--reasoning <server>:<session>[:<seq>], with a space or an equals sign', () {
      expect(
        parseReasoningTarget(['--reasoning', 'srv_1:sess_9']),
        const ReasoningTarget('srv_1', 'sess_9'),
      );
      expect(
        parseReasoningTarget(['--x', '--reasoning=srv_1:sess_9:42']),
        const ReasoningTarget('srv_1', 'sess_9', 42),
      );
      expect(
        parseReasoningTarget(['--reasoning', 'https://a.b:7:sess_9']),
        const ReasoningTarget('https://a.b:7', 'sess_9'),
      );
      expect(
        parseReasoningTarget(['--reasoning', 'https://a.b:7:sess_9:3']),
        const ReasoningTarget('https://a.b:7', 'sess_9', 3),
      );
      expect(const ReasoningTarget('s', 'c').argument, 's:c');
      expect(const ReasoningTarget('s', 'c', 5).argument, 's:c:5');
    });

    test('absent or malformed: no reasoning window', () {
      expect(parseReasoningTarget(const []), isNull);
      expect(parseReasoningTarget(['--reasoning']), isNull);
      expect(parseReasoningTarget(['--reasoning', 'nocolon']), isNull);
      expect(parseReasoningTarget(['--reasoning', ':sess']), isNull);
      expect(parseReasoningTarget(['--reasoning', 'srv:']), isNull);
      expect(parseReasoningTarget(['--reasoning', 'srv:a b']), isNull);
      expect(parseReasoningTarget(['--conversation', 'srv:sess']), isNull);
    });

    test('--conversation is unaffected', () {
      expect(
        parseSoloTarget(['--conversation', 'srv_1:sess_9']),
        const SoloTarget('srv_1', 'sess_9'),
      );
      expect(parseSoloTarget(['--reasoning', 'srv_1:sess_9']), isNull);
      expect(parseSoloTarget(['--reasoning', 'srv_1:sess_9:4']), isNull);
    });
  });

  group('the window', () {
    late FakeRedGiant server;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
    });
    tearDown(() => server.close());

    Future<AppController> connected(WidgetTester tester) async {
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
      return app;
    }

    testWidgets('follows the live reasoning whole, then the next turn\'s, titled after the '
        'conversation', (tester) async {
      final titles = <String>[];
      final was = soloWindowTitleSetter;
      soloWindowTitleSetter = (t) async => titles.add(t);
      addTearDown(() => soloWindowTitleSetter = was);
      final app = await connected(tester);
      tester.view.physicalSize = const Size(600, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final view = app.live.view('s1');
      view.events.clear();
      await tester.pumpWidget(
        SoloShell(
          controller: app,
          home: ReasoningHome(target: ReasoningTarget(app.server!.id, 's1')),
        ),
      );
      await _settle(tester);
      expect(titles.last, 'Ragionamento · Ieri');
      expect(find.byKey(const Key('reasoning-empty')), findsOneWidget);

      // Longer than the 4000 characters the chat keeps: nothing is cut.
      final long = 'Penso. ' * 900;
      view.liveThinking = long;
      view.changed();
      await tester.pump();
      var shown = tester.widget<SelectableText>(find.byKey(const Key('reasoning-text')));
      expect(shown.data, long);

      // The answer is stored: the same reasoning stays.
      view.events.add(_answer(1000, long, 'Fatto.'));
      view.eventsChanged();
      view.liveThinking = '';
      view.changed();
      await tester.pump();
      shown = tester.widget<SelectableText>(find.byKey(const Key('reasoning-text')));
      expect(shown.data, long.trim());

      // A new turn reasons: its reasoning replaces the old one.
      view.liveThinking = 'Secondo giro';
      view.changed();
      await tester.pump();
      shown = tester.widget<SelectableText>(find.byKey(const Key('reasoning-text')));
      expect(shown.data, 'Secondo giro');
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('opened from a past answer it shows that one until «Segui in diretta»', (
      tester,
    ) async {
      final app = await connected(tester);
      final view = app.live.view('s1');
      view.events
        ..clear()
        ..add(_answer(1000, 'Vecchio', 'a'))
        ..add(_answer(1001, 'Recente', 'b'));
      view.eventsChanged();
      await tester.pumpWidget(
        SoloShell(
          controller: app,
          home: ReasoningHome(target: ReasoningTarget(app.server!.id, 's1', 1000)),
        ),
      );
      await _settle(tester);
      String shown() =>
          tester.widget<SelectableText>(find.byKey(const Key('reasoning-text'))).data!;
      expect(shown(), 'Vecchio');
      view.liveThinking = 'In corso';
      view.changed();
      await tester.pump();
      expect(shown(), 'Vecchio');
      await tester.tap(find.byKey(const Key('reasoning-follow-live')));
      await tester.pump();
      expect(shown(), 'In corso');
      expect(find.byKey(const Key('reasoning-follow-live')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('keeps the end in sight while following, unless the person scrolled up', (
      tester,
    ) async {
      final app = await connected(tester);
      tester.view.physicalSize = const Size(600, 400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final view = app.live.view('s1')..events.clear();
      view.liveThinking = List.generate(80, (i) => 'riga $i').join('\n');
      await tester.pumpWidget(
        SoloShell(
          controller: app,
          home: ReasoningHome(target: ReasoningTarget(app.server!.id, 's1')),
        ),
      );
      await _settle(tester);
      ScrollPosition pos() => tester
          .widget<SingleChildScrollView>(find.byKey(const Key('reasoning-scroll')))
          .controller!
          .position;
      expect(pos().pixels, pos().maxScrollExtent);
      view.liveThinking += '\nancora una riga\ne un\'altra';
      view.changed();
      await tester.pump();
      await tester.pump();
      expect(pos().pixels, pos().maxScrollExtent);
      // Scrolled up: new text does not drag the person back down.
      pos().jumpTo(0);
      await tester.pump();
      view.liveThinking += '\ndi più';
      view.changed();
      await tester.pump();
      await tester.pump();
      expect(pos().pixels, 0);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('the buttons on the reasoning start the window for that answer, live or past', (
      tester,
    ) async {
      final started = <ReasoningTarget>[];
      final was = reasoningWindowSpawner;
      reasoningWindowSpawner = (t) async {
        started.add(t);
        return true;
      };
      addTearDown(() => reasoningWindowSpawner = was);
      final app = await connected(tester);
      const actions = ChatActions(sessionId: 's1');
      await tester.pumpWidget(
        SoloShell(
          controller: app,
          home: Scaffold(
            body: Column(
              children: [
                AssistantView(
                  item: AssistantItem(text: 'Fatto', thinking: 'Perché sì', ts: 't', seq: 7),
                  actions: actions,
                ),
                AssistantView(
                  item: AssistantItem(text: '', thinking: 'Sto pensando', ts: '', live: true),
                  actions: actions,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.byKey(const Key('reasoning-window-7')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('reasoning-window-live')));
      await tester.pump();
      expect(started, [
        ReasoningTarget(app.server!.id, 's1', 7),
        ReasoningTarget(app.server!.id, 's1'),
      ]);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('a phone has no such button', (tester) async {
      final app = AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.android,
        liveEnabled: false,
      );
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      await tester.pumpWidget(
        SoloShell(
          controller: app,
          home: Scaffold(
            body: AssistantView(
              item: AssistantItem(text: 'Fatto', thinking: 'Perché', ts: 't', seq: 7),
              actions: const ChatActions(sessionId: 's1'),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byKey(const Key('reasoning-window-7')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
