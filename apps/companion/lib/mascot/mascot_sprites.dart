// p3.20.2: the mascots' layers as sprites. Moving a mascot used to repaint every vector layer of it
// on every tick, each through its own opacity layer (a `saveLayer`): on a weak GPU (Intel UHD,
// OpenGL ES) a screen of mascots then came to a frame or two a second. Now each layer is drawn
// once into an image of the size it is shown at, kept in a small LRU cache (mascots of the same
// drawing share their layers), and a tick only draws those images moved by the pose: one
// `drawImageRect` per layer, no layer of the compositor, no vector redraw. The look is the
// same: the same pictures, the same poses, the same opacity.
//
// Until a layer's image is ready the drawing stays the vector one (`MascotLayersView`), then
// swaps: no frame ever waits for it.
import 'dart:async';
import 'dart:collection';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_svg/flutter_svg.dart';

import 'motion.dart';
import 'svg_layers.dart';

/// One layer drawn: [image] holds only the part that has ink (cropped), and where it sits in the
/// mascot's 100x100 box ([rect], box units; it may go outside the box: halo, sparks).
class MascotSprite {
  MascotSprite(this.image, this.rect);

  final ui.Image image;
  final Rect rect;

  int get bytes => image.width * image.height * 4;
}

class _Key {
  _Key(this.svg, this.px) : hash = Object.hash(svg, px);

  final String svg;
  final int px;
  final int hash;

  @override
  int get hashCode => hash;

  @override
  bool operator ==(Object other) => other is _Key && other.px == px && other.svg == svg;
}

class _Entry {
  _Entry(this.key);

  final _Key key;
  MascotSprite? sprite;
  bool done = false;
  bool failed = false;
  int pins = 0;
  final _waiting = <VoidCallback>[];

  int get bytes => sprite?.bytes ?? 0;
}

/// The sprites of one mascot at one size, held (pinned in the cache) until [release]d.
class MascotSpriteSet extends ChangeNotifier {
  MascotSpriteSet._(this._entries);

  final List<_Entry> _entries;
  bool _released = false;

  /// Every layer has its image (or is empty): the sprite drawing can take over.
  bool get ready => _entries.every((e) => e.done && !e.failed);

  /// Layer [i]'s sprite; null for a layer with no ink.
  MascotSprite? operator [](int i) => _entries[i].sprite;

  int get length => _entries.length;

  void _changed() {
    if (!_released) notifyListeners();
  }

  void release() {
    if (_released) return;
    _released = true;
    MascotSprites.instance._release(_entries);
  }
}

/// The cache: layer drawings by (SVG, pixels of the box), least recently used out first.
class MascotSprites {
  MascotSprites._();

  static final MascotSprites instance = MascotSprites._();

  /// Tests and the golden comparison turn the sprites off to see the vector drawing.
  static bool enabled = true;

  /// What the images may take in all (RGBA), the ones in use apart.
  int capBytes = 32 << 20;

  /// How far outside the box a layer may draw and still be kept (box units each side).
  static const pad = 30;

  final _entries = <_Key, _Entry>{};
  final _queue = Queue<_Entry>();
  bool _working = false;
  int _bytes = 0;
  int _made = 0;

  /// Bytes of the images held now.
  int get bytes => _bytes;

  int get count => _entries.length;

  /// Images drawn so far (the cache's misses).
  int get made => _made;

  /// Images still to draw.
  int get pending => _queue.length + (_working ? 1 : 0);

  /// The sprites of [layers] for a box of [px] pixels; the cache keeps them while the set is held.
  MascotSpriteSet acquire(MascotLayers layers, int px) {
    final entries = <_Entry>[];
    for (final l in layers.layers) {
      final key = _Key(l.svg, px);
      var e = _entries.remove(key);
      if (e == null) {
        e = _Entry(key);
        _queue.add(e);
      }
      _entries[key] = e; // most recently used last
      e.pins++;
      entries.add(e);
    }
    final set = MascotSpriteSet._(entries);
    for (final e in entries) {
      if (!e.done) e._waiting.add(set._changed);
    }
    _evict();
    _pump();
    return set;
  }

  void _release(List<_Entry> entries) {
    for (final e in entries) {
      e.pins--;
    }
    _evict();
  }

