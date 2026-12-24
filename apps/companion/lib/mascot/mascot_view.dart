// An agent's mascot (G40.2, study G40 section 3.6). The drawing is the server's own SVG, made by
// `@redgiant/mascot` (the same function the page uses), so faces, colours and proportions are
// identical by construction. Always alive: the app cuts the drawing into layers once
// (`splitMascotSvg`) and moves them with the library's motion table on one shared clock
// (`MascotClock`), each mascot with its own rhythm; nothing is redrawn, only transforms and
// opacity change. Until the SVG arrives (or without a server) it paints the spec's body outline.
// With «Reduce motion» (the system's or the app's) nothing moves: the state's sign stays.
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:path_drawing/path_drawing.dart';

import '../api/types.dart';
import 'clock.dart';
import 'mascot_source.dart';
import 'mascot_sprites.dart';
import 'motion.dart';
import 'rhythm.dart';
import 'subagent_sign.dart';
import 'svg_layers.dart';

Color hexColor(String hex) {
  final h = hex.replaceFirst('#', '');
  final v = int.tryParse(h.length == 3 ? h.split('').map((c) => '$c$c').join() : h, radix: 16);
  return Color(0xFF000000 | (v ?? 0x888888));
}

/// The rhythm in the drawing; from an older server (none in it), the app's own from the seed (or
/// the agent's id), so the mascots never all move with the same zero.
List<double> rhythmFor(MascotLayers layers, {String? seed, String? agentId}) {
  if (layers.rhythm.isNotEmpty) return layers.rhythm;
  return rhythmOf(seed != null && seed.isNotEmpty ? seed : agentId ?? '');
}

/// The drawing without the state's sign (the library draws it last: `<g class="mk …">`).
String withoutSign(String svg) {
  final at = svg.indexOf('<g class="mk');
  final end = svg.lastIndexOf('</svg>');
  return at < 0 || end < at ? svg : svg.substring(0, at) + svg.substring(end);
}

class MascotView extends StatefulWidget {
  const MascotView({
    super.key,
    this.agentId,
    this.spec,
    this.state = MascotState.idle,
    this.size = 64,
    this.label,
    this.svg,
    this.theme,
    this.animate,
    this.seconds,
    this.signs = true,
  });

  /// Whose drawing to ask the [MascotScope]'s source for.
  final String? agentId;
  final MascotSpec? spec;
  final MascotState state;
  final double size;

  /// The accessible name («Mascot of Chat, thinking»); without one it is decorative.
  final String? label;

  /// A drawing already at hand (tests, previews): the source is not asked.
  final String? svg;

  /// Default: the app's brightness.
  final MascotTheme? theme;

  /// Default: on, unless the system or the app reduces motion.
  final bool? animate;

  /// A fixed moment of the motion (tests, film strips) instead of the shared clock.
  final double? seconds;

  /// The state's sign in the corner (3.12.1: off on «Oggi»'s giants, where it would land on the
  /// other mascot of the orbit; their mood moves them instead).
  final bool signs;

  /// 16-20 px: body and eyes only, no sign; only the eyes blink (as the library draws it).
  bool get tiny => size <= 20;

  /// 21-32 px: the library's small drawing (God and the Demigod without orbit, halo and glints).
  bool get compact => !tiny && size <= 32;

  @override
  State<MascotView> createState() => _MascotViewState();
}

class _MascotViewState extends State<MascotView> {
  /// A small shift of its own when it appears (seconds, as the page's `--j`): two mascots drawn
  /// at the same moment, even twins, never move together.
  final double _shift = math.Random().nextDouble() * 2.5;
  List<double>? _ownRhythm;
  Future<String>? _future;
  String? _futureKey;
  bool _listening = false;

  MascotTheme get _theme =>
      widget.theme ??
      (Theme.of(context).brightness == Brightness.dark ? MascotTheme.dark : MascotTheme.light);

  bool get _moving {
    if (widget.seconds != null) return true;
    final reduced =
        (MediaQuery.maybeDisableAnimationsOf(context) ?? false) ||
        (MascotScope.maybeOf(context)?.reduceMotion ?? false);
    return widget.animate ?? !reduced;
  }

