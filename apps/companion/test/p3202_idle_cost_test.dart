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
import 'package:rgcompanion/mascot/mascot_sprites.dart';
import 'package:rgcompanion/mascot/mascot_view.dart';

import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  // The mascots' images (when on) are drawn a few at a time between frames.
  for (var i = 0; i < 400 && MascotSprites.instance.pending > 0; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 5));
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

  for (final sprites in [false, true]) {
    _idle(sprites, () => server);
  }
}

void _idle(bool sprites, FakeRedGiant Function() server0) {
  testWidgets(
    'idle on the Projects page (${sprites ? 'sprites' : 'vector layers'}): a frame moves mascot layers only',
    (tester) async {
      final server = server0();
      MascotSprites.enabled = sprites;
      MascotSprites.instance.clear();
      addTearDown(() => MascotSprites.enabled = true);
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
      const frames = 120;
      double f(int n) => n / frames;

      // What one frame asks of the canvas, mascot by mascot: every mascot's boundary painted into a
      // recording canvas (as flutter_test's `paints` matcher does).
      final calls = <String, int>{};
      var mascots = 0;
      var offscreen = 0;
      var inMascots = 0;
      void walk(Layer l) {
        if (l is OpacityLayer ||
            l is ColorFilterLayer ||
            l is BackdropFilterLayer ||
            l is ImageFilterLayer ||
            l is ShaderMaskLayer) {
          offscreen++;
        }
        if (l is ContainerLayer) {
          var c = l.firstChild;
          while (c != null) {
            walk(c);
            c = c.nextSibling;
          }
        }
      }

      for (final e in find.byType(MascotView).evaluate()) {
        RenderRepaintBoundary? boundary;
        void visit(Element el) {
          if (boundary != null) return;
          final r = el.renderObject;
          if (r is RenderRepaintBoundary) {
            boundary = r;
            return;
          }
          el.visitChildren(visit);
        }

        visit(e);
        final r = boundary;
        if (r == null) continue;
        mascots++;
        final lay = r.debugLayer;
        if (lay != null) {
          final before = offscreen;
          walk(lay);
          inMascots += offscreen - before;
        }
        final canvas = TestRecordingCanvas();
        r.paint(TestRecordingPaintingContext(canvas), Offset.zero);
        for (final i in canvas.invocations) {
          final n = i.invocation.memberName.toString().replaceAll(RegExp(r'Symbol\("|"\)'), '');
          calls[n] = (calls[n] ?? 0) + 1;
        }
      }
      final cache = MascotSprites.instance;
      // ignore: avoid_print
      print(
        'IDLE ${sprites ? 'SPRITES' : 'VECTOR '} 2s (120 frames), per frame | '
        'mascots=$mascots posed=${f(p('_RenderPosed')).toStringAsFixed(1)} '
        'spriteBoxes=${f(p('RenderMascotSprites')).toStringAsFixed(1)} '
        'vectorPictures=${f(p('RenderPictureVectorGraphic')).toStringAsFixed(1)} '
        'paintsTotal=${f(paints.values.fold(0, (a, c) => a + c)).toStringAsFixed(1)} '
        'buildsTotal=${builds.values.fold(0, (a, c) => a + c)} | '
        'one repaint of every mascot on the canvas: '
        'saveLayer=${calls['saveLayer'] ?? 0} drawImageRect=${calls['drawImageRect'] ?? 0} '
        'drawPicture=${calls['drawPicture'] ?? 0} all=${calls.values.fold(0, (a, c) => a + c)} | '
        'offscreen layers inside mascots=$inMascots | '
        'sprites cache: ${cache.count} images, ${(cache.bytes / 1024).toStringAsFixed(0)} KiB',
      );

      // The animation runs...
      expect(find.byType(MascotView), findsWidgets);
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
      if (sprites) {
        // Each mascot is one render object drawing its images: no vector picture, no offscreen
        // layer, no saveLayer, and nothing rebuilt once the images are there.
        expect(p('RenderMascotSprites'), greaterThan(300));
        expect(p('_RenderPosed'), 0);
        // (what is left is the bell's nod: one icon, only while it nods)
        expect(p('RenderPictureVectorGraphic'), lessThan(frames * 0.6));
        expect(calls['saveLayer'] ?? 0, 0);
        expect(calls['drawPicture'] ?? 0, 0);
        expect(calls['drawImageRect'] ?? 0, greaterThan(mascots));
        expect(inMascots, 0);
        expect(b('MascotSpriteView'), 0);
        expect(cache.bytes, lessThan(cache.capBytes));
      } else {
        // (layers painted: each mascot's layers are posed at paint time, 30 times a second)
        expect(p('_RenderPosed'), greaterThan(300));
      }

      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    },
  );
}
