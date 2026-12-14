// p3.17.0 (P.7, P.8): «What I know about you» in the app, as the page's SharedMemory.tsx: the facts
// in groups with their dates («every year» for a birthday), a date changed with the words,
// «forget everything about…» a subject with its preview, the history with the date, the way in from
// Settings › God (where the personal-messages switch is), the notification switch of personal
// words, and the invitation of a personal word carrying God's own words into the person's answer.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart' show DevicePlatform;
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/god/god_models.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/push/inbox.dart';
import 'package:rgcompanion/push/notice.dart';
import 'package:rgcompanion/settings/api/knowledge_api.dart';
import 'package:rgcompanion/settings/memory_screen.dart';

import 'fake_knowledge.dart';
import 'fake_server.dart';
import 'fake_topics.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 14]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

MemEntry _e(
  String id,
  String text, {
  String? group,
  String? on,
  bool yearly = false,
  String at = '',
}) => MemEntry(
  id: id,
  text: text,
  createdAt: at,
  updatedAt: at,
  by: 'auto',
  group: group,
  on: on,
  yearly: yearly,
);

void main() {
  setUpAll(() async {
    await initializeDateFormatting('it');
    await initializeDateFormatting('en');
  });

  group('the models and the rules (pure)', () {
    test('the groups: each fact in its own, dates by their day, empty ones left out', () {
      final groups = groupMemEntries([
        _e('a', 'Mia sorella Anna', group: 'people', at: '2026-12-01'),
        _e('b', 'Lavora al progetto Rossi', group: 'work'),
        _e('c', 'Compleanno di mia madre', group: 'dates', on: '2027-03-03', yearly: true),
        _e('d', 'Parto per Lisbona', group: 'dates', on: '2026-12-20'),
        _e('e', 'Ha un MacBook', group: 'other'),
      ]);
      expect(groups.map((g) => g.$1), ['people', 'work', 'dates', 'other']);
      expect(groups[2].$2.map((e) => e.text), ['Parto per Lisbona', 'Compleanno di mia madre']);
      expect(groupMemEntries(const []), isEmpty);
      // A server before dates sends no group: a dated fact is in dates, the rest in other.
      expect(
        groupMemEntries([_e('x', 'Qualcosa'), _e('y', 'Una data', on: '2026-12-20')])
            .map((g) => g.$1),
        ['dates', 'other'],
      );
    });

    test('a date in the person\'s language, a yearly one without its year', () {
      final it = lookupAppLocalizations(const Locale('it'));
      final en = lookupAppLocalizations(const Locale('en'));
      final now = DateTime(2026, 12, 14);
      expect(memDateWords(it, '2026-12-20', false, now: now), '20 dicembre');
      expect(memDateWords(it, '2027-03-03', false, now: now), '3 marzo 2027');
      expect(memDateWords(it, '1990-03-03', true, now: now), '3 marzo · ogni anno');
      expect(memDateWords(en, '1990-03-03', true, now: now), 'March 3 · every year');
    });

    test('an entry from an older server has no date, and a dated one reads it', () {
      final old = MemEntry.fromJson({
        'id': 'a',
        'text': 'Likes tea',
        'createdAt': 'x',
        'by': 'human',
      });
      expect(old.on, isNull);
      expect(old.yearly, isFalse);
      final dated = MemEntry.fromJson({
        'id': 'b',
        'text': 'Birthday',
        'createdAt': 'x',
        'by': 'auto',
        'on': '2027-03-03',
        'yearly': true,
        'group': 'dates',
      });
      expect([dated.on, dated.yearly, dated.group], ['2027-03-03', true, 'dates']);
    });

    test('the personal switches: God\'s, and the notification of a personal word', () {
      expect(GodSettings.fromJson(null).personal, isTrue);
      expect(GodSettings.fromJson({'personal': false}).personal, isFalse);
      expect(const GodSettings().copyWith(personal: false).toJson()['personal'], false);
      final all = NoticeSettings.fromJson({});
      expect(all.personal, isTrue);
      PushNotice nudge(Map<String, Object?> more) => PushNotice.fromJson({
        'v': 1,
        'id': 'nudge:advice-a',
        'kind': 'nudge',
        'server': 'Casa',
        'title': 'God',
        'body': 'Com\'è andata?',
        ...more,
      })!;
      final personal = nudge({'contact': 'personal'});
      expect(personal.contact, 'personal');
      expect(all.switchedOn(personal), isTrue);
      // Its own switch, not the advice's.
      expect(all.copyWith(personal: false).switchedOn(personal), isFalse);
      expect(all.copyWith(advice: false).switchedOn(personal), isTrue);
      // Ordinary advice still follows «advice» alone.
      expect(all.copyWith(personal: false).switchedOn(nudge({})), isTrue);
      expect(all.copyWith(advice: false).switchedOn(nudge({})), isFalse);
      expect(all.copyWith(personal: false).toJson()['personal'], false);
    });
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeKnowledge kb;
    late FakeTopics topics;
    late AppController app;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      kb = FakeKnowledge();
      topics = FakeTopics();
      server.knowledge = kb;
      server.topics = topics;
      kb.seed('Mia sorella Anna vive a Torino');
      kb.seed('Compleanno di mia madre', on: '2027-03-03', yearly: true);
      kb.seed('La demo per Marco è giovedì', on: '2026-12-17');
      kb.seed('Marco è il collega che segue Rossi');
    });
    tearDown(() => server.close());

    Future<void> start(WidgetTester tester, {bool simple = false}) async {
      app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.android,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      if (simple) app.setUi('simple');
      tester.view.physicalSize = const Size(420, 6000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
    }

    Future<void> push(WidgetTester tester, Widget screen) async {
      final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
      nav.push(MaterialPageRoute<void>(builder: (_) => screen)).ignore();
      await _settle(tester);
    }

    Future<void> tap(WidgetTester tester, String key) async {
      final f = find.byKey(Key(key));
      await tester.ensureVisible(f.first);
      await tester.pump();
      await tester.tap(f.first);
      await _settle(tester);
    }

    Future<void> done(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    }

    testWidgets('the facts come in groups, with their dates', (tester) async {
      await start(tester);
      await push(tester, const SharedMemoryScreen());
      for (final g in ['people', 'dates', 'other']) {
        expect(find.byKey(Key('mem-group-$g')), findsOneWidget, reason: g);
      }
      expect(find.text('DATE · 2'), findsOneWidget);
      expect(find.text('3 marzo · ogni anno'), findsOneWidget);
      expect(find.text('Compleanno di mia madre'), findsOneWidget);
      await done(tester);
    });

    testWidgets(
      'shows the big memory: used of 200,000, no full state, the tidy-up and similar facts',
      (tester) async {
        kb.tidiedAt = '2026-12-13T03:00:00.000Z';
        kb.similar = [
          ['Vive a Torino con il gatto', 'Vive a Torino insieme al suo gatto'],
        ];
        await start(tester);
        await push(tester, const SharedMemoryScreen());
        expect(find.textContaining('su 200.000'), findsOneWidget);
        expect(find.byKey(const Key('mem-stored')), findsOneWidget);
        expect(find.textContaining('fatti ricordati'), findsOneWidget);
        expect(
          tester.widget<Text>(find.byKey(const Key('mem-stored'))).data,
          startsWith('${kb.entries.length} fatti'),
        );
        expect(find.textContaining('Ultimo riordino'), findsOneWidget);
        expect(find.byKey(const Key('mem-similar')), findsOneWidget);
        expect(find.textContaining('Vive a Torino con il gatto / '), findsOneWidget);
        final bar = tester.widget<LinearProgressIndicator>(find.byKey(const Key('mem-used')));
        expect(bar.value, lessThan(.01));
        await done(tester);
      },
    );

    testWidgets('a date goes with the words only when it changed, and the history shows it', (
      tester,
    ) async {
      await start(tester);
      await push(tester, const SharedMemoryScreen());
      final demo = kb.entries.firstWhere((e) => e['text'] == 'La demo per Marco è giovedì');
      final id = demo['id'] as String;
      // Same words, the date untouched: the server is not asked to change it.
      await tap(tester, 'mem-edit-$id');
      await tester.enterText(
        find.byKey(const Key('mem-edit-field')),
        'La demo per Marco è venerdì',
      );
      await tester.pump();
      await tap(tester, 'mem-edit-save');
      expect(kb.entries.firstWhere((e) => e['id'] == id)['on'], '2026-12-17');
      // The date becomes a yearly one.
      await tap(tester, 'mem-edit-$id');
      await tap(tester, 'mem-edit-yearly');
      await tap(tester, 'mem-edit-save');
      final now = kb.entries.firstWhere((e) => e['id'] == id);
      expect([now['on'], now['yearly']], ['2026-12-17', true]);
      expect(find.textContaining('ogni anno'), findsWidgets);
      await done(tester);
    });

    testWidgets('forget everything about a subject: a preview, then for good', (tester) async {
      await start(tester);
      await push(tester, const SharedMemoryScreen());
      await tap(tester, 'mem-about');
      expect(find.byKey(const Key('mem-about-window')), findsOneWidget);
      // Too short to look for: the button waits.
      expect(
        tester.widget<FilledButton>(find.byKey(const Key('mem-about-look'))).onPressed,
        isNull,
      );
      await tester.enterText(find.byKey(const Key('mem-about-field')), 'Marco');
      await tester.pump();
      await tap(tester, 'mem-about-look');
      expect(find.text('2 fatti lo nominano:'), findsOneWidget);
      expect(kb.entries, hasLength(6));
      await tap(tester, 'mem-about-forget');
      expect(kb.entries.map((e) => e['text']), [
        'Si chiama Severino e scrive in italiano',
        'Il lunedì mattina non fissare appuntamenti',
        'Mia sorella Anna vive a Torino',
        'Compleanno di mia madre',
      ]);
      // The words are gone from the history too.
      expect(kb.changes.where((c) => '${c['text']}'.contains('Marco')), isEmpty);
      expect(find.byKey(const Key('mem-about-window')), findsNothing);
      await done(tester);
    });

    testWidgets('Settings › God has the personal switch and the way to what God knows', (
      tester,
    ) async {
      await start(tester, simple: true);
      await tap(tester, 'simple-settings');
      expect(find.byKey(const Key('god-personal')), findsOneWidget);
      await tap(tester, 'god-personal');
      expect(topics.godSettings['personal'], isFalse);
      await tap(tester, 'god-knows');
      expect(find.byKey(const Key('memory-settings')), findsOneWidget);
      expect(find.byKey(const Key('mem-group-people')), findsOneWidget);
      await done(tester);
    });

    testWidgets('a personal word\'s invitation goes with the first message, once', (tester) async {
      topics.godTodayBody = {
        'summary': null,
        'advices': [
          {
            'id': 'adv9',
            'at': '2026-12-14T09:00:00.000Z',
            'kind': 'personal',
            'title': 'Marco',
            'text': 'La demo per Marco è domani: come ti senti?',
            'actions': [
              {'kind': 'open_topic', 'label': 'Rispondi', 'target': ''},
              {'kind': 'dismiss', 'label': 'Non adesso', 'target': ''},
            ],
            'subject': 'personal',
            'status': 'open',
            'delivered': ['page'],
          },
        ],
      };
      topics.godAnswer = {
        'open': {'kind': 'invite', 'text': 'La demo per Marco è domani: come ti senti?'},
        'actedId': null,
      };
      await start(tester, simple: true);
      await tap(tester, 'god-advice-adv9-0');
      expect(app.simple.invite, 'La demo per Marco è domani: come ti senti?');
      expect(app.simple.inviteAdvice, 'adv9');
      expect(topics.godMessages, isEmpty);
      await tester.runAsync(() async {
        await app.simple.ask('Un po\' di ansia', adviceId: app.simple.inviteAdvice);
      });
      expect(topics.godMessages.single['adviceId'], 'adv9');
      // A message with no invitation behind it carries none.
      await tester.runAsync(() => app.simple.ask('Altro'));
      expect(topics.godMessages.last.containsKey('adviceId'), isFalse);
      await done(tester);
    });
  });
}
