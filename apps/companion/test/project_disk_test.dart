// The disk in the app (p3.20.9, parity with the page's `DiskWarning.tsx`): the project says how much
// it takes with its biggest folders (menu entry, project's view), and the two thresholds are sliders
// saved when the finger lets go.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/ui/project_disk.dart';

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
  });
  tearDown(() => server.close());

  test('sizes in words; the project reads its size, old servers say nothing', () {
    expect(sizeWord(73 * 1024 * 1024 * 1024), '73 GB');
    expect(sizeWord((2.4 * 1024 * 1024 * 1024).round()), '2.4 GB');
    expect(sizeWord(640 * 1024 * 1024), '640 MB');
    final p = Project.fromJson({
      'id': 'x',
      'name': 'X',
      'sizeBytes': 1024,
      'sizeTop': [
        {'path': 'a/target', 'bytes': 512},
      ],
    });
    expect([p.sizeBytes, p.sizeTop.single.path], [1024, 'a/target']);
    final old = Project.fromJson({'id': 'x', 'name': 'X'});
    expect([old.sizeBytes, old.sizeTop], [null, isEmpty]);
  });

  testWidgets('the project menu opens its size and the two sliders; letting go saves', (
    tester,
  ) async {
    final app =
        AppController(
            tokens: MemoryTokenStore(),
            prefs: MemoryAppPrefs(),
            platform: DevicePlatform.android,
            liveEnabled: false,
          )
          ..locale = const Locale('it')
          ..reduceMotion = true;
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    app.setAdvanced(true);
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await _settle(tester);
    app.setTab(AppTab.projects);
    await _settle(tester);
    await tester.longPress(find.byKey(const Key('project-demo')));
    await _settle(tester);
    expect(find.text('Disco: 205 GB'), findsOneWidget);
    await tester.tap(find.byKey(const Key('proj-menu-disk')));
    await _settle(tester);
    expect(find.byKey(const Key('project-disk-window')), findsOneWidget);
    expect(
      find.text('Occupa 205 GB di disco · Le più grosse: .worktrees/agent_x/target 123 GB'),
      findsOneWidget,
    );
    final s = tester.widget<Slider>(find.byKey(const Key('disk-warn-project')));
    expect([s.min, s.max, s.value], [10, 500, 50]);
    s.onChanged!(100);
    await tester.pump();
    expect(server.diskWarnPuts, isEmpty);
    tester.widget<Slider>(find.byKey(const Key('disk-warn-project'))).onChangeEnd!(100);
    await _settle(tester);
    expect(server.diskWarnPuts, [
      {'projectGb': 100, 'diskPct': 85},
    ]);
    expect(find.byKey(const Key('disk-warn-saved')), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  });
}
