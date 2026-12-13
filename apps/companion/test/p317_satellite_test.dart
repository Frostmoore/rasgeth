// 13 December (non-work messages come from Satellite, not God): a personal word carries
// `from: satellite`; its notice, balloon and «Oggi» card show Satellite's name and moon, answering it
// brings Satellite in front and the first message creates a Chat conversation (never a topic of
// God), and a tap on its notification opens «Oggi» on it or the conversation once answered.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/topics.dart' show GodNudge;
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/god/god_models.dart';
import 'package:rgcompanion/push/live_notices.dart';
import 'package:rgcompanion/push/notice.dart';

import 'fake_server.dart';
import 'fake_topics.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Map<String, dynamic> _personal({String? chatId, String status = 'open'}) => {
  'id': 'adv_p',
  'at': '2026-12-14T09:00:00.000Z',
  'kind': 'personal',
  'title': 'Marco',
  'text': 'La demo per Marco è domani: come ti senti?',
  'actions': [
    {'kind': 'open_topic', 'label': 'Raccontami', 'target': ''},
    {'kind': 'dismiss', 'label': 'Non adesso', 'target': ''},
  ],
  'subject': 'personal',
  'status': status,
  'delivered': ['page', 'push'],
  'from': 'satellite',
  'chatId': ?chatId,
};

Map<String, dynamic> _work() => {
  'id': 'adv_w',
  'at': '2026-12-14T09:00:00.000Z',
  'kind': 'change',
  'title': 'Richiesta',
  'text': 'Una richiesta ti aspetta.',
  'actions': [
    {'kind': 'dismiss', 'label': 'Non adesso', 'target': ''},
  ],
  'subject': 'request',
  'status': 'open',
  'delivered': ['page'],
};

void main() {
  test('the models read who a contact comes from, and the notice is Satellite\'s', () {
    final a = GodAdvice.fromJson(_personal(chatId: 'sess_chat1'))!;
    expect(a.fromSatellite, isTrue);
    expect(a.chatId, 'sess_chat1');
    expect(GodAdvice.fromJson(_work())!.fromSatellite, isFalse);
    expect(
      AdviceAnswer.fromJson({
        'open': {'kind': 'invite', 'text': 'x', 'from': 'satellite'},
      }).from,
      'satellite',
    );
    expect(
      AdviceAnswer.fromJson({
        'open': {'kind': 'chat', 'sessionId': 's1'},
      }).sessionId,
      's1',
    );
    final n = GodNudge.fromJson({
      'id': 'advice-adv_p',
      'text': 'Marco: come ti senti?',
      'adviceId': 'adv_p',
      'contact': 'personal',
      'from': 'satellite',
    })!;
    final notice = nudgeNoticeFor(n, 'Luna', 'Casa');
    expect(notice.title, 'Satellite');
    expect(notice.contact, 'personal');
    expect(notice.from, 'satellite');
    // Work stays God's.
    final w = nudgeNoticeFor(
      GodNudge.fromJson({'id': 'advice-adv_w', 'text': 'x', 'adviceId': 'adv_w'})!,
      'Luna',
      'Casa',
    );
    expect(w.title, 'Luna');
    expect(w.from, isNull);
    // The tap remembers it is Satellite's, through the payload.
    final tap = NoticeTap.fromPayload(
      (planFor(
        PushNotice.fromJson({
          'v': 1,
          'id': 'nudge:advice-adv_p',
          'kind': 'nudge',
          'server': 'Casa',
          'title': 'Satellite',
          'body': 'x',
          'contact': 'personal',
          'from': 'satellite',
        })!,
        's1',
      ) as ShowNotification).payload,
    )!;
    expect(tap.fromSatellite, isTrue);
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
        'advices': [_personal(), _work()],
        'reminders': <Object?>[],
      };
      topics.godAnswer = {
        'open': {
          'kind': 'invite',
          'text': 'La demo per Marco è domani: come ti senti?',
          'from': 'satellite',
        },
        'actedId': null,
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

    testWidgets('the card is Satellite\'s, the work card God\'s', (tester) async {
      await open(tester);
      expect(find.byKey(const Key('god-from-adv_p')), findsOneWidget);
      expect(find.text('Satellite'), findsWidgets);
      expect(find.byKey(const Key('god-from-adv_w')), findsNothing);
      await done(tester);
    });

    testWidgets(
      '«Raccontami» brings Satellite in front; the first message makes a Chat conversation',
      (tester) async {
        await open(tester);
        await tester.ensureVisible(find.byKey(const Key('god-advice-adv_p-0')));
        await tester.pump();
        await tester.tap(find.byKey(const Key('god-advice-adv_p-0')));
        await _settle(tester);
        expect(app.simple.inviteSatellite, isTrue);
        expect(app.simple.front.name, 'chat');
        // Satellite's own words are the invitation; nothing is made by opening.
        expect(find.text('La demo per Marco è domani: come ti senti?'), findsWidgets);
        expect(topics.calls.where((c) => c.startsWith('REPLY')), isEmpty);
        final sid = await tester.runAsync(
          () => app.simple.replySatellite('adv_p', 'Un po\' di ansia'),
        );
        expect(sid, 'sess_chat1');
        expect(topics.calls, contains('REPLY adv_p {"text":"Un po\' di ansia"}'));
        // Never a topic of God.
        expect(topics.godMessages, isEmpty);
        expect(app.simple.invite, isNull);
        expect(app.simple.inviteSatellite, isFalse);
        await done(tester);
      },
    );

    testWidgets('«Prova adesso»: two buttons in Settings, a short line says how it went', (
      tester,
    ) async {
      await open(tester);
      await tester.tap(find.byKey(const Key('simple-settings')));
      await _settle(tester);
      Future<void> press(String key) async {
        final f = find.byKey(Key(key));
        await tester.ensureVisible(f);
        await tester.pump();
        await tester.tap(f);
        await _settle(tester);
      }

      await press('god-try-personal');
      expect(topics.calls, contains('TRY personal'));
      expect(find.text('Inviato: ti ha scritto Satellite.'), findsOneWidget);
      topics.godTryBody = {'sent': false, 'reason': 'cap'};
      await press('god-try-work');
      expect(topics.calls, contains('TRY work'));
      expect(
        find.text('Niente inviato: hai raggiunto il limite di spesa di oggi.'),
        findsOneWidget,
      );
      await done(tester);
    });

    testWidgets('a tap on its notification opens «Oggi» on it, or the conversation once answered', (
      tester,
    ) async {
      await open(tester);
      const tap = NoticeTap(
        serverId: 'x',
        noticeId: 'nudge:advice-adv_p',
        kind: NoticeKind.nudge,
        fromSatellite: true,
      );
      topics.godAdviceBody = _personal();
      await tester.runAsync(() => app.openAdviceNudge('adv_p', satellite: true));
      expect(app.simple.focusAdvice, 'adv_p');
      expect(app.simple.openChatId, isNull);
      expect(tap.fromSatellite, isTrue);
      topics.godAdviceBody = _personal(chatId: 'sess_chat1', status: 'accepted');
      await tester.runAsync(() => app.openAdviceNudge('adv_p', satellite: true));
      expect(app.simple.openChatId, 'sess_chat1');
      await done(tester);
    });
  });
}
