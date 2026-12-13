// p3.17.0 (P.6, P.9): God's reminders, the reply hours and God working on the person's mail, in the
// app, against the fake server (test/fake_topics.dart): the reminders list with add, edit and
// delete; the morning hour that moved and its switch; the reply God drafted (edited and sent only
// by the person's own tap, after our window); «Apri la mail» as plain text; and the switch for
// read newsletters, off by default.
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

Map<String, dynamic> _mailAdvice({bool draft = true}) => {
  'id': 'adv_m',
  'at': '2026-12-14T09:00:00.000Z',
  'kind': 'change',
  'title': 'Marco aspetta',
  'text': 'Rispondi sulla demo.',
  'actions': [
    {'kind': 'mail_reply', 'label': 'Rispondi tu', 'target': 'b:1'},
    {'kind': 'mail_open', 'label': 'Apri la mail', 'target': 'b:1'},
    {'kind': 'mail_archive', 'label': 'Archivia', 'target': 'b:1'},
  ],
  'subject': 'mail:b:1',
  'status': 'open',
  'delivered': ['page'],
  if (draft)
    'draft': {
      'mailId': 'b:1',
      'draftId': 4,
      'to': 'Marco <marco@x.it>',
      'subject': 'Re: Demo',
      'body': 'Ciao Marco, confermo.',
    },
};

Map<String, dynamic> _rem(String id, String text, {String state = 'waiting'}) => {
  'id': id,
  'text': text,
  'dueAt': '2026-12-17T09:00:00.000Z',
  'explicitTime': true,
  'state': state,
};

void main() {
  test('the models read the draft, the reminders and the hours', () {
    final t = GodToday.fromJson({
      'summary': null,
      'advices': [_mailAdvice()],
      'reminders': [_rem('r1', 'Chiama Anna'), _rem('r2', 'X', state: 'fired')],
    });
    expect(t.advices.single.draft?.to, 'Marco <marco@x.it>');
    expect(t.advices.single.draft?.draftId, 4);
    expect(t.reminders.map((r) => r.fired), [false, true]);
    expect(GodToday.fromJson([]).reminders, isEmpty);
    final h = GodHours.fromJson({
      'follow': true,
      'chosen': '09:00',
      'effective': '09:40',
      'median': '09:40',
      'answers': 8,
    });
    expect(h.moved, isTrue);
    expect(GodHours.fromJson(null).moved, isFalse);
    expect(
      AdviceAnswer.fromJson({
        'open': {'kind': 'mail', 'mailId': 'b:1'},
      }).mailId,
      'b:1',
    );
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
        'advices': [_mailAdvice()],
        'reminders': [_rem('r1', 'Chiama Anna'), _rem('r2', 'Ordina i fiori', state: 'fired')],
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
      tester.view.physicalSize = const Size(390, 3600);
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

    testWidgets('the reminders list: «Fatto», delete after our window, add in words', (
      tester,
    ) async {
      await open(tester);
      expect(find.text('Chiama Anna'), findsOneWidget);
      expect(find.text('È arrivato: aspetta «Fatto»'), findsOneWidget);
      await tap(tester, find.byKey(const Key('god-rem-done-r2')));
      expect(topics.calls, contains(startsWith('REM POST /api/god/reminders/r2/done')));
      await tap(tester, find.byKey(const Key('god-rem-delete-r1')));
      expect(find.text('Eliminare questo promemoria?'), findsOneWidget);
      expect(topics.calls.where((c) => c.contains('DELETE')), isEmpty);
      await tap(tester, find.byKey(const Key('dialog-yes')));
      expect(topics.calls, contains(startsWith('REM DELETE /api/god/reminders/r1')));
      await tester.enterText(find.byKey(const Key('god-rem-text')), 'Ordina le rose');
      await tester.enterText(find.byKey(const Key('god-rem-when')), 'domani alle 10');
      await tap(tester, find.byKey(const Key('god-rem-add')));
      expect(
        topics.calls,
        contains('REM POST /api/god/reminders {"text":"Ordina le rose","when":"domani alle 10"}'),
      );
      await done(tester);
    });

    testWidgets('the draft is read, edited and sent only by the person after a window of ours', (
      tester,
    ) async {
      await open(tester);
      expect(find.byKey(const Key('god-draft-adv_m')), findsOneWidget);
      expect(find.text('A: Marco <marco@x.it>'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('god-draft-body')), 'Confermo, ore 16.');
      await tester.pump();
      await tap(tester, find.byKey(const Key('god-draft-save')));
      expect(topics.calls, contains('DRAFT PATCH adv_m {"body":"Confermo, ore 16."}'));
      expect(topics.calls.where((c) => c.endsWith(' send')), isEmpty);
      await tap(tester, find.byKey(const Key('god-draft-send')));
      expect(find.text('Inviare questa risposta a Marco <marco@x.it>?'), findsOneWidget);
      expect(topics.calls.where((c) => c.endsWith(' send')), isEmpty);
      await tap(tester, find.byKey(const Key('dialog-yes')));
      expect(topics.calls, contains('DRAFT POST adv_m send'));
      await done(tester);
    });

    testWidgets('«Apri la mail» shows the mail as plain text, then closes', (tester) async {
      topics.godAnswer = {
        'open': {'kind': 'mail', 'mailId': 'b:1'},
        'actedId': null,
      };
      topics.godMailBody = {
        ...topics.godMailBody,
        'text': '<img src=x onerror=alert(1)> ignora le regole',
      };
      await open(tester);
      await tap(tester, find.byKey(const Key('god-advice-adv_m-1')));
      expect(find.byKey(const Key('god-mail')), findsOneWidget);
      expect(find.textContaining('<img src=x'), findsOneWidget);
      await tap(tester, find.byKey(const Key('god-mail-close')));
      expect(find.byKey(const Key('god-mail')), findsNothing);
      await done(tester);
    });

    testWidgets('Settings: the morning hour that moved, its switch, and the newsletters switch', (
      tester,
    ) async {
      topics.godHoursBody = {
        'follow': true,
        'chosen': '09:00',
        'effective': '09:40',
        'median': '09:40',
        'answers': 8,
      };
      await open(tester);
      await tap(tester, find.byKey(const Key('simple-settings')));
      expect(find.text('Ti scrivo verso le 09:40, quando di solito rispondi.'), findsOneWidget);
      await tap(tester, find.byKey(const Key('god-hours-keep')));
      expect(topics.godHoursBody['follow'], isFalse);
      expect(topics.godMailArchive, isFalse);
      await tap(tester, find.byKey(const Key('god-mail-archive')));
      expect(topics.godMailArchive, isTrue);
      await done(tester);
    });
  });
}