  void _evict() {
    if (_bytes <= capBytes) return;
    for (final e in _entries.values.toList()) {
      if (_bytes <= capBytes) break;
      if (e.pins > 0 || !e.done) continue;
      _entries.remove(e.key);
      _bytes -= e.bytes;
      e.sprite?.image.dispose();
      e.sprite = null;
    }
  }

  Future<void> _pump() async {
    if (_working) return;
    _working = true;
    try {
      while (_queue.isNotEmpty) {
        final e = _queue.removeFirst();
        // Nobody holds it any more (the page changed first): not worth drawing.
        if (e.pins <= 0) {
          _entries.remove(e.key);
          continue;
        }
        try {
          e.sprite = await _draw(e.key.svg, e.key.px);
          _bytes += e.bytes;
          _made++;
        } catch (err, st) {
          e.failed = true;
          // Not kept: the next time the drawing is shown the image is tried again.
          if (identical(_entries[e.key], e)) _entries.remove(e.key);
          FlutterError.reportError(
            FlutterErrorDetails(exception: err, stack: st, library: 'mascot sprites'),
          );
        }
        e.done = true;
        final waiting = [...e._waiting];
        e._waiting.clear();
        for (final w in waiting) {
          w();
        }
        _evict();
      }
    } finally {
      _working = false;
    }
  }

  /// Draws [svg] on a box of [px] pixels (plus [pad] units around it) and crops to its ink.
  static Future<MascotSprite?> _draw(String svg, int px) async {
    final info = await vg.loadPicture(SvgStringLoader(svg), null, clipViewbox: false);
    final padPx = (px * pad / 100).ceil();
    final full = px + 2 * padPx;
    final rec = ui.PictureRecorder();
    ui.Canvas(rec)
      ..translate(padPx.toDouble(), padPx.toDouble())
      ..scale(px / info.size.width, px / info.size.height)
      ..drawPicture(info.picture);
    info.picture.dispose();
    final pic = rec.endRecording();
    final big = await pic.toImage(full, full);
    pic.dispose();
    final data = await big.toByteData();
    if (data == null) {
      big.dispose();
      throw StateError('no pixels');
    }
    final box = _ink(data, full);
    if (box == null) {
      big.dispose();
      return null;
    }
    final unit = px / 100;
    Rect inBox(ui.Rect r) => Rect.fromLTRB(
      (r.left - padPx) / unit,
      (r.top - padPx) / unit,
      (r.right - padPx) / unit,
      (r.bottom - padPx) / unit,
    );
    if (box.left == 0 && box.top == 0 && box.width == full && box.height == full) {
      return MascotSprite(big, inBox(box));
    }
    // Cropped at whole pixels from the bytes already read (one raster round trip less per layer:
    // the raster thread is the weak GPU's busiest), so nothing is resampled.
    final w = box.width.round(), h = box.height.round();
    final src = data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
    final out = Uint8List(w * h * 4);
    for (var y = 0; y < h; y++) {
      final from = ((box.top.round() + y) * full + box.left.round()) * 4;
      out.setRange(y * w * 4, (y + 1) * w * 4, src, from);
    }
    big.dispose();
    final done = Completer<ui.Image>();
    ui.decodeImageFromPixels(out, w, h, ui.PixelFormat.rgba8888, done.complete);
    return MascotSprite(await done.future, inBox(box));
  }

