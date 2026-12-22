// p3.20.2: the animated mascots must be cheap while the app sits idle on the Projects page.
// Animations stay exactly as they look (they stop only with «Reduce motion»); each frame must
// rebuild and repaint only the moving layers of each mascot: never the tiles, the grid, the
// stream, the shell, nor the text around them.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/advanced/projects_wall.dart';
import 'package:rgcompanion/desktop/desktop_shell.dart';
import 'package:rgcompanion/mascot/mascot_view.dart';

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
    for (final id in ['a1', 'a2', 'a3', 'a4', 'a5']) {
      server.agentOverrides[id] = {'projectId': 'demo'};
    }
  });
  tearDown(() => server.close());

  testWidgets('idle on the Projects page: a frame moves mascot layers only', (tester) async {
    final app =
        AppController(
            tokens: MemoryTokenStore(),
            prefs: MemoryAppPrefs(),
            platform: DevicePlatform.linux,
            liveEnabled: false,
          )
          ..locale = const Locale('it')
          ..reduceMotion = false;
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    app.setAdvanced(true);
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await _settle(tester);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.digit2);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await _settle(tester);
    expect(find.byKey(const Key('desk-projects')), findsOneWidget);
    expect(find.byKey(const Key('desk-event-stream')), findsOneWidget);
    await _settle(tester);

    final builds = <String, int>{};
    final paints = <String, int>{};
    debugOnRebuildDirtyWidget = (element, _) {
      final n = element.widget.runtimeType.toString();
      builds[n] = (builds[n] ?? 0) + 1;
    };
    debugOnProfilePaint = (RenderObject r) {
      final n = r.runtimeType.toString();
      paints[n] = (paints[n] ?? 0) + 1;
    };
    addTearDown(() {
      debugOnRebuildDirtyWidget = null;
      debugOnProfilePaint = null;
    });
    // Two seconds of fake time at 60 fps.
    for (var i = 0; i < 120; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    debugOnRebuildDirtyWidget = null;
    debugOnProfilePaint = null;

    int b(String n) => builds[n] ?? 0;
    int p(String n) => paints[n] ?? 0;
    // ignore: avoid_print
    print(
      'IDLE 2s (120 frames) | builds: tile=${b('ProjectTile')} wall=${b('ProjectsWall')} '
      'stream=${b('EventStream')} shell=${b('DesktopShell')} mascot=${b('MascotView')} '
      'posedPaints=${p('_RenderPosed')} total=${builds.values.fold(0, (a, c) => a + c)} | '
      'paints: paragraph=${p('RenderParagraph')} decorated=${p('RenderDecoratedBox')} '
      'list=${p('RenderSliverList')} total=${paints.values.fold(0, (a, c) => a + c)}',
    );

    // The animation runs...
    expect(find.byType(MascotView), findsWidgets);
    // (layers painted: each mascot's layers are posed at paint time, 30 times a second)
    expect(p('_RenderPosed'), greaterThan(300));
    // ...and rebuilds nothing but the mascots' layers.
    expect(b('ProjectTile'), 0);
    expect(b('ProjectsWall'), 0);
    expect(b('EventStream'), 0);
    expect(b('DesktopShell'), 0);
    expect(b('MascotView'), 0);
    expect(find.byType(ProjectTile), findsWidgets);
    expect(find.byType(DesktopShell), findsOneWidget);
    // Repaints stay inside each mascot: no text, no list, no box of the page is painted.
    expect(p('RenderParagraph'), 0);
    expect(p('RenderSliverGrid'), 0);
    expect(p('RenderSliverList'), 0);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  });
}
