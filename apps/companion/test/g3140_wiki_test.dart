// 3.14.0: the collection's wiki native, against the fake server that answers as the real one
// (test/fake_knowledge.dart): its settings in the collection's window, the pages, a page with its
// links and history (only the latest change can be undone), the proposals approved or rejected,
// the notes of the check, and a search hit that is a wiki page.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/settings/api/knowledge_api.dart';
import 'package:rgcompanion/settings/knowledge_screen.dart';
import 'package:rgcompanion/settings/knowledge_wiki.dart';

import 'fake_knowledge.dart';
import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 14]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  test('links: [[Title]] and relative .md links become #wiki: links, citations stay', () {
    final out = wikiLinkify(
      'A [[Garanzia lavatrice]] e [x](altra-pagina.md) e [f](#kb:7) [[Qui|là]]',
    );
    expect(out, contains('[Garanzia lavatrice](#wiki:garanzia-lavatrice)'));
    expect(out, contains('[x](#wiki:altra-pagina)'));
    expect(out, contains('[f](#kb:7)'));
    expect(out, contains('[là](#wiki:qui)'));
    expect(wikiLinkOf('#wiki:abc'), 'abc');
    expect(wikiLinkOf('#kb:7'), isNull);
    expect(wikiSlug('Città Più Grande'), 'citta-piu-grande');
    expect(wikiSlug('Index'), 'index-page');
  });

  test('a diff: what goes, what stays, what is new', () {
    expect(wikiLineDiff('a\nb\nc', 'a\nx\nc'), [
      (WikiDiffKind.same, 'a'),
      (WikiDiffKind.del, 'b'),
      (WikiDiffKind.add, 'x'),
      (WikiDiffKind.same, 'c'),
    ]);
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeKnowledge kb;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      kb = FakeKnowledge();
      kb.collections.first['wiki'] = {'on': true};
      server.knowledge = kb;
    });
    tearDown(() => server.close());

    Future<AppController> start(WidgetTester tester, {Size size = const Size(420, 6000)}) async {
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.android,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() async {
        await app.connect(server.base.toString(), 'secret');
      });
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      return app;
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

    const col = KbCollection(id: 'c1', name: 'Home manuals', scope: KbScope.all());

    testWidgets('settings: ask first, budget, check, rules, run and check now', (tester) async {
      await start(tester);
      await push(tester, const KnowledgeScreen(poll: false));
      await tap(tester, 'kb-col-c1');
      expect(find.byKey(const Key('wiki-section')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('wiki-ask-first')));
      expect(find.textContaining('Pagine: 2'), findsOneWidget);
      // 3.14.1: the model and the tokens, so a subscription's 0 $ still says what was used.
      expect(find.textContaining('token con gpt-6-astra'), findsOneWidget);
      await tap(tester, 'wiki-ask-first');
      expect(kb.collections.first['wiki'], {'on': true, 'askFirst': true});
      await tester.enterText(find.byKey(const Key('wiki-budget')), '5,5');
      await tester.pump();
      await tap(tester, 'wiki-budget-save');
      expect(kb.collections.first['wiki'], {'on': true, 'askFirst': true, 'budgetUsd': 5.5});
      await tap(tester, 'wiki-lint-week');
      expect((kb.collections.first['wiki'] as Map)['lintEvery'], 'week');
      await tester.enterText(find.byKey(const Key('wiki-rules')), '# Mie regole');
      await tester.pump();
      await tap(tester, 'wiki-rules-save');
      expect(kb.bodies['PUT /api/knowledge/collections/c1/wiki/schema'], {'text': '# Mie regole'});
      await tap(tester, 'wiki-rules-default');
      expect(kb.bodies['PUT /api/knowledge/collections/c1/wiki/schema'], {'text': ''});
      await tap(tester, 'wiki-run');
      await tap(tester, 'wiki-lint-now');
      expect(kb.calls, contains('POST /api/knowledge/collections/c1/wiki/run'));
      expect(kb.calls, contains('POST /api/knowledge/collections/c1/wiki/lint'));
      await done(tester);
    });

    testWidgets('the collection\'s window asks which document reader when scans wait', (
      tester,
    ) async {
      await start(tester);
      await push(tester, const KnowledgeScreen(poll: false));
      await tap(tester, 'kb-col-c1');
      expect(
        find.descendant(
          of: find.byKey(const Key('wiki-section')),
          matching: find.byKey(const Key('kb-ocr-ask')),
        ),
        findsOneWidget,
      );
      final go = find.descendant(
        of: find.byKey(const Key('wiki-section')),
        matching: find.byKey(const Key('kb-ocr-ask-go')),
      );
      await tester.ensureVisible(go);
      await tester.pump();
      await tester.tap(go);
      await _settle(tester);
      expect(kb.ocrEngine, 'model');
      await done(tester);
    });

    testWidgets('the switch turns the wiki on for a collection that has none', (tester) async {
      kb.collections.first.remove('wiki');
      await start(tester);
      await push(tester, const KnowledgeScreen(poll: false));
      await tap(tester, 'kb-col-c1');
      expect(find.byKey(const Key('wiki-ask-first')), findsNothing);
      await tap(tester, 'wiki-on');
      expect(kb.collections.first['wiki'], {'on': true});
      await done(tester);
    });

    testWidgets('pages: the list, a filter, a page with its links, the history', (tester) async {
      await start(tester);
      await push(tester, const WikiScreen(col: col, poll: false));
      expect(find.text('Garanzia'), findsOneWidget);
      expect(find.text('Assistenza'), findsOneWidget);
      expect(find.textContaining('Scritta da Rasgeth'), findsOneWidget);
      expect(find.textContaining('Scritta da te'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('wiki-filter')), 'centro');
      await tester.pump();
      expect(find.text('Garanzia'), findsNothing);
      await tester.enterText(find.byKey(const Key('wiki-filter')), '');
      await tester.pump();
      await tap(tester, 'wiki-page-garanzia');
      expect(find.byKey(const Key('wiki-page-screen')), findsOneWidget);
      // Sources by their document; a missing piece says its number.
      expect(find.text('lavatrice.pdf, pagina 12'), findsOneWidget);
      expect(find.text('Fonte 2'), findsOneWidget);
      await tap(tester, 'wiki-history');
      // Only the latest change can be undone.
      expect(find.byKey(const Key('wiki-undo-9')), findsOneWidget);
      expect(find.byKey(const Key('wiki-undo-5')), findsNothing);
      await tap(tester, 'wiki-undo-9');
      expect(kb.calls, isNot(contains('POST /api/knowledge/collections/c1/wiki/undo')));
      await tap(tester, 'dialog-yes');
      expect(kb.bodies['POST /api/knowledge/collections/c1/wiki/undo'], {'seq': 9});
      await done(tester);
    });

    testWidgets('a page is edited in place and saved', (tester) async {
      await start(tester);
      await push(tester, const WikiPageScreen(col: col, slug: 'assistenza'));
      await tap(tester, 'wiki-edit');
      await tester.enterText(find.byKey(const Key('wiki-edit-body')), '# Nuova');
      await tester.pump();
      await tap(tester, 'wiki-edit-save');
      final sent = kb.bodies['PUT /api/knowledge/collections/c1/wiki/pages/assistenza'] as Map;
      expect(sent['body'], '# Nuova');
      expect(sent['title'], 'Assistenza');
      await done(tester);
    });

    testWidgets('proposals: what changes, approve and reject', (tester) async {
      kb.wikiProposals.add({...kb.wikiProposals.first, 'proposalId': 'wp_2'});
      await start(tester);
      await push(tester, const WikiScreen(col: col, poll: false));
      await tap(tester, 'wiki-tab-proposals');
      expect(find.byKey(const Key('wiki-proposal-wp_1')), findsOneWidget);
      expect(find.text('Proposte da approvare'), findsOneWidget);
      expect(find.textContaining('Una pagina tua'), findsWidgets);
      await tap(tester, 'wiki-approve-wp_1');
      expect(kb.bodies['POST /api/knowledge/collections/c1/wiki/proposals/wp_1'], {
        'decision': 'approved',
      });
      await tap(tester, 'wiki-reject-wp_2');
      expect(kb.bodies['POST /api/knowledge/collections/c1/wiki/proposals/wp_2'], {
        'decision': 'rejected',
      });
      expect(find.text('Niente da approvare.'), findsOneWidget);
      await done(tester);
    });

    testWidgets('checks: the notes with a link to the page; index and log', (tester) async {
      await start(tester);
      await push(tester, const WikiScreen(col: col, poll: false));
      await tap(tester, 'wiki-tab-checks');
      expect(find.text('Nessuno richiama questa pagina.'), findsOneWidget);
      await tap(tester, 'wiki-note-0-assistenza');
      expect(find.byKey(const Key('wiki-page-screen')), findsOneWidget);
      await done(tester);
    });

    testWidgets('a search hit that is a wiki page is labelled and opens the wiki', (tester) async {
      await start(tester);
      await push(tester, const KnowledgeScreen(poll: false));
      await tester.enterText(find.byKey(const Key('kb-try-field')), 'wiki');
      await tester.pump();
      await tap(tester, 'kb-try');
      expect(find.byKey(const Key('wiki-hit-label')), findsOneWidget);
      expect(find.text('Pagina della wiki'), findsOneWidget);
      await tap(tester, 'kb-hit-0');
      expect(find.byKey(const Key('wiki-page-screen')), findsOneWidget);
      await done(tester);
    });
  });
}
