// 3.12: the simple interface in the app, as the page's (components/Simple.tsx), against the fake
// server that answers as the topics' contract says (test/fake_topics.dart): «Oggi» with the
// greeting, the big box and the topics' cards with their state in words; a topic read as a
// document with «in: Titolo · Sposta» and its decisions in a box; «Sposta» to another topic; the
// archive with its search; a few settings and the switch to the full view, kept on this device.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/attachments.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/api/topics.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/push/notice.dart';
import 'package:rgcompanion/mascot/mascot_view.dart' show withoutSign;
import 'package:rgcompanion/screens/conversation_screen.dart' show ChatFileCard;
import 'package:rgcompanion/simple/simple_giant.dart';
import 'package:rgcompanion/simple/simple_model.dart';
import 'package:rgcompanion/simple/simple_shell.dart';
import 'package:rgcompanion/simple/simple_strip.dart';
import 'package:rgcompanion/ui/artifact_frame_view.dart' show WidgetCard;
import 'package:rgcompanion/ui/chat/chat_parts.dart' show CanvasLine;
import 'package:rgcompanion/ui/icons.dart';

import 'fake_server.dart';
import 'fake_topics.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Map<String, dynamic> _words(String what) => {
  'it': {'what': what, 'reasons': <String>[], 'critical': <String>[], 'dangers': <Object>[]},
  'en': {'what': what, 'reasons': <String>[], 'critical': <String>[], 'dangers': <Object>[]},
};