  // The clock only needs a listener to count this mascot as a user (it runs while some mascot
  // moves); the drawing follows it through its own ListenableBuilder, so a tick rebuilds only the
  // moving layers and never this State, the FutureBuilder or anything above.
  void _tick() {}

  /// A sub-agent has no mascot (decision of 2026-11-19): its parent, when the scope knows the
  /// agents and [MascotView.agentId] is a sub-agent; null for every other agent.
  ({MascotSpec? parent})? _subagent() {
    final id = widget.agentId;
    final find = MascotScope.maybeOf(context)?.agentOf;
    if (id == null || find == null) return null;
    final a = find(id);
    if (a == null || a.kind != AgentKind.subagent) return null;
    final p = a.parentId == null ? null : find(a.parentId!);
    return (parent: p?.kind == AgentKind.subagent ? null : p?.mascot);
  }

  void _syncClock() {
    // A sub-agent's sign keeps its own clock.
    final want =
        _moving &&
        widget.seconds == null &&
        TickerMode.valuesOf(context).enabled &&
        _subagent() == null;
    if (want && !_listening) MascotClock.instance.attach(_tick);
    if (!want && _listening) MascotClock.instance.detach(_tick);
    _listening = want;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncClock();
  }

  @override
  void didUpdateWidget(MascotView old) {
    super.didUpdateWidget(old);
    _syncClock();
  }

  @override
  void dispose() {
    if (_listening) MascotClock.instance.detach(_tick);
    super.dispose();
  }

  Future<String>? _load() {
    if (widget.svg != null) return null;
    final source = MascotScope.maybeOf(context)?.source;
    final id = widget.agentId;
    if (source == null || id == null) return null;
    // The seed too: after «Change mascot» the same agent has a new face.
    final key =
        '$id|${widget.spec?.seed}|${widget.state.name}|${_theme.name}|${widget.tiny}|${widget.compact}';
    if (key != _futureKey) {
      _futureKey = key;
      _future = source.svg(id, widget.state, _theme, tiny: widget.tiny, compact: widget.compact);
    }
    return _future;
  }

  @override
  Widget build(BuildContext context) {
    final sub = widget.svg == null ? _subagent() : null;
    if (sub != null) {
      return SubagentSign(
        parent: sub.parent,
        state: widget.state,
        size: widget.size,
        label: widget.label,
        theme: widget.theme,
        animate: widget.animate,
        seconds: widget.seconds,
      );
    }
    final s = widget.size;
    final svg = widget.svg;
    final future = _load();
    final Widget art = svg != null
        ? _drawing(svg)
        : future == null
        ? _placeholder()
        : FutureBuilder<String>(
            future: future,
            builder: (context, snap) => snap.hasData ? _drawing(snap.data!) : _placeholder(),
          );
    final box = SizedBox(width: s, height: s, child: art);
    final label = widget.label;
    return label == null
        ? ExcludeSemantics(child: box)
        : Semantics(label: label, image: true, excludeSemantics: true, child: box);
  }

  List<double> _rhythmOf(MascotLayers layers, String svg) => layers.rhythm.isNotEmpty
      ? layers.rhythm
      : _ownRhythm ??= rhythmFor(layers, seed: widget.spec?.seed, agentId: widget.agentId);

  Widget _placeholder() => CustomPaint(
    size: Size.square(widget.size),
    painter: SpecPainter(spec: widget.spec, theme: _theme, state: widget.state),
  );

