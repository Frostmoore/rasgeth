// p3.16.0 (P.3, P.4): God who follows the day, in the app, against the fake server of the advice
// contract (test/fake_topics.dart): «Oggi» with the morning summary and the advices' buttons,
// the answer that opens a topic or only puts the invitation in the box (nothing is made until the
// person writes), the undo, the live `god.advice`, and Settings › God with the counter.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/god/god_models.dart';
import 'package:rgcompanion/simple/simple_shell.dart';

import 'fake_server.dart';
import 'fake_topics.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Map<String, dynamic> _advice({List<Map<String, String>>? actions}) => {
  'id': 'adv1',
  'at': '2026-12-14T09:00:00.000Z',
  'kind': 'morning',
  'title': 'Buongiorno',
  'text': 'Il preventivo aspetta te.',
  'actions':
      actions ??
      [
        {'kind': 'open_topic', 'label': 'Riprendi', 'target': 't_trip'},
        {'kind': 'snooze', 'label': 'Rimanda a domani', 'target': ''},
        {'kind': 'dismiss', 'label': 'Non adesso', 'target': ''},
      ],
  'subject': 'topic:t_trip',
  'status': 'open',
  'summary': {
    'done': ['Orc: Build'],
    'broken': ['Backup'],
    'today': ['15:00 Dentista'],
    'alone': ['Ho ricordato a Orc di riprendere.'],
  },
  'delivered': ['page'],
};

