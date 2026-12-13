// p3.17.1 (P.9-P.11): God's goals, «Fallo tu» and «Sposta in…» in the app, against the fake server
// (test/fake_topics.dart): the goals list with a bar read from the work, add in words, edit, link and
// close after our window; «Fallo tu» and God working with a way to the topic; the folder picker
// of a mail and its pick.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/god/god_models.dart';

import 'fake_server.dart';
import 'fake_topics.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Map<String, dynamic> _goal({int? percent = 40, String state = 'moving', bool overdue = false}) => {
  'id': 'goal_1',
  'title': 'Finire il sito',
  'dueAt': '2026-12-31T22:59:00.000Z',
  'rhythm': {'kind': 'weekly', 'day': 5},
  'rhythmLabel': 'ogni venerdì',
  'nextCheckinAt': null,
  'missed': 0,
  'links': {
    'topics': [
      {'id': 't1', 'label': 'Il sito'},
    ],
    'projects': <Object?>[],
    'tasks': <Object?>[],
  },
  'progress': {
    'percent': percent,
    'closed': 2,
    'open': 3,
    'state': state,
    'quietDays': 1,
    'daysLeft': 18,
    'overdue': overdue,
  },
};

Map<String, dynamic> _advice(String id, List<Map<String, String>> actions) => {
  'id': id,
  'at': '2026-12-14T09:00:00.000Z',
  'kind': 'change',
  'title': 'Preventivo fermo',
  'text': 'Il preventivo Rossi aspetta.',
  'actions': actions,
  'subject': 'topic:t1',
  'status': 'open',
  'delivered': ['page'],
};

void main() {
  test('the models read goals, what God is doing, and old servers without them', () {
    final t = GodToday.fromJson({
      'summary': null,
      'advices': <Object?>[],
      'reminders': <Object?>[],
      'goals': [_goal(), _goal(percent: null, state: 'unlinked')],
      'doing': [
        {
          'adviceId': 'a',
          'title': 'X',
          'topicId': 't9',
          'state': 'running',
          'startedAt': '2026-12-14T09:00:00.000Z',
        },
      ],
    });
    expect(t.goals.first.progress.percent, 40);
    expect(t.goals.first.links.single.label, 'Il sito');
    expect(t.goals.first.ids('topics'), ['t1']);
    expect(t.goals.first.rhythmLabel, 'ogni venerdì');
    expect(t.goals.last.progress.percent, isNull);
    expect(t.doing.single.topicId, 't9');
    final old = GodToday.fromJson({'summary': null, 'advices': <Object?>[]});
    expect(old.goals, isEmpty);
    expect(old.doing, isEmpty);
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
      topics.godTodayBody = {
        'summary': null,
        'advices': [
          _advice('adv_1', [
            {'kind': 'open_topic', 'label': 'Parliamone', 'target': ''},
            {'kind': 'do_it', 'label': 'Fallo tu', 'target': ''},
          ]),
          _advice('adv_m', [
            {'kind': 'mail_move', 'label': 'Sposta in…', 'target': 'b:1'},
            {'kind': 'mail_archive', 'label': 'Archivia', 'target': 'b:1'},
          ]),
        ],
        'reminders': <Object?>[],
        'goals': [_goal()],
        'doing': <Object?>[],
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
      tester.view.physicalSize = const Size(390, 4200);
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

    testWidgets(
      'the goal shows its bar and line; add in words, edit, unlink, close after our window',
      (tester) async {
        await open(tester);
        expect(find.text('Finire il sito'), findsOneWidget);
        expect(find.byType(LinearProgressIndicator), findsOneWidget);
        expect(
          tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator)).value,
          closeTo(0.4, 0.001),
        );
        expect(
          find.textContaining('40% · si muove · entro il 31/12 · ogni venerdì'),
          findsOneWidget,
        );
        await tester.enterText(find.byKey(const Key('god-goal-title')), 'Imparare il piano');
        await tester.enterText(find.byKey(const Key('god-goal-due')), 'entro fine mese');
        await tester.enterText(find.byKey(const Key('god-goal-checkin')), 'ogni venerdì');
        await tap(tester, find.byKey(const Key('god-goal-add')));
        expect(
          topics.calls,
          contains(
            'GOAL POST /api/god/goals {"title":"Imparare il piano","due":"entro fine mese","checkin":"ogni venerdì"}',
          ),
        );
        await tap(tester, find.byTooltip('Scollega Il sito'));
        expect(
          topics.calls,
          contains(
            'GOAL PATCH /api/god/goals/goal_1 {"links":{"topics":[],"projects":[],"tasks":[]}}',
          ),
        );
        await tap(tester, find.byKey(const Key('god-goal-close-goal_1')));
        expect(find.text('Chiudere l\'obiettivo «Finire il sito»? Non tornerà.'), findsOneWidget);
        expect(topics.calls.where((c) => c.contains('/close')), isEmpty);
        await tap(tester, find.byKey(const Key('dialog-yes')));
        expect(topics.calls, contains('GOAL POST /api/god/goals/goal_1/close {"how":"done"}'));
        await done(tester);
      },
    );

    testWidgets('«Fallo tu» asks God; «Oggi» then shows God working, with a way to the topic', (
      tester,
    ) async {
      await open(tester);
      topics.godAnswer = {'open': null, 'actedId': null};
      topics.godTodayBody = {
        ...topics.godTodayBody,
        'advices': <Object?>[],
        'doing': [
          {
            'adviceId': 'adv_1',
            'title': 'Preventivo fermo',
            'topicId': 't_new',
            'state': 'running',
            'startedAt': '2026-12-14T09:00:00.000Z',
          },
        ],
      };
      await tap(tester, find.byKey(const Key('god-advice-adv_1-1')));
      expect(topics.calls, contains('ANSWER adv_1 1'));
      expect(find.text('God ci sta lavorando'), findsOneWidget);
      expect(find.byKey(const Key('god-doing-open-adv_1')), findsOneWidget);
      await done(tester);
    });

    testWidgets('«Sposta in…» opens our list of folders; the pick moves the mail there', (
      tester,
    ) async {
      await open(tester);
      topics.godAnswer = {'open': null, 'actedId': 'act_1'};
      await tap(tester, find.byKey(const Key('god-advice-adv_m-0')));
      expect(find.text('Sposta la mail in'), findsOneWidget);
      expect(topics.calls.where((c) => c.startsWith('ANSWER adv_m')), isEmpty);
      await tap(tester, find.byKey(const Key('god-folder-Clienti')));
      expect(topics.calls, contains('ANSWER adv_m 0 Clienti'));
      // The undo is offered, as for the Archive.
      expect(find.byKey(const Key('god-undo')), findsOneWidget);
      await done(tester);
    });

    testWidgets('closing the list without a pick moves nothing', (tester) async {
      await open(tester);
      await tap(tester, find.byKey(const Key('god-advice-adv_m-0')));
      await tap(tester, find.byKey(const Key('god-folder-cancel')));
      expect(topics.calls.where((c) => c.startsWith('ANSWER adv_m')), isEmpty);
      await done(tester);
    });
  });
}
