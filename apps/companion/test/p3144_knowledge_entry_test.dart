// p3.14.4: the Knowledge one step away: on the phone (Projects tab, Tu) and on the computer
// (menu, rail, projects' wall); each opens the same page.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/advanced/projects_wall.dart';

import 'fake_knowledge.dart';
import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  late FakeRedGiant server;
  setUp(() async {
    HttpOverrides.global = null;
    server = await FakeRedGiant.start();
    server.knowledge = FakeKnowledge();
  });
  tearDown(() => server.close());

  Future<void> start(WidgetTester tester, DevicePlatform platform, Size size) async {
    final app =
        AppController(
            tokens: MemoryTokenStore(),
            prefs: MemoryAppPrefs(),
            platform: platform,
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
  }

  Future<void> done(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  }

  Future<void> opensPage(WidgetTester tester, Finder entry) async {
    expect(entry, findsOneWidget);
    await tester.tap(entry);
    await _settle(tester);
    expect(find.byKey(const Key('knowledge-settings')), findsOneWidget);
  }

  testWidgets('phone: the Projects tab and Tu have the entry, with the count', (tester) async {
    await start(tester, DevicePlatform.android, const Size(420, 900));
    await tester.tap(find.text('Progetti').last);
    await _settle(tester);
    expect(
      find.text('I tuoi documenti in cui gli agenti cercano: collezioni, fonti, modelli'),
      findsOneWidget,
    );
    expect(find.textContaining('Conoscenza ·'), findsOneWidget);
    await opensPage(tester, find.byKey(const Key('knowledge-entry')));
    await done(tester);
  });

  testWidgets('phone: Tu has the entry', (tester) async {
    await start(tester, DevicePlatform.android, const Size(420, 900));
    await tester.tap(find.text('Tu').last, warnIfMissed: false);
    await _settle(tester);
    expect(find.byKey(const Key('you-list')), findsOneWidget);
    await opensPage(tester, find.byKey(const Key('knowledge-entry')));
    await done(tester);
  });

  // 3.15.2: on a computer the Knowledge is a section of the room (the bar with Squadra, Progetti…),
  // the whole page with no close button; the menu, the palette and the projects wall go there.
  testWidgets(
    'computer: a section of the room, reached from the bar, the menu and the projects wall',
    (tester) async {
      await start(tester, DevicePlatform.linux, const Size(1440, 900));
      Future<void> inSection() async {
        await _settle(tester);
        expect(find.byKey(const Key('knowledge-settings')), findsOneWidget);
        expect(find.byKey(const Key('rules-back')), findsNothing);
      }

      await tester.tap(find.byKey(const Key('view-knowledge')));
      await inSection();
      await tester.tap(find.byKey(const Key('view-team')));
      await _settle(tester);
      await tester.tap(find.byKey(const Key('menu-Agenti')));
      await _settle(tester);
      await tester.tap(find.byKey(const Key('menuitem-knowledge')));
      await inSection();
      await tester.tap(find.byKey(const Key('view-projects')));
      await _settle(tester);
      expect(find.byType(ProjectsWall), findsOneWidget);
      await tester.tap(find.byKey(const Key('projects-knowledge')));
      await inSection();
      await done(tester);
    },
  );

  // 3.15.2: no Knowledge button in the full window's rail (the person: a second round button under
  // the home one is clutter); the menu, the palette and the projects wall keep it.
  testWidgets('computer: the full window\'s rail has no Knowledge button', (tester) async {
    server.agentOverrides['a3'] = {'projectId': 'demo'};
    await start(tester, DevicePlatform.linux, const Size(1440, 900));
    await tester.tap(find.byKey(const Key('tile-a3')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('agent-conv-new')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('panel-full')));
    await _settle(tester);
    expect(find.byKey(const Key('rail-knowledge')), findsNothing);
    await done(tester);
  });
}