  Widget _drawing(String svg) {
    final s = widget.size;
    final table = MotionTable.instance;
    // Layers even when still: flutter_svg would show a hidden group (`opacity="0"`) whose shapes
    // have their own `fill-opacity` (the sleep bubble); the layers leave hidden groups out.
    final layers = splitMascotSvg(widget.signs ? svg : withoutSign(svg), table.elements);
    // Still («Reduce motion»): the sprites, drawn only when something above repaints.
    if (!_moving) return MascotSpriteView(layers: layers, size: s);
    final rhythm = _rhythmOf(layers, svg);
    final state = widget.state;
    final tiny = widget.tiny;
    final fixed = widget.seconds;
    // A fixed moment, or not on the clock (hidden tab): drawn once.
    if (fixed != null || !_listening) {
      final t = fixed ?? MascotClock.instance.seconds + _shift;
      return RepaintBoundary(
        child: MascotLayersView(
          layers: layers,
          poses: table.poses(state, t, rhythm, tiny: tiny),
          size: s,
        ),
      );
    }
    // On the clock: the layers move at paint time, in a layer of their own. A tick builds
    // nothing (no widget, no layout) and repaints this mascot only, never the page around it.
    // Its loops are worked out once per state and rhythm, then only read on each tick (p3.20.4).
    final player = MotionPlayer.of(table, state, rhythm, tiny: tiny, fps: MascotClock.fps);
    final live = MascotPoses(
      clock: MascotClock.instance,
      seconds: () => MascotClock.instance.seconds + _shift,
      poses: player.at,
    );
    return RepaintBoundary(
      child: MascotSpriteView(layers: layers, size: s, live: live),
    );
  }
}

/// A mascot drawn from its layers' cached images (`MascotSprites`): one `drawImageRect` per layer,
/// moved by the poses at paint time. Until the images are ready (and when sprites are off) it is
/// the vector drawing, [MascotLayersView], which looks the same.
class MascotSpriteView extends StatefulWidget {
  const MascotSpriteView({
    super.key,
    required this.layers,
    required this.size,
    this.poses = const {},
    this.live,
  });

  final MascotLayers layers;
  final double size;
  final Map<String, MotionPose> poses;
  final MascotPoses? live;

  @override
  State<MascotSpriteView> createState() => _MascotSpriteViewState();
}

class _MascotSpriteViewState extends State<MascotSpriteView> {
  MascotSpriteSet? _set;
  MascotLayers? _for;
  int _px = 0;

  void _sync(int px) {
    if (identical(_for, widget.layers) && _px == px) return;
    _drop();
    _for = widget.layers;
    _px = px;
    final set = MascotSprites.instance.acquire(widget.layers, px);
    _set = set;
    if (!set.ready) set.addListener(_ready);
  }

  void _drop() {
    _set?.removeListener(_ready);
    _set?.release();
    _set = null;
    _for = null;
  }

  // The images came: one rebuild swaps the vector drawing for the sprites.
  void _ready() {
    if (mounted && _set?.ready == true) {
      _set!.removeListener(_ready);
      setState(() {});
    }
  }

  @override
  void dispose() {
    _drop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!MascotSprites.enabled) {
      _drop();
      return MascotLayersView(
        layers: widget.layers,
        size: widget.size,
        poses: widget.poses,
        live: widget.live,
      );
    }
    final dpr = MediaQuery.maybeDevicePixelRatioOf(context) ?? 1.0;
    _sync(math.max(1, (widget.size * dpr).round()));
    final set = _set!;
    final live = widget.live;
    if (!set.ready) {
      // While the images are being drawn (a few seconds the first time a drawing is shown) the
      // mascot stands still, as a vector picture painted once: moving it layer by layer through
      // vector redraws would take the frames the image drawing itself needs, and on a weak GPU
      // the images then never came (p3.20.3).
      return MascotLayersView(layers: widget.layers, size: widget.size, poses: widget.poses);
    }
    return MascotSpriteBox(
      layers: widget.layers,
      sprites: set,
      size: widget.size,
      poses: widget.poses,
      clock: live?.clock,
      livePoses: live == null ? null : () => live.now,
    );
  }
}

/// The poses of one mascot at the clock's moment, worked out once per tick and shared by all its
/// layers (they read them while painting).
class MascotPoses {
  MascotPoses({required this.clock, required this.seconds, required this.poses});

  final Listenable clock;
  final double Function() seconds;
  final Map<String, MotionPose> Function(double t) poses;
  double? _at;
  Map<String, MotionPose> _now = const {};

  Map<String, MotionPose> get now {
    final t = seconds();
    if (t != _at) {
      _at = t;
      _now = poses(t);
    }
    return _now;
  }
}

/// Paints [child] moved by the pose of group [el] (and its opacity), read at paint time.
class _Posed extends SingleChildRenderObjectWidget {
  const _Posed({
    required this.live,
    required this.el,
    required this.origin,
    required this.k,
    this.parent,
    this.restOpacity,
    super.child,
  });