void main() {
  test('the rules, as the page\'s', () {
    expect(effectiveUi(null, null), 'simple');
    expect(effectiveUi(null, 'full'), 'full');
    expect(effectiveUi(null, 'simple'), 'simple');
    expect(effectiveUi('full', 'simple'), 'full');
    expect([4, 5, 12, 13, 17, 18, 23].map(greetingKey).toList(), [
      'smpEvening',
      'smpMorning',
      'smpMorning',
      'smpAfternoon',
      'smpAfternoon',
      'smpEvening',
      'smpEvening',
    ]);
  });

  test('a topic as a document, from the page\'s vectors', () {
    final v = jsonDecode(File('test/fixtures/items_vectors.json').readAsStringSync()) as Map;
    final c = (v['cases'] as List).cast<Map<String, dynamic>>().firstWhere(
      (c) => c['name'] == 'topics',
    );
    final items = buildItems([
      for (final e in (c['events'] as List).cast<Map<String, dynamic>>()) RgEvent.fromJson(e),
    ]);
    final routed = items.whereType<RoutedItem>().first;
    expect(routed.uncertain, isTrue);
    expect(routed.userSeq, 3);
    expect(items.whereType<UserItem>().last.movedFrom?.sessionId, 'sess_other');
    // The moved exchange leaves the document; «written here» and tools are never in it.
    expect(documentItems(items).map((i) => i.kind).toList(), [
      'routed',
      'user',
      'assistant',
      'moved',
    ]);
  });

  test('3.12.9: a board of variants stays in the document (boards are for the person)', () {
    RgEvent ev(int seq, String type, Map<String, dynamic> payload) => RgEvent.fromJson({
      'id': 'e$seq',
      'seq': seq,
      'ts': '',
      'sessionId': 's1',
      'type': type,
      'payload': payload,
    });
    final items = buildItems([
      ev(1, 'message.user', {'text': 'Fammi tre proposte per il logo'}),
      ev(2, 'variants.proposed', {
        'proposalId': 'pr1',
        'title': 'Tre loghi',
        'variants': [
          {'html': '<p>1</p>'},
          {'html': '<p>2</p>'},
          {'html': '<p>3</p>'},
        ],
      }),
    ]);
    final doc = documentItems(items);
    expect(doc.map((i) => i.kind).toList(), ['user', 'variants']);
    expect((doc[1] as VariantsItem).title, 'Tre loghi');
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
      topics.active.addAll([
        topicJson(
          't_trip',
          'Vacanza in Sardegna',
          summary: 'Ho trovato 3 voli per il 14 luglio',
          state: 'waiting',
          unread: 1,
          requests: 1,
        ),
        topicJson('t_gift', 'Regalo per la mamma', summary: 'Idee sotto i 50 €'),
        topicJson('t_site', 'Sito per lo zio', state: 'working'),
      ]);
      topics.archived.add(
        topicJson('t_bills', 'Bollette', summary: 'La luce di novembre', archived: true),
      );
    });
    tearDown(() => server.close());

    Future<void> open(WidgetTester tester, {Size size = const Size(390, 844)}) async {
      app = AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.android,
      )..locale = const Locale('it');
      (server.setup['config'] as Map<String, dynamic>)['personName'] = 'Riccardo';
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      app.setUi('simple');
      await _settle(tester, 3);
      tester.view.physicalSize = size;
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

    testWidgets('«Oggi»: the greeting, the big box, the topics with their state in words', (
      tester,
    ) async {
      await open(tester);
      expect(find.byType(SimpleShell), findsOneWidget);
      final hello = tester.widget<Text>(find.byKey(const Key('simple-greeting'))).data!;
      expect(hello, endsWith(', Riccardo'));
      expect(find.text('Chiedimi qualcosa…'), findsOneWidget);
      expect(find.text('IN CORSO'), findsOneWidget);
      expect(find.text('ti aspetto'), findsOneWidget);
      expect(find.text('al lavoro'), findsOneWidget);
      expect(find.text('pronto'), findsOneWidget);
      expect(find.text('Appena iniziato'), findsOneWidget);
      expect(find.text('Archivio (1)'), findsOneWidget);
      // Nothing technical in sight: no tools or figures (the strip at the bottom shows «I tuoi
      // agenti» by their faces, the person's choice of 3.12.1).
      expect(find.textContaining(RegExp('strument|token', caseSensitive: false)), findsNothing);
      await done(tester);
    });

    testWidgets('asks God from «Oggi» and opens the topic it went to', (tester) async {
      await open(tester);
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Mi serve un idraulico');
      await tap(tester, find.byKey(const Key('simple-ask-send')));
      expect(topics.bodies['POST /api/god/messages'], {'text': 'Mi serve un idraulico'});
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(find.text('Vacanza in Sardegna'), findsWidgets);
      await done(tester);
    });

    testWidgets('Enter is a new line, the button or Ctrl+Enter sends (2026-12-04)', (tester) async {
      await open(tester);
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Prima riga');
      final field = tester.widget<TextField>(find.byKey(const Key('simple-ask')));
      expect(field.textInputAction, TextInputAction.newline);
      expect(field.onSubmitted, isNull);
      await tester.testTextInput.receiveAction(TextInputAction.newline);
      await tester.pump();
      expect(topics.bodies['POST /api/god/messages'], isNull);
      await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await _settle(tester);
      expect(topics.bodies['POST /api/god/messages'], {'text': 'Prima riga'});
      await done(tester);
    });

    testWidgets('what was sent shows at once while God chooses, the box already empty (3.12.1)', (
      tester,
    ) async {
      await open(tester);
      topics.holdGod = Completer<void>();
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Mi serve un idraulico');
      await tester.tap(find.byKey(const Key('simple-ask-send')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.byKey(const Key('smp-routing')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('smp-routing')),
          matching: find.text('Mi serve un idraulico'),
        ),
        findsOneWidget,
      );
      expect(find.text("Lo metto nell'argomento giusto…"), findsOneWidget);
      final box = tester.widget<TextField>(find.byKey(const Key('simple-ask')));
      expect(box.controller?.text ?? '', '');
      topics.holdGod!.complete();
      topics.holdGod = null;
      await _settle(tester);
      expect(find.byKey(const Key('smp-routing')), findsNothing);
      expect(find.byType(TopicScreen), findsOneWidget);
      await done(tester);
    });

    testWidgets('a topic as a document: «in: Titolo · Sposta», the decision box, the move', (
      tester,
    ) async {
      server.store('t_trip', 'topic.routed', {
        'via': 'router',
        'reason': 'router',
        'uncertain': true,
      });
      server.store('t_trip', 'message.user', {'text': 'Mi trovi un volo per Cagliari?'});
      final userSeq = (server.logs['t_trip']!.last['seq'] as num).toInt();
      server.store('t_trip', 'tool.call', {'callId': 'c1', 'tool': 'web_search', 'input': {}});
      server.store('t_trip', 'message.assistant', {
        'parts': [
          {'type': 'text', 'text': 'Ne ho trovati tre. Il più comodo costa **89 €**.'},
        ],
        'stopReason': 'end_turn',
        'model': 'm',
        'costUsd': 0,
      });
      await open(tester);
      await tap(tester, find.byKey(const Key('topic-t_trip')));
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(topics.calls, contains('POST /api/god/topics/t_trip/read'));
      expect(find.byKey(const Key('routed-unsure')), findsOneWidget);
      expect(find.textContaining('web_search'), findsNothing);
      expect(find.text('Rispondi…'), findsOneWidget);

      // A request in plain words, in the box, answered with one button.
      server.request({
        'requestId': 'rq1',
        'agentId': 'a0',
        'agentName': 'God',
        'sessionId': 't_trip',
        'tool': 'browser_click',
        'input': {},
        'reasons': <String>[],
        'danger': <String>[],
        'askedTo': 'human',
        'createdAt': '2026-11-22T09:00:00.000Z',
        'words': _words('Preme «Prenota» sul sito della compagnia'),
        'topic': {'id': 't_trip', 'title': 'Vacanza in Sardegna'},
      });
      await _settle(tester);
      expect(find.text('Posso procedere?'), findsOneWidget);
      expect(find.text('Preme «Prenota» sul sito della compagnia'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 900));
      await tap(tester, find.byKey(const Key('decide-yes-rq1')));
      expect(
        server.received.where((m) => m['type'] == 'permission.resolve').single,
        containsPair('decision', 'allow'),
      );

      // «Sposta» to another topic: the move is asked, then that topic opens.
      await tap(tester, find.byKey(Key('routed-move-$userSeq')));
      expect(find.byKey(const Key('move-sheet')), findsOneWidget);
      await tap(tester, find.byKey(const Key('move-to-t_gift')));
      expect(topics.bodies['POST /api/sessions/t_trip/messages/$userSeq/move'], {'to': 't_gift'});
      expect(find.text('Regalo per la mamma'), findsWidgets);
      await done(tester);
    });

    testWidgets('3.12.2: a topic has «Vai in fondo» once scrolled up, as the full view', (
      tester,
    ) async {
      for (var i = 0; i < 40; i++) {
        server.store('t_trip', 'message.user', {'text': 'Messaggio $i\n\nriga\n\nriga'});
      }
      await open(tester);
      await tap(tester, find.byKey(const Key('topic-t_trip')));
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(find.byKey(const Key('to-bottom')), findsNothing);
      await tester.drag(find.byKey(const Key('topic-doc')), const Offset(0, 900));
      await _settle(tester, 2);
      expect(find.byKey(const Key('to-bottom')), findsOneWidget);
      await tester.tap(find.byKey(const Key('to-bottom')));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 60));
      }
      await _settle(tester, 2);
      expect(find.byKey(const Key('to-bottom')), findsNothing);
      await done(tester);
    });

    testWidgets('3.12.2: a conversation shows its widget and the «opened in the canvas» line', (
      tester,
    ) async {
      server.store('t_trip', 'message.assistant', {
        'parts': [
          {
            'type': 'text',
            'text': 'Ecco il simulatore.\n\n```widget Costo mensile\n<p>ciao</p>\n```\n',
          },
        ],
        'stopReason': 'end_turn',
        'model': 'm',
        'costUsd': 0,
      });
      server.store('t_trip', 'canvas.show', {
        'title': 'piano.md',
        'target': {'kind': 'file', 'scope': 'platform', 'path': 'piano.md'},
      });
      await open(tester);
      await tap(tester, find.byKey(const Key('topic-t_trip')));
      expect(find.byType(TopicScreen), findsOneWidget);
      await _settle(tester, 3);
      expect(find.textContaining('Costo mensile', skipOffstage: false), findsWidgets);
      expect(find.byType(WidgetCard, skipOffstage: false), findsOneWidget);
      expect(find.byType(CanvasLine, skipOffstage: false), findsOneWidget);
      await done(tester);
    });

    testWidgets(
      '3.12.9: a file the agent sent opens in the Canvas or downloads, as the full view',
      (tester) async {
        server.store('t_trip', 'file.sent', {
          'scope': 'platform',
          'path': 'preventivo.docx',
          'name': 'preventivo.docx',
          'mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'size': 20480,
        });
        await open(tester);
        await tap(tester, find.byKey(const Key('topic-t_trip')));
        await _settle(tester, 3);
        expect(find.byType(ChatFileCard, skipOffstage: false), findsOneWidget);
        expect(
          find.byKey(const Key('file-open-preventivo.docx'), skipOffstage: false),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('file-download-preventivo.docx'), skipOffstage: false),
          findsOneWidget,
        );
        await done(tester);
      },
    );

    testWidgets('3.12.2: the box has «Allega» with chips to remove, and «Ferma» while it works', (
      tester,
    ) async {
      pickFilesForSimple = () async => [
        PickedFile.bytes('nota.txt', Uint8List.fromList(utf8.encode('ciao dal file'))),
        PickedFile.bytes('bozza.txt', Uint8List.fromList(utf8.encode('x'))),
      ];
      addTearDown(() => pickFilesForSimple = () async => []);
      await open(tester);
      await tap(tester, find.byKey(const Key('topic-t_trip')));
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(find.byKey(const Key('simple-stop')), findsNothing);
      await tester.tap(find.byKey(const Key('simple-attach')).last);
      await _settle(tester, 3);
      expect(find.byKey(const Key('simple-attached-0')), findsOneWidget);
      expect(find.byKey(const Key('simple-attached-1')), findsOneWidget);
      // A chip goes away before sending.
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('simple-attached-1')),
          matching: find.byWidgetPredicate((w) => w is RgIcon && w.icon == RgIcons.x),
        ),
      );
      await _settle(tester, 2);
      expect(find.byKey(const Key('simple-attached-1')), findsNothing);
      // Files only are enough; the text file goes inside the message.
      await tester.tap(find.byKey(const Key('simple-reply-send')).last);
      await _settle(tester, 3);
      final body = topics.bodies['POST /api/god/messages'] as Map;
      expect(body['topicId'], 't_trip');
      expect(body['text'], contains('<attachment name="nota.txt">'));
      expect(body['text'], isNot(contains('bozza.txt')));
      expect(find.byKey(const Key('simple-attached-0')), findsNothing);
      // The turn is running: «Ferma» interrupts it.
      server.hold('t_trip');
      await _settle(tester, 3);
      expect(find.byKey(const Key('simple-stop')), findsOneWidget);
      await tester.tap(find.byKey(const Key('simple-stop')).last);
      await _settle(tester, 2);
      expect(
        server.received.where((m) => m['type'] == 'session.interrupt').single['sessionId'],
        't_trip',
      );
      await done(tester);
    });

    testWidgets('a plain question is its buttons, as the board («Vuoi che lo prenoti?»)', (
      tester,
    ) async {
      server.ask({
        'requestId': 'q1',
        'sessionId': 't_trip',
        'agentId': 'a0',
        'agentName': 'God',
        'projectId': null,
        'createdAt': '2026-11-22T09:00:00.000Z',
        'questions': [
          {
            'question': 'Vuoi che lo prenoti?',
            'options': [
              {'label': 'Sì, prenota'},
              {'label': 'Mostrami gli altri'},
            ],
            'multiSelect': false,
          },
        ],
        'topic': {'id': 't_trip', 'title': 'Vacanza in Sardegna'},
      });
      await open(tester);
      await tap(tester, find.byKey(const Key('topic-t_trip')));
      expect(find.text('Vuoi che lo prenoti?'), findsOneWidget);
      expect(find.byKey(const Key('ask-q1-other')), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 900));
      await tap(tester, find.byKey(const Key('ask-q1-0')));
      final answer = server.received.where((m) => m['type'] == 'question.answer').single;
      expect(answer['answers'], [
        ['Sì, prenota'],
      ]);
      await done(tester);
    });

    testWidgets('the archive: found with words, taken back with a tap', (tester) async {
      await open(tester);
      await tap(tester, find.byKey(const Key('simple-archive')));
      expect(find.text('Bollette'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('archive-search')), 'zzz');
      await tester.pump(const Duration(milliseconds: 300));
      await _settle(tester);
      expect(topics.calls, contains('GET /api/god/topics?archived=true&q=zzz'));
      expect(find.text('Niente con queste parole.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('archive-search')), 'luce');
      await tester.pump(const Duration(milliseconds: 300));
      await _settle(tester);
      await tap(tester, find.byKey(const Key('archived-t_bills')));
      expect(topics.calls, contains('POST /api/god/topics/t_bills/restore'));
      expect(find.byType(TopicScreen), findsOneWidget);
      await done(tester);
    });

    testWidgets('3.12.9: «Artefatti» from «Oggi»: the small apps, each opened in the Canvas', (
      tester,
    ) async {
      server.extraJson['GET /api/artifacts'] = [
        {
          'scope': 'platform',
          'place': 'platform',
          'projectId': null,
          'path': 'artefatti/calcolatore.html',
          'file': 'calcolatore.html',
          'name': 'Calcolatore del mutuo',
          'header': true,
          'version': 1,
          'libs': <String>[],
          'wants': <String>[],
          'granted': <String>[],
          'grants': <Object>[],
          'hasData': false,
          'from': null,
          'size': 100,
          'modifiedAt': '2026-11-22T09:05:00.000Z',
          'readOnly': false,
          'pendingRun': false,
        },
      ];
      await open(tester);
      await tap(tester, find.byKey(const Key('simple-artifacts')));
      expect(find.byKey(const Key('simple-artifacts-screen')), findsOneWidget);
      expect(find.text('Artefatti'), findsWidgets);
      expect(find.text('Calcolatore del mutuo'), findsOneWidget);
      await done(tester);
    });

    testWidgets('a few settings; «Vista completa» switches this device to the full view', (
      tester,
    ) async {
      await open(tester, size: const Size(1280, 860));
      expect(find.byType(SimpleShell), findsOneWidget);
      await tap(tester, find.byKey(const Key('simple-settings')));
      expect(find.text('Chiedimi prima di spendere'), findsOneWidget);
      // God's row (p3.16.0) made the list longer: the name is further down.
      await tester.scrollUntilVisible(
        find.text('Riccardo'),
        300,
        scrollable: find.byType(Scrollable).last,
      );
      expect(find.text('Riccardo'), findsOneWidget);
      // The last group, further down (3.12.1: the nudges' row made the list longer).
      await tester.scrollUntilVisible(
        find.byKey(const Key('simple-full-view')),
        300,
        scrollable: find.byType(Scrollable).last,
      );
      await tap(tester, find.byKey(const Key('simple-full-view')));
      expect(app.simpleUi, isFalse);
      expect(await app.prefs.get('ui'), 'full');
      expect(find.byType(SimpleShell), findsNothing);
      await done(tester);
    });

    testWidgets('3.12.1: God giant above the greeting; it listens while the person types', (
      tester,
    ) async {
      await open(tester);
      expect(find.byKey(const Key('simple-stage')), findsOneWidget);
      final giantY = tester.getTopLeft(find.byKey(const Key('simple-stage'))).dy;
      expect(giantY, lessThan(tester.getTopLeft(find.byKey(const Key('simple-greeting'))).dy));
      // A topic waits for the person: so does the giant.
      expect(find.byKey(const Key('simple-giant-wait')), findsOneWidget);
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Ciao');
      await tester.pump();
      expect(find.byKey(const Key('simple-giant-listen')), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 2600));
      expect(find.byKey(const Key('simple-giant-listen')), findsNothing);
      await done(tester);
    });

    testWidgets('3.12.1: Satellite behind God; its name brings it in front, the Chat\'s screen', (
      tester,
    ) async {
      server.sessionMadeElsewhere('chat', title: 'Ricetta della carbonara');
      await open(tester);
      expect(app.simple.front, StageFront.god);
      expect(find.bySemanticsLabel(RegExp('^Satellite: ')), findsOneWidget);
      expect(find.textContaining('Luna'), findsNothing);
      await tap(tester, find.byKey(const Key('simple-front-chat')));
      await tester.pump(const Duration(seconds: 1));
      expect(app.simple.front, StageFront.chat);
      expect(find.text('Due chiacchiere? Sono qui.'), findsOneWidget);
      expect(find.text('Scrivi a Satellite...'), findsOneWidget);
      expect(find.text('LE ULTIME CHIACCHIERE'), findsOneWidget);
      expect(find.text('Ricetta della carbonara'), findsOneWidget);
      expect(find.text('IN CORSO'), findsNothing);
      // Writing there talks to the Chat agent: a new conversation of its own, then it opens.
      final before = server.sessions.length;
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Che film vedo stasera?');
      await tap(tester, find.byKey(const Key('simple-ask-send')));
      expect(server.sessions.length, before + 1);
      expect(server.sessions.last['agentId'], 'chat');
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(topics.calls.where((c) => c.startsWith('POST /api/god/messages')), isEmpty);
      await done(tester);
    });

    testWidgets('3.12.1: the agents\' strip: a tap enlarges one, its balloon opens its chat', (
      tester,
    ) async {
      await open(tester, size: const Size(390, 2200));
      expect(find.text('I TUOI AGENTI'), findsOneWidget);
      // God and sub-agents are not in it.
      expect(find.byKey(const Key('strip-a0')), findsNothing);
      expect(find.byKey(const Key('strip-a1')), findsOneWidget);
      expect(find.byKey(const Key('strip-a8')), findsNothing);
      expect(find.byKey(const Key('strip-balloon')), findsNothing);
      await tap(tester, find.byKey(const Key('strip-a2')));
      expect(find.byKey(const Key('strip-balloon')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('strip-balloon')),
          matching: find.text('Apri la chat'),
        ),
        findsOneWidget,
      );
      final before = server.sessions.length;
      await tap(tester, find.byKey(const Key('strip-balloon')));
      expect(find.byType(TopicScreen), findsOneWidget);
      expect(server.sessions.length, before + 1);
      expect(server.sessions.last['agentId'], 'a2');
      await done(tester);
    });

    testWidgets('3.12.2: the strip floats; one balloon follows the pick; a tap outside deselects', (
      tester,
    ) async {
      await open(tester, size: const Size(390, 844));
      final strip = find.byKey(const Key('simple-strip'));
      expect(strip, findsOneWidget);
      // Floating: at the bottom of the window, still there after the content scrolled.
      expect(tester.getBottomLeft(strip).dy, closeTo(844, 1));
      await tester.drag(find.byType(SingleChildScrollView).first, const Offset(0, -600));
      await _settle(tester, 2);
      expect(tester.getBottomLeft(strip).dy, closeTo(844, 1));
      // The pick changes: the old one back to its size, the new one grown, one balloon.
      await tester.tap(find.byKey(const Key('strip-a2')));
      await _settle(tester, 2);
      await tester.tap(find.byKey(const Key('strip-a1')));
      await _settle(tester, 2);
      expect(find.byKey(const Key('strip-balloon')), findsOneWidget);
      // A tap on the strip itself keeps the pick; one outside picks nobody.
      await tester.tapAt(tester.getTopLeft(strip) + const Offset(200, 8));
      await _settle(tester, 2);
      expect(find.byKey(const Key('strip-balloon')), findsOneWidget);
      await tester.tapAt(const Offset(200, 40));
      await _settle(tester, 2);
      await tester.pump(const Duration(seconds: 1));
      expect(find.byKey(const Key('strip-balloon')), findsNothing);
      await done(tester);
    });

    Future<TestGesture> holdOn(WidgetTester tester, double x) async {
      final strip = find.byKey(const Key('simple-strip'));
      final y = tester.getTopLeft(strip).dy + 50;
      final g = await tester.startGesture(Offset(x, y));
      await tester.pump(const Duration(milliseconds: 16));
      return g;
    }

    testWidgets('the strip scrolls by itself when a finger is near an end and agents overflow', (
      tester,
    ) async {
      // Eight more agents: fifteen mascots (557 px) do not fit in 390.
      for (var i = 0; i < 8; i++) {
        server.created.add({...server.agents[1], 'id': 'more$i', 'name': 'More $i'});
      }
      await open(tester);
      final first = find.byKey(const Key('strip-a1'));
      final x0 = tester.getCenter(first).dx;
      var g = await holdOn(tester, 195);
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(tester.getCenter(first).dx, closeTo(x0, 0.5), reason: 'the middle does not scroll');
      await g.up();
      g = await holdOn(tester, 388);
      for (var i = 0; i < 40; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      final right = tester.getCenter(first).dx;
      expect(right, lessThan(x0 - 20), reason: 'near the right end it scrolls right');
      await g.up();
      await tester.pump(const Duration(milliseconds: 100));
      final stopped = tester.getCenter(first).dx;
      await tester.pump(const Duration(milliseconds: 100));
      expect(tester.getCenter(first).dx, stopped, reason: 'it stops when the finger lifts');
      g = await holdOn(tester, 2);
      for (var i = 0; i < 40; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(
        tester.getCenter(first).dx,
        greaterThan(right + 20),
        reason: 'near the left end, back',
      );
      await g.up();
      await done(tester);
    });

    testWidgets('the strip does not scroll when every agent fits', (tester) async {
      await open(tester, size: const Size(390, 844));
      final first = find.byKey(const Key('strip-a1'));
      final x0 = tester.getCenter(first).dx;
      final g = await holdOn(tester, 388);
      for (var i = 0; i < 20; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(tester.getCenter(first).dx, closeTo(x0, 0.5));
      await g.up();
      await done(tester);
    });

    testWidgets('3.12.3: the strip is one mascot plus its title tall; the balloon opens over', (
      tester,
    ) async {
      await open(tester, size: const Size(390, 844));
      final strip = find.byKey(const Key('simple-strip'));
      // 64 (phone mascot) + title zone 26 + bottom 10.
      expect(tester.getSize(strip).height, 100);
      final top = tester.getTopLeft(strip).dy;
      await tester.tap(find.byKey(const Key('strip-a2')));
      await _settle(tester, 2);
      final balloon = find.byKey(const Key('strip-balloon'));
      expect(balloon, findsOneWidget);
      // The balloon is above the strip's box, over the content, and takes its taps there.
      expect(tester.getBottomLeft(balloon).dy, lessThan(top));
      // The strip itself never grew; the content pads itself with the same height only.
      expect(tester.getSize(strip).height, 100);
      await done(tester);
    });

    testWidgets('3.12.3: the title fades out while a pick is active, and back', (tester) async {
      await open(tester, size: const Size(390, 844));
      double op() =>
          tester.widget<AnimatedOpacity>(find.byKey(const Key('strip-title-fade'))).opacity;
      expect(op(), 1);
      await tester.tap(find.byKey(const Key('strip-a2')));
      await _settle(tester, 2);
      expect(op(), 0);
      await tester.tapAt(const Offset(200, 40));
      await _settle(tester, 2);
      await tester.pump(const Duration(seconds: 1));
      expect(op(), 1);
      await done(tester);
    });

    testWidgets(
      '3.12.3: a pick change animates: the old shrinks, the new grows, the balloon slides',
      (tester) async {
        await open(tester, size: const Size(390, 844));
        double scaleOf(String id) => tester
            .widget<ScaleTransition>(
              find.descendant(
                of: find.byKey(Key('strip-$id')),
                matching: find.byType(ScaleTransition),
              ),
            )
            .scale
            .value;
        double balloonX() => tester.getCenter(find.byKey(const Key('strip-balloon'))).dx;
        await tester.tap(find.byKey(const Key('strip-a1')));
        await _settle(tester, 3);
        await tester.pump(const Duration(milliseconds: 400));
        expect(scaleOf('a1'), closeTo(1.75, 0.001));
        expect(scaleOf('a2'), closeTo(1.22, 0.001));
        final x0 = balloonX();
        await tester.tap(find.byKey(const Key('strip-a2')));
        final grow = <double>[], shrink = <double>[], xs = <double>[];
        for (var i = 0; i < 5; i++) {
          await tester.pump(const Duration(milliseconds: 50));
          grow.add(scaleOf('a2'));
          shrink.add(scaleOf('a1'));
          xs.add(balloonX());
        }
        for (var i = 0; i < 4; i++) {
          expect(grow[i], lessThan(grow[i + 1]));
          expect(shrink[i], greaterThan(shrink[i + 1]));
        }
        expect(grow[1], greaterThan(1.22));
        expect(grow[2], lessThan(1.75));
        expect(shrink[2], greaterThan(1.22));
        expect(shrink[2], lessThan(1.75));
        await tester.pump(const Duration(milliseconds: 400));
        expect(scaleOf('a2'), closeTo(1.75, 0.001));
        expect(scaleOf('a1'), closeTo(1.22, 0.001));
        // The balloon slid: in the middle it is between where it was and where it ends (its own
        // width follows the name, hence the few pixels of tolerance).
        final x1 = balloonX();
        expect(x1 - x0, closeTo(35.2, 0.5)); // the step between two mascots (64 * 0.55)
        expect(xs[1], greaterThan(x0 + 1));
        expect(xs[1], lessThan(x1 - 1));
        for (var i = 0; i < 4; i++) {
          expect(xs[i], lessThan(xs[i + 1]));
        }
        await done(tester);
      },
    );

    testWidgets('3.12.1: a card shows the agents of its topic; a card with nobody, none', (
      tester,
    ) async {
      topics.active.first['agents'] = [
        {'id': 'a5', 'role': 'from'},
        {'id': 'a2', 'role': 'task'},
      ];
      await open(tester, size: const Size(390, 2200));
      expect(find.byKey(const Key('card-agent-a5')), findsOneWidget);
      expect(find.byKey(const Key('card-agent-a2')), findsOneWidget);
      // The other cards have nobody.
      expect(find.byWidgetPredicate((w) => '${w.key}'.contains('card-agent-')), findsNWidgets(2));
      await done(tester);
    });

    testWidgets('3.12.1: a generic nudge opens only «Oggi»: nothing is made until one writes', (
      tester,
    ) async {
      await open(tester);
      server.nudge({
        'id': 'd1-greeting',
        'kind': 'greeting',
        'topicId': null,
        'text': 'Ciao! A cosa lavoriamo oggi?',
        'at': '2026-11-23T09:00:00.000Z',
      });
      await _settle(tester);
      expect(find.byKey(const Key('simple-nudge')), findsOneWidget);
      final before = server.sessions.length;
      await tap(tester, find.byKey(const Key('simple-nudge-open')));
      expect(find.byKey(const Key('simple-nudge')), findsNothing);
      // The invitation is the lead; no topic, no message.
      expect(find.text('Ciao! A cosa lavoriamo oggi?'), findsOneWidget);
      expect(find.byType(TopicScreen), findsNothing);
      expect(server.sessions.length, before);
      expect(topics.calls.where((c) => c.startsWith('POST /api/god/messages')), isEmpty);
      // Writing makes the topic, with the person's words only.
      await tester.enterText(find.byKey(const Key('simple-ask')), 'Il preventivo');
      await tap(tester, find.byKey(const Key('simple-ask-send')));
      expect(topics.calls.where((c) => c.startsWith('POST /api/god/messages')), hasLength(1));
      expect(app.simple.invite, isNull);
      await done(tester);
    });

    testWidgets(
      'P.1: a tap on a nudge notice from the inbox opens «Oggi» with its words and makes nothing',
      (tester) async {
        await open(tester);
        final before = server.sessions.length;
        // No live nudge here: the notification alone brings its sentence (the payload's text).
        final tap1 = NoticeTap.fromPayload(
          NoticeTap(
            serverId: app.server!.id,
            noticeId: 'nudge:d9-greeting',
            kind: NoticeKind.nudge,
            text: 'Buongiorno! Su cosa lavoriamo?',
          ).toPayload(),
        )!;
        await tester.runAsync(() => app.openTap(tap1));
        await _settle(tester);
        expect(app.simple.invite, 'Buongiorno! Su cosa lavoriamo?');
        expect(app.simple.openTopicId, isNull);
        expect(find.text('Buongiorno! Su cosa lavoriamo?'), findsOneWidget);
        expect(find.byType(TopicScreen), findsNothing);
        expect(server.sessions.length, before);
        expect(topics.calls.where((c) => c.startsWith('POST')), isEmpty);
        // A nudge about a topic opens that topic.
        final tap2 = NoticeTap(
          serverId: app.server!.id,
          noticeId: 'nudge:d9-waiting',
          kind: NoticeKind.nudge,
          sessionId: 't1',
        );
        await tester.runAsync(() => app.openTap(tap2));
        expect(app.simple.openTopicId, 't1');
        await done(tester);
      },
    );

    testWidgets('3.12.1: a nudge about a topic opens it; the settings switch it off', (
      tester,
    ) async {
      await open(tester, size: const Size(390, 2400));
      server.nudge({
        'id': 'd1-waiting',
        'kind': 'waiting',
        'topicId': 't_trip',
        'text': '«Vacanza in Sardegna» aspetta te.',
        'at': '2026-11-23T09:00:00.000Z',
      });
      await _settle(tester);
      await tap(tester, find.byKey(const Key('simple-nudge-open')));
      await _settle(tester);
      expect(find.byType(TopicScreen), findsOneWidget);
      Navigator.of(tester.element(find.byType(TopicScreen))).pop();
      await _settle(tester);
      await tap(tester, find.byKey(const Key('simple-settings')));
      expect(find.text('Un saluto da God ogni tanto'), findsOneWidget);
      await tap(tester, find.byKey(const Key('nudge-every-week')));
      expect(topics.nudgeSettings, {'on': true, 'every': 'week'});
      await tap(tester, find.byKey(const Key('nudge-switch')));
      expect(topics.nudgeSettings, {'on': false, 'every': 'week'});
      await done(tester);
    });

    testWidgets('3.12.1: a conversation shows the words and the cost, never tools or reasoning', (
      tester,
    ) async {
      final sid = server.sessionMadeElsewhere('chat', title: 'Voli');
      server
        ..store(sid, 'message.user', {'text': 'Un volo per Cagliari?'})
        ..store(sid, 'tool.call', {
          'callId': 'c1',
          'tool': 'web_search',
          'input': {'q': 'voli Cagliari'},
        })
        ..store(sid, 'tool.result', {'callId': 'c1', 'ok': true, 'output': 'risultato grezzo'})
        ..store(sid, 'message.assistant', {
          'parts': [
            {'type': 'thinking', 'text': 'Ragionamento segreto sui voli'},
            {'type': 'text', 'text': 'Il volo più comodo costa 89 euro.'},
          ],
          'metrics': {
            'inputTokens': 1200,
            'outputTokens': 80,
            'cacheReadTokens': 0,
            'cacheWriteTokens': 0,
            'contextUsed': 1280,
            'contextWindow': 200000,
            'ms': 900,
          },
          'costUsd': 0.25,
          'model': 'claude-opus-5-5',
          'provider': 'anthropic',
          'stopReason': 'end_turn',
        });
      await open(tester);
      unawaited(openChat(tester.element(find.byType(SimpleShell)), sid, 'Voli'));
      await _settle(tester, 12);
      expect(find.textContaining('Il volo più comodo costa 89 euro.'), findsOneWidget);
      expect(find.text(r'Speso qui: $0.25'), findsOneWidget);
      for (final hidden in [
        'web_search',
        'risultato grezzo',
        'Ragionamento segreto',
        'claude-opus',
      ]) {
        expect(find.textContaining(hidden), findsNothing, reason: hidden);
      }
      await done(tester);
    });

    testWidgets('3.12.1: a swipe turns the orbit either way', (tester) async {
      await open(tester);
      await tester.fling(find.byKey(const Key('simple-stage')), const Offset(-300, 0), 1200);
      await tester.pump(const Duration(seconds: 1));
      expect(app.simple.front, StageFront.chat);
      await tester.fling(find.byKey(const Key('simple-stage')), const Offset(300, 0), 1200);
      await tester.pump(const Duration(seconds: 1));
      expect(app.simple.front, StageFront.god);
      await done(tester);
    });

    testWidgets('3.12.1: a server before 3.12 (no topics routes) is said, the full view offered', (
      tester,
    ) async {
      server.topics = null;
      await open(tester);
      expect(find.byKey(const Key('simple-trouble-old')), findsOneWidget);
      expect(find.textContaining('aggiornare il server alla 3.12'), findsOneWidget);
      expect(find.text('Un momento…'), findsNothing);
      await tap(tester, find.byKey(const Key('simple-trouble-full')));
      expect(app.simpleUi, isFalse);
      expect(find.byType(SimpleShell), findsNothing);
      await done(tester);
    });

    testWidgets('3.12.1: any other error offers to try again, then the topics come', (
      tester,
    ) async {
      final kept = server.topics;
      server.topics = null;
      server.routes['GET /api/god/topics'] = (q) => server.answer(q, 502, {'error': 'Bad gateway'});
      await open(tester);
      expect(find.byKey(const Key('simple-trouble-failed')), findsOneWidget);
      server.routes.remove('GET /api/god/topics');
      server.topics = kept;
      await tap(tester, find.byKey(const Key('simple-trouble-retry')));
      expect(find.byKey(const Key('simple-trouble-failed')), findsNothing);
      expect(find.text('Vacanza in Sardegna'), findsOneWidget);
      await done(tester);
    });
  });

  test('3.12.1: the giant\'s mood follows the facts, the most urgent first', () {
    expect(giantMood(), GiantMood.rest);
    expect(giantMood(typing: true), GiantMood.listen);
    expect(giantMood(routing: true, typing: true), GiantMood.think);
    expect(giantMood(working: true), GiantMood.work);
    expect(giantMood(waiting: true, working: true), GiantMood.wait);
    expect(giantMood(happy: true, waiting: true), GiantMood.happy);
    expect(giantMood(error: true, routing: true, happy: true), GiantMood.worried);
    expect(giantState(GiantMood.worried), MascotState.error);
    expect(giantState(GiantMood.rest), MascotState.active);
    IdleGesture? last;
    var x = 0.13;
    double rand() => x = (x * 9301 + 0.49297) % 1;
    final seen = <IdleGesture>{};
    for (var i = 0; i < 200; i++) {
      final g = nextGesture(last, IdleGesture.values, rand);
      expect(g, isNot(last));
      seen.add(g);
      last = g;
    }
    expect(seen.length, IdleGesture.values.length);
    expect(gestureDelay(() => 0), const Duration(milliseconds: 3500));
    expect(gestureDelay(() => 1), const Duration(milliseconds: 8000));
    final working = TopicView.fromJson(topicJson('a', 'A', state: 'working'));
    final ready = TopicView.fromJson(topicJson('a', 'A'));
    expect(finishedWork([working], [ready]), isTrue);
    final withAgents = TopicView.fromJson({
      ...topicJson('b', 'B'),
      'agents': [
        {'id': 'ada', 'role': 'from'},
        {'id': 'pixel', 'role': 'task'},
      ],
    });
    expect(withAgents.agents, ['ada', 'pixel']);
    expect(withAgents.read().agents, ['ada', 'pixel']);
    expect(ready.agents, isEmpty);
    expect(finishedWork([ready], [ready]), isFalse);
  });

  Widget giantApp(Widget child, {bool reduce = false}) => MaterialApp(
    locale: const Locale('it'),
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: MediaQuery(
      data: MediaQueryData(disableAnimations: reduce),
      child: Scaffold(body: Center(child: child)),
    ),
  );

  testWidgets('3.12.1: still, the giant makes a gesture now and then, never the same twice', (
    tester,
  ) async {
    await tester.pumpWidget(
      giantApp(const GiantMascot(agent: null, mood: GiantMood.rest, rand: _fixed)),
    );
    final st = tester.state<GiantMascotState>(find.byType(GiantMascot));
    final seen = <IdleGesture>[];
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 7996));
      expect(st.gesture, isNotNull);
      seen.add(st.gesture!);
      await tester.pump(gestureLength(st.gesture!));
      expect(st.gesture, isNull);
    }
    for (var i = 1; i < seen.length; i++) {
      expect(seen[i], isNot(seen[i - 1]));
    }
    expect(seen, isNot(contains(IdleGesture.wink)));
    // At work: no gestures.
    await tester.pumpWidget(
      giantApp(const GiantMascot(agent: null, mood: GiantMood.work, rand: _fixed)),
    );
    await tester.pump(const Duration(seconds: 20));
    expect(tester.state<GiantMascotState>(find.byType(GiantMascot)).gesture, isNull);
    expect(find.byKey(const Key('simple-giant-work')), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('3.12.1: with reduced motion the giant stays still', (tester) async {
    await tester.pumpWidget(
      giantApp(const GiantMascot(agent: null, mood: GiantMood.rest, rand: _fixed), reduce: true),
    );
    await tester.pump(const Duration(seconds: 60));
    expect(tester.state<GiantMascotState>(find.byType(GiantMascot)).gesture, isNull);
    expect(tester.state<GiantMascotState>(find.byType(GiantMascot)).moving, isFalse);
    await tester.pumpWidget(const SizedBox());
  });

  test('3.12.1: the orbit\'s places and the Chat\'s latest conversations', () {
    final front = orbitPlace(0, 200);
    expect([front.x, front.y, front.scale, front.z, front.light], [0, 0, 1, 200, 1]);
    final back = orbitPlace(orbitBack, 200);
    expect(back.scale, lessThan(0.5));
    expect(back.z, lessThan(front.z));
    expect(orbitPlace(-orbitBack, 200).x, -back.x);
    SessionRow row(String id, {String agent = 'chat', String? at, bool archived = false}) =>
        SessionRow.fromJson({
          'id': id,
          'agentId': agent,
          'createdAt': '2026-11-20T10:00:00.000Z',
          'lastAt': at,
          'title': null,
          'archived': archived,
          'running': false,
        });
    final rows = [
      row('a', at: '2026-11-21T10:00:00.000Z'),
      row('b', at: '2026-11-22T10:00:00.000Z'),
      row('c', archived: true),
      row('d', agent: 'god'),
    ];
    expect(recentChats(rows, 'chat').map((r) => r.id), ['b', 'a']);
    expect(recentChats(rows, null), isEmpty);
  });

  test('3.12.1: the strip keeps every agent with a face but God and the Chat', () {
    Agent a(String id, String kind, {String status = 'active'}) =>
        Agent.fromJson({'id': id, 'name': id, 'kind': kind, 'status': status, 'parentId': null});
    final list = [
      a('god', 'god'),
      a('chat', 'assistant'),
      a('demi', 'demigod'),
      a('ada', 'orchestrator'),
      a('tester', 'subagent'),
      a('old', 'agent', status: 'stopped'),
    ];
    expect(stripAgents(list, 'chat').map((x) => x.id), ['demi', 'ada']);
    expect(nearestIndex([10, 50, 90], 62), 1);
    expect(nearestIndex([], 5), -1);
  });

  test('3.12.1: the word while it works, and the cost', () {
    RgEvent e(String type, Map<String, dynamic> p) =>
        RgEvent(seq: 1, ts: '', type: type, payload: p);
    final search = [
      e('tool.call', {'callId': 'c1', 'tool': 'web_search'}),
    ];
    expect(workWord(search, running: false), isNull);
    expect(workWord(search, running: false, waiting: true), 'wait');
    expect(workWord(const [], running: true), 'think');
    expect(workWord(search, running: true), 'search');
    expect(workWord(search, running: true, thinking: true), 'think');
    expect(
      workWord([
        e('tool.call', {'callId': 'c2', 'tool': 'write_file'}),
      ], running: true),
      'work',
    );
    expect(
      workWord([
        ...search,
        e('tool.result', {'callId': 'c1'}),
      ], running: true),
      'think',
    );
    expect(
      conversationCost([
        e('message.assistant', {'costUsd': 0.25}),
      ]),
      0.25,
    );
  });

  test('3.12.1: the giants draw no state sign', () {
    const svg = '<svg><g class="core"></g><g class="mk wait"><circle/></g></svg>';
    expect(withoutSign(svg), '<svg><g class="core"></g></svg>');
    expect(withoutSign('<svg><g/></svg>'), '<svg><g/></svg>');
  });

  test('3.12.1: a 404 is an old server, the rest is not', () {
    expect(topicsMissing(404), isTrue);
    expect(topicsMissing(502), isFalse);
    expect(topicsMissing(0), isFalse);
  });
}

double _fixed() => 0.999;