void main() {
  test('the models read what the server sends, and what it lacks is empty', () {
    final t = GodToday.fromJson({
      'summary': _advice(),
      'advices': [_advice()],
    });
    expect(t.advices.single.actions.map((a) => a.kind), ['open_topic', 'snooze', 'dismiss']);
    expect(t.summary?.summary?.broken, ['Backup']);
    expect(GodToday.fromJson([]).advices, isEmpty);
    final s = GodSettings.fromJson({
      'maxPerDay': 9,
      'follow': {'mail': false},
    });
    expect(s.maxPerDay, 5);
    expect(s.follow['mail'], isFalse);
    expect(s.follow['topics'], isTrue);
    expect(GodSettings.fromJson(null).toJson()['morningAt'], '09:00');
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
      topics.active.add(topicJson('t_trip', 'Vacanza in Sardegna', state: 'waiting'));
      topics.godTodayBody = {
        'summary': _advice(),
        'advices': [_advice()],
      };
    });

    Future<void> open(WidgetTester tester) async {
      app = AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.android,
      )..locale = const Locale('it');
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      app.setUi('simple');
      await _settle(tester, 3);
      tester.view.physicalSize = const Size(390, 2600);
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

    testWidgets('«Oggi» shows the summary and the advice with its buttons', (tester) async {
      await open(tester);
      expect(find.byKey(const Key('god-summary')), findsOneWidget);
      expect(find.text('· Orc: Build'), findsOneWidget);
      expect(find.text('· Backup'), findsOneWidget);
      expect(find.text('· 15:00 Dentista'), findsOneWidget);
      expect(find.text('· Ho ricordato a Orc di riprendere.'), findsOneWidget);
      expect(find.text('Il preventivo aspetta te.'), findsOneWidget);
      for (final b in ['Riprendi', 'Rimanda a domani', 'Non adesso']) {
        expect(find.text(b), findsOneWidget);
      }
      await done(tester);
    });

    testWidgets('a button sends its index and opens the topic', (tester) async {
      topics.godAnswer = {
        'open': {'kind': 'topic', 'topicId': 't_trip'},
        'actedId': null,
      };
      await open(tester);
      await tap(tester, find.byKey(const Key('god-advice-adv1-0')));
      expect(topics.calls, contains('ANSWER adv1 0'));
      expect(find.byType(TopicScreen), findsOneWidget);
      await done(tester);
    });

    testWidgets('an invitation opens nothing: the words wait in the box until one writes', (
      tester,
    ) async {
      topics.godTodayBody = {
        'summary': null,
        'advices': [
          _advice(
            actions: [
              {'kind': 'open_topic', 'label': 'Parliamone', 'target': ''},
              {'kind': 'dismiss', 'label': 'Non adesso', 'target': ''},
            ],
          ),
        ],
      };
      topics.godAnswer = {
        'open': {'kind': 'invite', 'text': 'Il preventivo aspetta te.'},
        'actedId': null,
      };
      final before = server.sessions.length;
      await open(tester);
      await tap(tester, find.byKey(const Key('god-advice-adv1-0')));
      expect(find.byType(TopicScreen), findsNothing);
      expect(app.simple.invite, 'Il preventivo aspetta te.');
      expect(server.sessions.length, before);
      expect(topics.calls.where((c) => c.startsWith('POST /api/god/messages')), isEmpty);
      await done(tester);
    });

    testWidgets('what God did at a tap can be undone', (tester) async {
      topics.godAnswer = {'open': null, 'actedId': 'act_1'};
      await open(tester);
      expect(find.byKey(const Key('god-undo')), findsNothing);
      await tap(tester, find.byKey(const Key('god-advice-adv1-2')));
      await tap(tester, find.byKey(const Key('god-undo')));
      expect(topics.calls, contains('UNDO act_1'));
      expect(find.byKey(const Key('god-undo')), findsNothing);
      await done(tester);
    });

    testWidgets('a god.advice on the live connection loads «Oggi» again', (tester) async {
      topics.godTodayBody = {'summary': null, 'advices': <Object?>[]};
      await open(tester);
      expect(find.byKey(const Key('god-today')), findsNothing);
      topics.godTodayBody = {
        'summary': null,
        'advices': [_advice()],
      };
      server.godAdvice(_advice());
      await _settle(tester);
      expect(find.byKey(const Key('god-advice-adv1')), findsOneWidget);
      await done(tester);
    });

    testWidgets('a nudge that announces an advice opens «Oggi», not a topic', (tester) async {
      await open(tester);
      server.nudge({
        'id': 'advice-adv1',
        'kind': 'waiting',
        'topicId': 't_trip',
        'text': 'Buongiorno: Il preventivo aspetta te.',
        'at': '2026-12-14T09:00:00.000Z',
        'adviceId': 'adv1',
      });
      await _settle(tester);
      await tap(tester, find.byKey(const Key('simple-nudge-open')));
      expect(find.byType(TopicScreen), findsNothing);
      expect(app.simple.invite, isNull);
      expect(find.byKey(const Key('god-today')), findsOneWidget);
      await done(tester);
    });

    testWidgets('the simple settings show the counter and save a change', (tester) async {
      await open(tester);
      await tap(tester, find.byKey(const Key('simple-settings')));
      expect(find.byKey(const Key('god-controls')), findsOneWidget);
      expect(find.text('Contatti oggi: 1 su 3'), findsOneWidget);
      expect(find.text('Accettati 2, non adesso 1, ignorati 3 (30 giorni)'), findsOneWidget);
      expect(find.text('Spesa: \$0.02 oggi, \$0.31 questo mese'), findsOneWidget);
      expect(find.text('Modello: deepseek/chat'), findsOneWidget);
      await tap(tester, find.byKey(const Key('god-follow-calendar')));
      final f = topics.godSettings['follow'] as Map;
      expect(f['calendar'], isFalse);
      expect(f['mail'], isTrue);
      await tap(tester, find.byKey(const Key('god-max-5')));
      expect(topics.godSettings['maxPerDay'], 5);
      await tap(tester, find.byKey(const Key('god-cap-1')));
      expect(topics.godSettings['dailyCapUsd'], 1.0);
      await tap(tester, find.byKey(const Key('god-on')));
      expect(topics.godSettings['on'], isFalse);
      expect(find.byKey(const Key('god-follow-mail')), findsNothing);
      await done(tester);
    });
  });
}