  final MascotPoses live;
  final List<String> el;
  final Offset origin;
  final double k;
  final Matrix4? parent;

  /// Null: the opacity is not worked on (the body's wrappers).
  final double? restOpacity;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderPosed(this);

  @override
  void updateRenderObject(BuildContext context, _RenderPosed r) => r.config = this;
}

class _RenderPosed extends RenderProxyBox {
  _RenderPosed(this._c);

  _Posed _c;

  set config(_Posed c) {
    if (!identical(c.live, _c.live)) {
      if (attached) _c.live.clock.removeListener(markNeedsPaint);
      _c = c;
      if (attached) c.live.clock.addListener(markNeedsPaint);
    } else {
      _c = c;
    }
    markNeedsPaint();
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    _c.live.clock.addListener(markNeedsPaint);
  }

  @override
  void detach() {
    _c.live.clock.removeListener(markNeedsPaint);
    super.detach();
  }

  @override
  bool get alwaysNeedsCompositing => false;

  @override
  void paint(PaintingContext context, Offset offset) {
    final child = this.child;
    if (child == null) return;
    final poses = _c.live.now;
    Matrix4 m = Matrix4.identity();
    var moved = false;
    var opacity = _c.restOpacity ?? 1.0;
    // Outermost first: «core» wraps «ev», as the page's groups nest.
    for (final el in _c.el.reversed) {
      final p = poses[el];
      if (p == null) continue;
      if (_c.restOpacity != null && p.opacity != null) opacity = p.opacity!;
      if (!p.movesNothing) {
        m = m.multiplied(_screen(p, _c.origin, _c.parent, _c.k));
        moved = true;
      }
    }
    if (opacity <= 0.004) return;
    void paintMoved(PaintingContext c, Offset o) {
      if (!moved) {
        c.paintChild(child, o);
      } else {
        c.pushTransform(needsCompositing, o, m, (c2, o2) => c2.paintChild(child, o2));
      }
    }

    if (opacity >= 0.996) {
      paintMoved(context, offset);
    } else {
      context.pushOpacity(offset, (opacity.clamp(0.0, 1.0) * 255).round(), paintMoved);
    }
  }
}

/// The page's `translate rotate scale` around [origin], inside the groups' [parent] transform, in
/// screen units ([k] pixels per box unit).
Matrix4 _screen(MotionPose p, Offset origin, Matrix4? parent, double k) {
  final a = Matrix4.identity()
    ..translateByDouble(origin.dx + p.dx, origin.dy + p.dy, 0, 1)
    ..rotateZ(p.rotate * math.pi / 180)
    ..scaleByDouble(p.sx, p.sy, 1, 1)
    ..translateByDouble(-origin.dx, -origin.dy, 0, 1);
  var m = a;
  if (parent != null) {
    m = parent.clone()
      ..multiply(a)
      ..multiply(Matrix4.inverted(parent));
  }
  return Matrix4.diagonal3Values(k, k, 1)
    ..multiply(m)
    ..multiply(Matrix4.diagonal3Values(1 / k, 1 / k, 1));
}

/// The layers of one drawing in one pose ([poses] by group; none: the drawing at rest).
/// The parsed pictures are built once per drawing and size and handed back as the same widgets
/// on every frame, so a new pose moves transforms without rebuilding any SVG.
class MascotLayersView extends StatefulWidget {
  const MascotLayersView({
    super.key,
    required this.layers,
    required this.size,
    this.poses = const {},
    this.live,
  });

  final MascotLayers layers;
  final double size;
  final Map<String, MotionPose> poses;

  /// Poses read while painting, on the clock ([poses] is then ignored).
  final MascotPoses? live;

  @override
  State<MascotLayersView> createState() => _MascotLayersViewState();
}

class _MascotLayersViewState extends State<MascotLayersView> {
  MascotLayers? _for;
  double? _forSize;
  final _pictures = <int, Widget>{};