  /// The pixels with ink, as a rectangle; null when the layer is empty.
  static Rect? _ink(ByteData data, int side) {
    final b = data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
    var minX = side, minY = side, maxX = -1, maxY = -1;
    for (var y = 0; y < side; y++) {
      final row = y * side * 4;
      for (var x = 0; x < side; x++) {
        if (b[row + x * 4 + 3] != 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return Rect.fromLTRB(minX.toDouble(), minY.toDouble(), maxX + 1.0, maxY + 1.0);
  }

  /// Drops everything (tests).
  @visibleForTesting
  void clear() {
    for (final e in _entries.values) {
      e.sprite?.image.dispose();
    }
    _entries.clear();
    _queue.clear();
    _bytes = 0;
    _made = 0;
  }
}

/// One mascot at paint time: the layers' sprites, moved by the poses (and the body's `core`/`ev`
/// around the layers inside it), drawn straight onto the canvas.
class MascotSpriteBox extends LeafRenderObjectWidget {
  const MascotSpriteBox({
    super.key,
    required this.layers,
    required this.sprites,
    required this.size,
    this.poses = const {},
    this.clock,
    this.livePoses,
  });

  final MascotLayers layers;
  final MascotSpriteSet sprites;
  final double size;

  /// The poses at rest or fixed (when there is no clock).
  final Map<String, MotionPose> poses;

  /// On the clock: repainted on every tick, the poses read from [livePoses] while painting.
  final Listenable? clock;
  final Map<String, MotionPose> Function()? livePoses;

  @override
  RenderObject createRenderObject(BuildContext context) => RenderMascotSprites(this);

  @override
  void updateRenderObject(BuildContext context, RenderMascotSprites renderObject) =>
      renderObject.config = this;
}

class RenderMascotSprites extends RenderBox {
  RenderMascotSprites(this._c);

  MascotSpriteBox _c;
  final _paint = ui.Paint()..filterQuality = ui.FilterQuality.medium;

  /// Test hook: how many images the last paint drew.
  @visibleForTesting
  int lastDrawn = 0;

  set config(MascotSpriteBox c) {
    if (!identical(c.clock, _c.clock) && attached) {
      _c.clock?.removeListener(markNeedsPaint);
      c.clock?.addListener(markNeedsPaint);
    }
    _c = c;
    markNeedsLayout();
    markNeedsPaint();
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    _c.clock?.addListener(markNeedsPaint);
  }

  @override
  void detach() {
    _c.clock?.removeListener(markNeedsPaint);
    super.detach();
  }

  @override
  bool get sizedByParent => true;

  @override
  Size computeDryLayout(BoxConstraints constraints) => constraints.constrain(Size.square(_c.size));

  @override
  bool hitTestSelf(Offset position) => false;

  @override
  void paint(PaintingContext context, Offset offset) {
    final canvas = context.canvas;
    final layers = _c.layers.layers;
    final poses = _c.livePoses?.call() ?? _c.poses;
    final k = _c.size / 100;
    canvas
      ..save()
      ..translate(offset.dx, offset.dy)
      ..scale(k);
    var drawn = 0;
    // The body's two wrappers, outermost first (`core` wraps `ev`, as the page's groups nest).
    Matrix4? body;
    for (final el in const ['core', 'ev']) {
      final p = poses[el];
      if (p == null || p.movesNothing) continue;
      final m = _pose(p, _c.layers.coreOrigin, null);
      body = body == null ? m : (body..multiply(m));
    }
    var coreDone = false;
    void draw(int i) {
      final l = layers[i];
      final sprite = _c.sprites[i];
      if (sprite == null) return;
      final p = l.el == null ? null : poses[l.el];
      final opacity = p?.opacity ?? l.restOpacity;
      if (opacity <= 0.004) return;
      Matrix4? m = l.inCore ? body : null;
      if (p != null && !p.movesNothing) {
        final own = _pose(p, l.origin, l.parent);
        m = m == null ? own : (m.clone()..multiply(own));
      }
      _paint.color = opacity >= 0.996
          ? const ui.Color(0xFFFFFFFF)
          : ui.Color.fromRGBO(255, 255, 255, opacity.clamp(0.0, 1.0));
      if (m != null) {
        canvas
          ..save()
          ..transform(m.storage);
      }
      canvas.drawImageRect(
        sprite.image,
        Rect.fromLTWH(0, 0, sprite.image.width.toDouble(), sprite.image.height.toDouble()),
        sprite.rect,
        _paint,
      );
      if (m != null) canvas.restore();
      drawn++;
    }

    // The layers in the body are drawn where the first of them stands, as the vector view stacks them.
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].inCore) {
        if (coreDone) continue;
        coreDone = true;
        for (var j = i; j < layers.length; j++) {
          if (layers[j].inCore) draw(j);
        }
      } else {
        draw(i);
      }
    }
    canvas.restore();
    lastDrawn = drawn;
  }
}

/// The page's `translate rotate scale` around [origin], inside the groups' [parent] transform, in
/// the mascot's 100x100 box units.
Matrix4 _pose(MotionPose p, Offset origin, Matrix4? parent) {
  final a = Matrix4.identity()
    ..translateByDouble(origin.dx + p.dx, origin.dy + p.dy, 0, 1)
    ..rotateZ(p.rotate * math.pi / 180)
    ..scaleByDouble(p.sx, p.sy, 1, 1)
    ..translateByDouble(-origin.dx, -origin.dy, 0, 1);
  if (parent == null) return a;
  return parent.clone()
    ..multiply(a)
    ..multiply(Matrix4.inverted(parent));
}
