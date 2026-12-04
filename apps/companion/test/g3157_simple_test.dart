// 3.15.7: the simple interface's box and Satellite's list, as the page's (test/simple-chats.test.tsx):
// the hint lines up with the buttons (one line as tall as they are, the text in the middle; more
// lines grow and the buttons stay at the bottom), a microphone dictates into the box (never sends),
// «Archiviate» opens the older chats with a search (title and content), and the side the person
// chose (God or Satellite) is remembered on the device.
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart' show SessionRow;
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/simple/simple_model.dart';
import 'package:rgcompanion/simple/simple_shell.dart';
import 'package:rgcompanion/voice/audio.dart';

import 'fake_server.dart';
import 'fake_topics.dart';

class _Mic implements VoiceRecorder {
  @override
  Future<bool> allowed() async => true;

  @override
  Future<void> start() async {}

  @override
  Future<Recording?> stop() async =>
      Recording(Uint8List(32000), 'audio/wav', const Duration(seconds: 1));

  @override
  Future<void> cancel() async {}
}

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  test('the chats left for «Archiviate», purely: archived ones too, none of the latest five', () {
    SessionRow row(String id, int day, {String agent = 'chat', bool archived = false}) =>
        SessionRow(
          id: id,
          agentId: agent,
          createdAt: DateTime.utc(2026, 11, day).toIso8601String(),
          title: 'Chat $id',
          archived: archived,
        );
    final rows = [
      for (var n = 1; n <= 6; n++) row('c$n', 10 + n),
      row('old', 1, archived: true),
      row('mine', 2, agent: 'other'),
    ];
    expect(archivedChats(rows, 'chat').map((r) => r.id), ['c1', 'old']);
    expect(archivedChats(rows, null), isEmpty);
    expect(archivedChats(rows, 'chat', query: 'OLD').map((r) => r.id), ['old']);
    expect(archivedChats(rows, 'chat', query: 'zzz', byContent: {'c6'}).map((r) => r.id), ['c6']);
  });

  test('the side the person chose is kept on the device and reopened', () async {
    final prefs = MemoryAppPrefs();
    final first = AppController(tokens: MemoryTokenStore(), prefs: prefs);
    await first.restore();
    expect(first.simple.front, StageFront.god);
    first.simple.bringFront(StageFront.chat);
    await Future<void>.delayed(Duration.zero);
    expect(await prefs.get(kSideKey), 'chat');
    final again = AppController(tokens: MemoryTokenStore(), prefs: prefs);
    await again.restore();
    expect(again.simple.front, StageFront.chat);
    again.simple.bringFront(StageFront.god);
    final third = AppController(tokens: MemoryTokenStore(), prefs: prefs);
    await Future<void>.delayed(Duration.zero);
    await third.restore();
    expect(third.simple.front, StageFront.god);
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeTopics topics;
    late AppController app;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      server.permissions.clear();
      topics = FakeTopics();
      server.topics = topics;
      // Eight conversations with the Chat, c8 the newest: the latest five are c8..c4.
      for (var n = 1; n <= 8; n++) {
        server.sessions.add({
          'id': 'c$n',
          'agentId': 'chat',
          'projectId': null,
          'createdAt': DateTime.utc(2026, 11, 10 + n).toIso8601String(),
          'lastAt': DateTime.utc(2026, 11, 10 + n).toIso8601String(),
          'title': 'Chiacchierata $n',
          'archived': false,
          'running': false,
        });
      }
    });
    tearDown(() => server.close());

    Future<void> open(WidgetTester tester, {AppPrefs? prefs}) async {
      app = AppController(
        tokens: MemoryTokenStore(),
        prefs: prefs ?? MemoryAppPrefs(),
        platform: DevicePlatform.android,
        recorder: _Mic(),
      )..locale = const Locale('it');
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      app.setUi('simple');
      await _settle(tester, 3);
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

    Future<void> tap(WidgetTester tester, Finder f) async {
      await tester.ensureVisible(f.first);
      await tester.pump();
      await tester.tap(f.first);
      await _settle(tester);
    }

    Future<void> toSatellite(WidgetTester tester) async {
      await tap(tester, find.byKey(const Key('simple-front-chat')));
      await tester.pump(const Duration(seconds: 1));
    }

    testWidgets('the hint lines up with the buttons; more lines grow and the buttons stay down', (
      tester,
    ) async {
      await open(tester);
      await toSatellite(tester);
      final field = find.byKey(const Key('simple-ask'));
      expect(tester.widget<TextField>(field).minLines, 1);
      final one = tester.getRect(field);
      expect(one.height, closeTo(46, 0.6));
      for (final k in ['simple-attach', 'simple-talk', 'simple-ask-send']) {
        final r = tester.getRect(find.byKey(Key(k)));
        expect(r.height, closeTo(46, 0.6), reason: k);
        expect(r.center.dy, closeTo(one.center.dy, 0.6), reason: k);
      }
      // Three lines: the box grows, the buttons keep to its bottom.
      await tester.enterText(field, 'uno\ndue\ntre');
      await tester.pump();
      final many = tester.getRect(field);
      expect(many.height, greaterThan(one.height + 20));
      for (final k in ['simple-attach', 'simple-talk', 'simple-ask-send']) {
        expect(tester.getRect(find.byKey(Key(k))).bottom, closeTo(many.bottom, 0.6), reason: k);
      }
      await done(tester);
    });

    testWidgets('the microphone dictates into the box and sends nothing', (tester) async {
      await open(tester);
      await toSatellite(tester);
      final before = server.sessions.length;
      final mic = find.byKey(const Key('simple-talk'));
      // A short tap says how.
      await tester.tap(mic);
      await _settle(tester, 2);
      expect(find.text('Tieni premuto per parlare'), findsWidgets);
      // Held down: recording, and the line says so; let go: the words are in the box.
      final g = await tester.startGesture(tester.getCenter(mic));
      await tester.pump(const Duration(milliseconds: 700));
      await _settle(tester, 4);
      expect(app.voice.recording, isTrue);
      expect(find.byKey(const Key('simple-voice-line')), findsOneWidget);
      expect(find.text('Ti ascolto… lascia per finire'), findsOneWidget);
      await g.up();
      await _settle(tester);
      expect(server.transcribed.single.lang, 'it');
      expect(
        tester.widget<TextField>(find.byKey(const Key('simple-ask'))).controller!.text,
        'che ore sono a Roma',
      );
      expect(server.sessions.length, before);
      // On God's side too.
      await tap(tester, find.byKey(const Key('simple-front-god')));
      await tester.pump(const Duration(seconds: 1));
      expect(find.byKey(const Key('simple-talk')), findsOneWidget);
      await done(tester);
    });

    testWidgets('«Archiviate» opens the older chats; its search finds by title and by content', (
      tester,
    ) async {
      server.routes['GET /api/conversations/search'] = (r) {
        final q = r.uri.queryParameters['q'] ?? '';
        return server.answer(r, 200, [
          if (q == 'formaggio') {'sessionId': 'c2', 'title': 'x', 'agentId': 'chat', 'at': ''},
        ]);
      };
      await open(tester);
      await toSatellite(tester);
      expect(find.byKey(const Key('chat-c8')), findsOneWidget);
      expect(find.byKey(const Key('chat-c3')), findsNothing);
      await tap(tester, find.byKey(const Key('chats-archived')));
      expect(find.byKey(const Key('simple-chat-archive')), findsOneWidget);
      // Newest first: c3, c2, c1.
      final ys = [
        for (final n in [3, 2, 1]) tester.getTopLeft(find.byKey(Key('archived-chat-c$n'))).dy,
      ];
      expect(ys, [...ys]..sort());
      expect(find.byKey(const Key('archived-chat-c4')), findsNothing);
      // By title (all the Chat's conversations are searched).
      await tester.enterText(find.byKey(const Key('chats-search')), 'Chiacchierata 7');
      await tester.pump(const Duration(milliseconds: 400));
      await _settle(tester);
      expect(find.byKey(const Key('archived-chat-c7')), findsOneWidget);
      expect(find.byKey(const Key('archived-chat-c2')), findsNothing);
      // By content: the server's search says which.
      await tester.enterText(find.byKey(const Key('chats-search')), 'formaggio');
      await tester.pump(const Duration(milliseconds: 400));
      await _settle(tester);
      expect(find.byKey(const Key('archived-chat-c2')), findsOneWidget);
      expect(find.byKey(const Key('archived-chat-c7')), findsNothing);
      await tester.enterText(find.byKey(const Key('chats-search')), 'zzz');
      await tester.pump(const Duration(milliseconds: 400));
      await _settle(tester);
      expect(find.text('Niente con queste parole.'), findsOneWidget);
      // Opening one opens it as the recent ones do.
      await tester.enterText(find.byKey(const Key('chats-search')), 'Chiacchierata 1');
      await tester.pump(const Duration(milliseconds: 400));
      await _settle(tester);
      await tap(tester, find.byKey(const Key('archived-chat-c1')));
      expect(find.byType(TopicScreen), findsOneWidget);
      await done(tester);
    });

    testWidgets('the app reopens on Satellite when it was the last choice', (tester) async {
      final prefs = MemoryAppPrefs();
      await open(tester, prefs: prefs);
      expect(app.simple.front, StageFront.god);
      await toSatellite(tester);
      await done(tester);
      // A new controller on the same preferences: starting reads the side (restore calls loadFront).
      await open(tester, prefs: prefs);
      await tester.runAsync(app.simple.loadFront);
      await _settle(tester);
      expect(app.simple.front, StageFront.chat);
      expect(find.text('Scrivi a Satellite...'), findsOneWidget);
      await done(tester);
    });
  });
}