  Widget _picture(int i, MascotLayer l) {
    if (!identical(_for, widget.layers) || _forSize != widget.size) {
      _for = widget.layers;
      _forSize = widget.size;
      _pictures.clear();
    }
    return _pictures[i] ??= SvgPicture.string(
      l.svg,
      width: widget.size,
      height: widget.size,
      allowDrawingOutsideViewBox: true,
      // The mascot's name (or nothing) is said once, outside the drawing: no semantics per layer.
      excludeFromSemantics: true,
    );
  }

  @override
  Widget build(BuildContext context) {
    final layers = widget.layers;
    final size = widget.size;
    final poses = widget.poses;
    final k = size / 100;
    final live = widget.live;
    final inner = <Widget>[];
    final children = <Widget>[];
    var coreAt = -1;
    for (final (i, l) in layers.layers.indexed) {
      final w = live != null ? _posedLayer(i, l, k, live) : _layer(i, l, k, poses);
      if (w == null) continue;
      if (l.inCore) {
        if (coreAt < 0) coreAt = children.length;
        inner.add(w);
      } else {
        children.add(w);
      }
    }
    if (coreAt >= 0) {
      Widget core = Stack(alignment: Alignment.topLeft, clipBehavior: Clip.none, children: inner);
      final o = layers.coreOrigin;
      if (live != null) {
        core = _Posed(live: live, el: const ['ev', 'core'], origin: o, k: k, child: core);
      } else {
        for (final el in const ['ev', 'core']) {
          final p = poses[el];
          if (p != null && !p.movesNothing) core = _moved(core, p, o, null, k);
        }
      }
      children.insert(coreAt, core);
    }
    return SizedBox(
      width: size,
      height: size,
      child: Stack(alignment: Alignment.topLeft, clipBehavior: Clip.none, children: children),
    );
  }

  Widget _posedLayer(int i, MascotLayer l, double k, MascotPoses live) => _Posed(
    live: live,
    el: l.el == null ? const [] : [l.el!],
    origin: l.origin,
    parent: l.parent,
    restOpacity: l.restOpacity,
    k: k,
    child: _picture(i, l),
  );

  Widget? _layer(int i, MascotLayer l, double k, Map<String, MotionPose> poses) {
    final p = l.el == null ? null : poses[l.el];
    final opacity = p?.opacity ?? l.restOpacity;
    if (opacity <= 0.004) return null;
    Widget w = _picture(i, l);
    if (p != null && !p.movesNothing) w = _moved(w, p, l.origin, l.parent, k);
    if (opacity < 0.996) w = Opacity(opacity: opacity.clamp(0.0, 1.0), child: w);
    return w;
  }

  /// The page's `translate rotate scale` around [origin], inside the groups' [parent] transform.
  static Widget _moved(Widget child, MotionPose p, Offset origin, Matrix4? parent, double k) =>
      Transform(transform: _screen(p, origin, parent, k), child: child);
}

/// The spec's own drawing: the body outline in its colours (the shape and hue of the face), shown
/// while the full drawing loads or when there is none.
class SpecPainter extends CustomPainter {
  SpecPainter({required this.spec, required this.theme, required this.state});

  final MascotSpec? spec;
  final MascotTheme theme;
  final MascotState state;

  @override
  void paint(Canvas canvas, Size size) {
    final s = spec;
    canvas.save();
    canvas.scale(size.width / 100, size.height / 100);
    if (s == null || s.bodyPath.isEmpty) {
      canvas.drawCircle(
        const Offset(50, 60),
        28,
        Paint()..color = const Color(0xFF8F96A3).withValues(alpha: .35),
      );
      canvas.restore();
      return;
    }
    final c = s.colorsFor(theme);
    if (s.kind == AgentKind.subagent) {
      canvas.translate(10, 18);
      canvas.scale(.8);
    }
    final path = parseSvgPathData(s.bodyPath);
    canvas.drawPath(
      path,
      Paint()..color = hexColor(state == MascotState.error ? c.blocked : c.body),
    );
    canvas.drawPath(
      path,
      Paint()
        ..color = hexColor(c.line)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.6
        ..strokeJoin = ui.StrokeJoin.round,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(SpecPainter old) =>
      old.spec != spec || old.theme != theme || old.state != state;
}
