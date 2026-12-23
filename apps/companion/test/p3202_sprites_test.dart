// p3.20.2: the mascots' layers drawn as cached images must look like the vector drawing they come
// from: same poses, same opacity, same margins (halo, sparks outside the box), at several sizes
// and pixel ratios. The vector side is `MascotLayersView` (what the app drew before), the sprite
// side `MascotSpriteView` (what it draws now); only edges may differ, by resampling.
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/mascot/mascot_sprites.dart';
import 'package:rgcompanion/mascot/mascot_view.dart';
import 'package:rgcompanion/mascot/motion.dart';
import 'package:rgcompanion/mascot/svg_layers.dart';

import 'helpers.dart';

/// Share of pixels whose colour differs by more than [tolerance] (0-255 per channel).
double _diff(List<int> a, List<int> b, {int tolerance = 40}) {
  var off = 0;
  for (var i = 0; i < a.length; i += 4) {
    var d = 0;
    for (var k = 0; k < 3; k++) {
      final v = (a[i + k] - b[i + k]).abs();
      if (v > d) d = v;
    }
    if (d > tolerance) off++;
  }
  return off / (a.length / 4);
}

Future<({int width, int height, List<int> rgba})> _pixels(
  WidgetTester tester,
  Key key,
  double ratio,
) async {
  final boundary = tester.renderObject<RenderRepaintBoundary>(find.byKey(key));
  final r = await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: ratio);
    final data = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
    final out = (width: image.width, height: image.height, rgba: data!.buffer.asUint8List());
    image.dispose();
    return out;
  });
  return r!;
}

Future<void> _waitSprites(WidgetTester tester) async {
  for (var i = 0; i < 200 && MascotSprites.instance.pending > 0; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump(const Duration(milliseconds: 5));
  }
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
  await tester.pump(const Duration(milliseconds: 5));
}

void main() {
  final mascots = loadMascots();
  final table = MotionTable.instance;

  setUp(() {
    MascotSprites.enabled = true;
    MascotSprites.instance.clear();
  });

  void compare(
    String name, {
    required MascotFixture m,
    required MascotState state,
    required MascotTheme theme,
    required double size,
    required double dpr,
    required List<double> times,
  }) {
    testWidgets(name, (tester) async {
      tester.view.devicePixelRatio = dpr;
      tester.view.physicalSize = Size(900 * dpr, 500 * dpr);
      addTearDown(tester.view.reset);
      final svg = m.svgOf(theme, state);
      final layers = splitMascotSvg(svg, table.elements);
      final rhythm = rhythmFor(layers, seed: m.seed);
      final bg = theme == MascotTheme.dark ? const Color(0xFF1C1F26) : Colors.white;
      final margin = size * .5;
      for (final t in times) {
        final poses = table.poses(state, t, rhythm);
        Widget framed(Widget child, Key key) => onCanvas(
          key: key,
          bg: bg,
          Padding(padding: EdgeInsets.all(margin), child: child),
        );
        await tester.pumpWidget(
          Row(
            textDirection: TextDirection.ltr,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              framed(
                MascotSpriteView(layers: layers, size: size, poses: poses),
                const Key('sprite'),
              ),
              framed(
                MascotLayersView(layers: layers, size: size, poses: poses),
                const Key('vector'),
              ),
            ],
          ),
        );
        await settleSvgs(tester);
        await _waitSprites(tester);
        // The sprites took over (not the vector fallback).
        expect(find.byType(MascotSpriteBox), findsOneWidget, reason: 'sprites ready');
        final a = await _pixels(tester, const Key('sprite'), dpr);
        final b = await _pixels(tester, const Key('vector'), dpr);
        expect(a.width, b.width);
        final share = _diff(a.rgba, b.rgba);
        // ignore: avoid_print
        print('SPRITES $name t=$t: ${(share * 100).toStringAsFixed(3)}% of pixels differ');
        expect(share, lessThan(.006), reason: 'sprites look like the vector drawing');
      }
    });
  }

  for (final kind in ['god', 'agent', 'orchestrator', 'assistant']) {
    final m = mascots.firstWhere((x) => x.kind == kind);
    for (final state in [MascotState.idle, MascotState.work, MascotState.think, MascotState.wait]) {
      compare(
        '$kind ${state.name} light 128px @1x',
        m: m,
        state: state,
        theme: MascotTheme.light,
        size: 128,
        dpr: 1,
        times: [0.0, 1.7, 4.9],
      );
    }
  }
  compare(
    'god work dark 64px @2x',
    m: mascots.firstWhere((x) => x.kind == 'god'),
    state: MascotState.work,
    theme: MascotTheme.dark,
    size: 64,
    dpr: 2,
    times: [0.4, 2.2],
  );
  compare(
    'agent error dark 36px @1.25x',
    m: mascots.firstWhere((x) => x.kind == 'agent'),
    state: MascotState.error,
    theme: MascotTheme.dark,
    size: 36,
    dpr: 1.25,
    times: [0.4, 3.1],
  );

  testWidgets('the cache is bounded: least recently used out, held ones kept', (tester) async {
    final cache = MascotSprites.instance..clear();
    final m = mascots.firstWhere((x) => x.kind == 'agent');
    final layers = splitMascotSvg(m.svgOf(MascotTheme.light, MascotState.idle), table.elements);
    final old = cache.capBytes;
    addTearDown(() => cache.capBytes = old);
    cache.capBytes = 1; // everything unheld goes
    final held = cache.acquire(layers, 64);
    await _waitSprites(tester);
    expect(held.ready, isTrue);
    final bytes = cache.bytes;
    expect(bytes, greaterThan(1));
    held.release();
    // The next image drawn evicts what nobody holds.
    final other = cache.acquire(layers, 65);
    await _waitSprites(tester);
    expect(other.ready, isTrue);
    expect(cache.bytes, lessThanOrEqualTo(bytes + 4096));
    other.release();
  });
}
