// p3.20.2: the Team's order. The rules as tables (last use, the person's own order, drops and
// steps), then the phone's Team and the computer's wall against the fake Rasgeth: «Last use» is the
// default, «My order» is saved on the server, a drag by the handle moves an agent and saves it.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/team_order.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/desk_controller.dart' show WallFilter;
import 'package:rgcompanion/desktop/wall.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';

import 'fake_server.dart';

Agent _a(String id, String name, [String? used]) => Agent(
  id: id,
  kind: AgentKind.agent,
  name: name,
  active: true,
  lastUsedAt: used == null ? null : DateTime.parse(used),
);

List<String> _ids(Iterable<Agent> l) => [for (final a in l) a.id];

AppController _app() =>
    AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.android,
        liveEnabled: false,
      )
      ..locale = const Locale('it')
      ..reduceMotion = true;

Future<void> _settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pumpAndSettle();
}

Future<void> _done(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(minutes: 3));
}

void main() {
  group('the rules', () {
    final list = [
      _a('1', 'Anna', '2026-01-01T00:00:00Z'),
      _a('2', 'Bruno', '2026-02-01T00:00:00Z'),
      _a('3', 'Carla'),
      _a('4', 'Alba'),
    ];

    test('last use: the latest first, never used by name', () {
      expect(_ids(orderAgents(list, const TeamOrder())), ['2', '1', '4', '3']);
    });

    test('a conversation the app holds counts as use', () {
      final seen = sessionUse([
        SessionRow.fromJson({
          'id': 's',
          'agentId': '3',
          'createdAt': '2026-03-01T00:00:00Z',
          'lastAt': '2026-03-02T00:00:00Z',
        }),
      ]);
      expect(_ids(orderAgents(list, const TeamOrder(), seen: seen)), ['3', '2', '1', '4']);
    });

    test('my order: the placed first in their order, the others after by last use', () {
      final table = <(List<String>, List<String>)>[
        ([], ['2', '1', '4', '3']),
        (['3'], ['3', '2', '1', '4']),
        (['4', '1'], ['4', '1', '2', '3']),
        (['gone', '1'], ['1', '2', '4', '3']),
      ];
      for (final (manual, want) in table) {
        expect(
          _ids(orderAgents(list, TeamOrder(mine: true, manual: manual))),
          want,
          reason: '$manual',
        );
      }
    });

    test('dropping near a card and stepping inside a group', () {
      expect(dropNear(['a', 'b', 'c'], 'c', 'a', after: false), ['c', 'a', 'b']);
      expect(dropNear(['a', 'b', 'c'], 'a', 'c', after: true), ['b', 'c', 'a']);
      expect(dropNear(['a', 'b', 'c'], 'a', 'x', after: true), ['a', 'b', 'c']);
      expect(stepIn(['a', 'x', 'b', 'c'], ['a', 'b', 'c'], 'b', -1), ['b', 'a', 'x', 'c']);
      expect(stepIn(['a', 'x', 'b', 'c'], ['a', 'b', 'c'], 'a', 1), ['x', 'b', 'a', 'c']);
      expect(stepIn(['a', 'b'], ['a', 'b'], 'a', -1), ['a', 'b']);
    });

    test("Flutter's reorder indexes (where the row ends up)", () {
      final all = ['a', 'b', 'c', 'd'];
      expect(reorderIn(all, all, 0, 2), ['b', 'c', 'a', 'd']);
      expect(reorderIn(all, all, 3, 1), ['a', 'd', 'b', 'c']);
      expect(reorderIn(all, all, 1, 1), all);
      expect(reorderIn(all, all, 0, 3), ['b', 'c', 'd', 'a']);
      expect(reorderIn(all, all, 0, 9), all);
    });

    test('the setting round-trips', () {
      final o = TeamOrder.fromJson({
        'teamOrder': 'mine',
        'teamManual': ['x', 'y'],
      });
      expect(o, const TeamOrder(mine: true, manual: ['x', 'y']));
      expect(TeamOrder.fromJson(o.toJson()), o);
      expect(TeamOrder.fromJson('nonsense'), const TeamOrder());
    });
  });

  group('against the fake Rasgeth', () {
    late FakeRedGiant server;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
    });
    tearDown(() => server.close());

    String idOf(AppController app, String name) => app.agents.firstWhere((a) => a.name == name).id;

    testWidgets('the phone: last use first, «Ordine mio» saved, a drag saved', (tester) async {
      final app = _app();
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      server.agentOverrides[idOf(app, 'Ricercatore')] = {'lastUsedAt': '2026-12-20T10:00:00Z'};
      server.agentOverrides[idOf(app, 'Coder Web')] = {'lastUsedAt': '2026-12-10T10:00:00Z'};
      await tester.runAsync(app.refresh);
      tester.view.physicalSize = const Size(1080, 3600);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      List<String> shown() => [
        for (final e
            in find.byKey(const Key('team-grid')).evaluate().isEmpty
                ? find.byKey(const Key('team-reorder')).evaluate()
                : find.byKey(const Key('team-grid')).evaluate())
          ...find
              .descendant(of: find.byWidget(e.widget), matching: find.byType(Text))
              .evaluate()
              .map((x) => (x.widget as Text).data ?? ''),
      ];
      expect(app.teamShown().map((a) => a.name).toList(), [
        'Ricercatore',
        'Coder Web',
        'Assistente mail',
        'Capo cantiere',
      ]);
      expect(find.byKey(const Key('team-grid')), findsOneWidget);
      await tester.tap(find.byKey(const Key('seg-Ordine mio')));
      await _settle(tester);
      expect(server.teamOrderPuts.last['teamOrder'], 'mine');
      expect(find.byKey(const Key('team-reorder')), findsOneWidget);
      expect(shown().where((t) => t.length > 3).take(1), ['Ricercatore']);

      final first = idOf(app, 'Ricercatore');
      await tester.ensureVisible(find.byKey(Key('team-handle-$first')));
      await tester.drag(find.byKey(Key('team-handle-$first')), const Offset(0, 260));
      await _settle(tester);
      final saved = (server.teamOrderPuts.last['teamManual'] as List).cast<String>();
      expect(saved.indexOf(first), greaterThan(0));
      expect(app.teamShown().first.name, isNot('Ricercatore'));

      // Another device changed it: the server says so and the app reads it again.
      server.teamOrderPref = {'teamOrder': 'recent', 'teamManual': <String>[]};
      // (The test app has no live connection: it hears of it as the connection would tell it.)
      app.live.onListsChanged?.call({'prefs'});
      await tester.pump(const Duration(milliseconds: 300));
      await _settle(tester);
      expect(app.teamOrder.mine, isFalse);
      expect(find.byKey(const Key('team-grid')), findsOneWidget);
      await _done(tester);
    });

    testWidgets('the wall by project: the sections follow the order (p3.20.3)', (tester) async {
      final app = _app();
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      final coder = idOf(app, 'Coder Web'), searcher = idOf(app, 'Ricercatore');
      server.agentOverrides[coder] = {'projectId': 'demo', 'lastUsedAt': '2026-12-10T10:00:00Z'};
      server.agentOverrides[searcher] = {'lastUsedAt': '2026-12-20T10:00:00Z'};
      await tester.runAsync(app.refresh);
      final l = lookupAppLocalizations(const Locale('it'));
      List<String?> sections() => [
        for (final s in wallSections(app, l, byProject: true, filter: WallFilter.all))
          s.project?.id,
      ];
      // The project with the latest used agent comes first, not the projects' own order.
      expect(sections(), [null, 'demo']);
      server.agentOverrides[coder]!['lastUsedAt'] = '2026-12-22T10:00:00Z';
      await tester.runAsync(app.refresh);
      expect(sections(), ['demo', null]);
      // «My order»: putting the project's agent last puts the project last.
      await tester.runAsync(() => app.setTeamOrderMine(true));
      await tester.runAsync(
        () => app.dropTeamAgent(coder, _ids(wallAgents(app)).last, after: true),
      );
      expect(sections(), [null, 'demo']);
      await _done(tester);
    });

    testWidgets('the wall: «Ordine mio» shows handles, a drop moves the tile', (tester) async {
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
      server.agentOverrides[idOf(app, 'Ricercatore')] = {'lastUsedAt': '2026-12-20T10:00:00Z'};
      await tester.runAsync(app.refresh);
      tester.view.physicalSize = const Size(1440, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      expect(_ids(wallAgents(app)).first, idOf(app, 'Ricercatore'));
      expect(find.byKey(Key('wall-handle-${idOf(app, 'Ricercatore')}')), findsNothing);
      await tester.tap(find.byKey(const Key('seg-Ordine mio')));
      await _settle(tester);
      final mover = idOf(app, 'Ricercatore');
      final target = _ids(wallAgents(app)).last;
      expect(find.byKey(Key('wall-handle-$mover')), findsOneWidget);
      final gesture = await tester.startGesture(
        tester.getCenter(find.byKey(Key('wall-handle-$mover'))),
      );
      await tester.pump();
      await gesture.moveBy(const Offset(0, 30));
      await tester.pump();
      final to = tester.getTopRight(find.byKey(Key('slot-$target'))) - const Offset(30, -60);
      await gesture.moveTo(to);
      await tester.pump();
      await gesture.moveTo(to + const Offset(1, 1));
      await tester.pump();
      expect(find.byKey(Key('drop-after-$target')), findsOneWidget);
      await gesture.up();
      await _settle(tester);
      expect(_ids(wallAgents(app)).last, mover);
      final saved = (server.teamOrderPuts.last['teamManual'] as List).cast<String>();
      expect(saved.indexOf(mover), saved.indexOf(target) + 1);
      await _done(tester);
    });
  });
}
