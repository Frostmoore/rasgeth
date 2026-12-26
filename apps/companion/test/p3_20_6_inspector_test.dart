// p3.20.6: the Inspector is visible inside every project: a tile on the wall (after the project's
// agents), a row in the mascots' bar, an entry in the project's view (phone: its sheet).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart' show Project;
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/desk_controller.dart';
import 'package:rgcompanion/desktop/mascot_rail.dart';
import 'package:rgcompanion/desktop/wall.dart';
import 'package:rgcompanion/screens/project_overview_screen.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  test('which wall sections carry the Inspector tile', () {
    const p = Project(id: 'demo', name: 'Demo');
    expect(wallHasInspector(p, true), isTrue);
    expect(wallHasInspector(null, true), isFalse, reason: 'without a project');
    expect(wallHasInspector(p, false), isFalse, reason: 'by state');
    expect(wallHasInspector(null, false), isFalse);
  });

  late FakeRedGiant server;
  setUp(() async {
    HttpOverrides.global = null;
    server = await FakeRedGiant.start();
    server.agentOverrides['a3'] = {'projectId': 'demo'};
    server.agentOverrides['a2'] = {'projectId': 'demo'};
  });
  tearDown(() => server.close());

  Future<AppController> start(WidgetTester tester, MemoryAppPrefs prefs, Size size) async {
    final app =
        AppController(
            tokens: MemoryTokenStore(),
            prefs: prefs,
            platform: DevicePlatform.linux,
            liveEnabled: false,
          )
          ..locale = const Locale('it')
          ..reduceMotion = true;
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await _settle(tester);
    return app;
  }

  Future<void> done(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  }

  testWidgets('wall: the project\'s Inspector tile opens its floating chat', (tester) async {
    final app = await start(tester, MemoryAppPrefs(), const Size(1440, 900));
    expect(app.projects.map((p) => p.id), contains('demo'));
    final tile = find.byKey(const Key('wall-inspector-demo'));
    await tester.scrollUntilVisible(tile, 200, scrollable: find.byType(Scrollable).first);
    expect(tile, findsOneWidget);
    // Not an agent of the team: no order slot, the agents are still the same ones.
    expect(wallAgents(app).where((a) => a.kind == AgentKind.inspector), isEmpty);
    await tester.tap(tile);
    await _settle(tester);
    final desk = DeskScope.read(tester.element(find.byKey(const Key('desk-wall'))));
    expect(desk.inspectors.map((x) => x.projectId), ['demo']);
    expect(find.byKey(const Key('floating-inspector-demo')), findsOneWidget);
    await done(tester);
  });

  testWidgets('bar: an Inspector row under the open project group', (tester) async {
    final prefs = MemoryAppPrefs()..values[MascotRail.openGroupsPref] = 'demo';
    await start(tester, prefs, const Size(1440, 900));
    await tester.tap(find.byKey(const Key('tile-a3')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('agent-conv-new')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('panel-full')));
    await _settle(tester);
    final row = find.byKey(const Key('rail-inspector-demo'));
    expect(row, findsOneWidget);
    await tester.tap(row);
    await _settle(tester);
    final desk = DeskScope.read(tester.element(find.byKey(const Key('desk-panel'))));
    expect(desk.inspectors.map((x) => x.projectId), ['demo']);
    await done(tester);
  });

  testWidgets('phone: the project\'s view has an Inspector entry that opens the sheet', (
    tester,
  ) async {
    await start(tester, MemoryAppPrefs(), const Size(400, 800));
    final nav = Navigator.of(tester.element(find.byType(Scaffold).first));
    nav.push(
      MaterialPageRoute<void>(builder: (_) => const ProjectOverviewScreen(projectId: 'demo')),
    );
    await _settle(tester);
    final entry = find.byKey(const Key('proj-inspector-demo'));
    expect(entry, findsOneWidget);
    await tester.tap(entry);
    await _settle(tester);
    expect(find.byKey(const Key('inspector-sheet')), findsOneWidget);
    await done(tester);
  });
}
