// The mascots' motion: the library's table (`MASCOT_MOTION` in `@redgiant/mascot`, embedded in
// motion_table.g.dart), the same one the page's CSS is made from, played on the drawing's layers.
// Only transforms (translate, rotate, scale around each group's turning point) and opacity move.
// Every mascot has its own rhythm: the sixteen `--k` numbers on the SVG's root pick each track's
// period and phase, exactly as the page's `calc()` does.
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/animation.dart';

import '../api/types.dart';
import 'motion_table.g.dart';
import 'rhythm.dart';

/// One keyframe: when (0..1) and the value (x and y; rotate and opacity use x).
typedef MotionFrame = ({double at, double x, double y});

enum MotionProp { translate, rotate, scale, opacity }

class MotionTrack {
  MotionTrack._({
    required this.el,
    required this.prop,
    required this.durMin,
    required this.durMax,
    required this.dk,
    required this.pk,
    required this.phase,
    required this.curve,
    required this.frames,
    this.rareEv,
    this.gapMin = 0,
    this.gapMax = 0,
  });

  factory MotionTrack.fromJson(Map<String, dynamic> j) {
    final dur = j['dur'];
    final (lo, hi) = dur is List
        ? ((dur[0] as num).toDouble(), (dur[1] as num).toDouble())
        : ((dur as num).toDouble(), dur.toDouble());
    final rare = j['rare'] as Map<String, dynamic>?;
    final gap = rare?['gap'] as List<dynamic>?;
    return MotionTrack._(
      rareEv: rare?['ev'] as String?,
      gapMin: (gap?[0] as num?)?.toDouble() ?? 0,
      gapMax: (gap?[1] as num?)?.toDouble() ?? 0,
      el: j['el'] as String,
      prop: MotionProp.values.byName(j['prop'] as String),
      durMin: lo,
      durMax: hi,
      dk: (j['dk'] as num?)?.toInt(),
      pk: (j['pk'] as num?)?.toInt(),
      phase: (j['phase'] as num?)?.toDouble() ?? 0,
      curve: _curves[j['ease'] as String? ?? 'ease-in-out'] ?? Curves.easeInOut,
      frames: [
        for (final f in (j['frames'] as List).cast<List<dynamic>>())
          switch (f[1]) {
            final List<dynamic> v => (
              at: (f[0] as num).toDouble(),
              x: (v[0] as num).toDouble(),
              y: (v[1] as num).toDouble(),
            ),
            final num v => (at: (f[0] as num).toDouble(), x: v.toDouble(), y: v.toDouble()),
            _ => throw FormatException('bad frame $f'),
          },
      ],
    );
  }

  /// The CSS timing functions, the same cubic curves.
  static const _curves = {
    'ease-in-out': Curves.easeInOut,
    'linear': Curves.linear,
    'ease-out': Curves.easeOut,
    'ease-in': Curves.easeIn,
  };

  final String el;
  final MotionProp prop;
  final double durMin;
  final double durMax;
  final int? dk;
  final int? pk;
  final double phase;
  final Curve curve;
  final List<MotionFrame> frames;

  /// A rare event (its name; null for the tracks that loop): it lasts [durMin] and comes back
  /// after [gapMin]..[gapMax] seconds, a different gap every time and per mascot.
  final String? rareEv;
  final double gapMin;
  final double gapMax;

  bool get isRare => rareEv != null;

  /// When this rare event starts between [from] and [to] (the library's `rareStarts`).
  List<double> starts(List<double> k, double from, double to) =>
      isRare ? rareStarts(rareEv!, gapMin, gapMax, pk, k, from, to) : const [];

  /// Where the rare event is at [seconds] (0..1), or null while it rests.
  double? rareProgress(double seconds, List<double> k) {
    for (final s in starts(k, seconds - durMin, seconds + 1e-9)) {
      if (seconds >= s && seconds < s + durMin) return (seconds - s) / durMin;
    }
    return null;
  }

  double duration(List<double> k) => durMin + (durMax - durMin) * _k(k, dk);

  /// Where the cycle is at [seconds] (0..1), as CSS with the delay `-dur * (k[pk] + phase)`.
  double progress(double seconds, List<double> k) {
    final p = seconds / duration(k) + _k(k, pk) + phase;
    return p - p.floorToDouble();
  }

  /// The value at [seconds]: the frames around the cycle's position, eased between them.
  ({double x, double y}) valueAt(double seconds, List<double> k) {
    if (isRare) {
      final p = rareProgress(seconds, k);
      if (p == null) return (x: frames.first.x, y: frames.first.y);
      return valueAtProgress(p);
    }
    return valueAtProgress(progress(seconds, k));
  }

  ({double x, double y}) valueAtProgress(double p) {
    for (var i = 1; i < frames.length; i++) {
      final a = frames[i - 1];
      final b = frames[i];
      if (p <= b.at) {
        final t = b.at == a.at ? 1.0 : ((p - a.at) / (b.at - a.at)).clamp(0.0, 1.0);
        final e = curve.transform(t);
        return (x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e);
      }
    }
    final last = frames.last;
    return (x: last.x, y: last.y);
  }

  static double _k(List<double> k, int? i) => i == null || i >= k.length ? 0 : k[i];
}

/// How one group stands at a moment: the page's `translate`, `rotate`, `scale` and `opacity`.
class MotionPose {
  const MotionPose({
    this.dx = 0,
    this.dy = 0,
    this.rotate = 0,
    this.sx = 1,
    this.sy = 1,
    this.opacity,
  });

  /// Box units (100 = the mascot's height).
  final double dx;
  final double dy;

  /// Degrees.
  final double rotate;
  final double sx;
  final double sy;

  /// Null: the drawing's own (the group's `opacity` attribute).
  final double? opacity;

  static const rest = MotionPose();

  bool get movesNothing => dx == 0 && dy == 0 && rotate == 0 && sx == 1 && sy == 1;
}

class MotionTable {
  MotionTable._(this.elements, this.states, this.tiny);

  factory MotionTable.parse(String json) {
    final j = jsonDecode(json) as Map<String, dynamic>;
    List<MotionTrack> list(Object? l) => [
      for (final t in (l as List).cast<Map<String, dynamic>>()) MotionTrack.fromJson(t),
    ];
    final states = j['states'] as Map<String, dynamic>;
    return MotionTable._((j['elements'] as List).cast<String>().toSet(), {
      for (final s in MascotState.values) s: list(states[s.name]),
    }, list(j['tiny']));
  }

  static final MotionTable instance = MotionTable.parse(mascotMotionJson);

  /// Every group that moves (the app cuts these out as layers).
  final Set<String> elements;
  final Map<MascotState, List<MotionTrack>> states;
  final List<MotionTrack> tiny;

  /// Every moving group's pose at [seconds], for a mascot of rhythm [k].
  Map<String, MotionPose> poses(
    MascotState state,
    double seconds,
    List<double> k, {
    bool tiny = false,
  }) {
    final acc = <String, Map<MotionProp, ({double x, double y})>>{};
    for (final t in tiny ? this.tiny : states[state]!) {
      (acc[t.el] ??= {})[t.prop] = t.valueAt(seconds, k);
    }
    return {
      for (final MapEntry(key: el, value: v) in acc.entries)
        el: MotionPose(
          dx: v[MotionProp.translate]?.x ?? 0,
          dy: v[MotionProp.translate]?.y ?? 0,
          rotate: v[MotionProp.rotate]?.x ?? 0,
          sx: v[MotionProp.scale]?.x ?? 1,
          sy: v[MotionProp.scale]?.y ?? 1,
          opacity: v[MotionProp.opacity]?.x,
        ),
    };
  }
}

/// One track of one mascot as a loop worked out once (p3.20.4): its cycle sampled [fps] times a
/// second when it is first played, then only read back. A rare event keeps its next starts for a
/// minute instead of hashing them again on every tick.
class _Loop {
  _Loop(this.track, this.k, int fps) {
    final t = track;
    dur = t.isRare ? t.durMin : t.duration(k);
    offset = t.isRare ? 0 : MotionTrack._k(k, t.pk) + t.phase;
    n = math.max(2, (dur * fps).round());
    xs = Float64List(n);
    ys = Float64List(n);
    for (var i = 0; i < n; i++) {
      final v = t.valueAtProgress(i / n);
      xs[i] = v.x;
      ys[i] = v.y;
    }
  }

  final MotionTrack track;
  final List<double> k;
  late final double dur;
  late final double offset;
  late final int n;
  late final Float64List xs;
  late final Float64List ys;

  /// The rare event's starts known for [_from]..[_from] + [_window] seconds.
  static const _window = 60.0;
  double _from = double.nan;
  List<double> _starts = const [];

  ({double x, double y}) _sample(double p) {
    final i = (p * n).floor().clamp(0, n - 1);
    return (x: xs[i], y: ys[i]);
  }

  ({double x, double y}) valueAt(double seconds) {
    if (!track.isRare) {
      final p = seconds / dur + offset;
      return _sample(p - p.floorToDouble());
    }
    if (!(seconds >= _from && seconds < _from + _window)) {
      _from = seconds;
      _starts = track.starts(k, seconds - dur, seconds + _window);
    }
    for (final s in _starts) {
      if (seconds >= s && seconds < s + dur) return _sample((seconds - s) / dur);
    }
    final f = track.frames.first;
    return (x: f.x, y: f.y);
  }
}

/// A mascot's motion in one state, played from loops worked out once (p3.20.4): what
/// [MotionTable.poses] computes, read from tables. It is worked out again only for another state,
/// rhythm or size (the players are kept per mascot and state).
class MotionPlayer {
  MotionPlayer._(List<MotionTrack> tracks, List<double> k, int fps) {
    // Later tracks of a group's property win, as in [MotionTable.poses].
    final byEl = <String, Map<MotionProp, _Loop>>{};
    for (final t in tracks) {
      (byEl[t.el] ??= {})[t.prop] = _Loop(t, k, fps);
    }
    _groups = [for (final e in byEl.entries) (el: e.key, loops: e.value)];
  }

  /// The player for a mascot of rhythm [k] in [state]: made once, then shared.
  factory MotionPlayer.of(
    MotionTable table,
    MascotState state,
    List<double> k, {
    bool tiny = false,
    int fps = 12,
  }) {
    final key = '${identityHashCode(table)}|${state.name}|$tiny|$fps|${k.join(',')}';
    final hit = _kept.remove(key);
    if (hit != null) return _kept[key] = hit;
    final made = MotionPlayer._(tiny ? table.tiny : table.states[state]!, k, fps);
    _kept[key] = made;
    if (_kept.length > _keep) _kept.remove(_kept.keys.first);
    return made;
  }

  /// The players last used (a page shows a few dozen mascots, each in one state at a time).
  static const _keep = 256;
  static final _kept = <String, MotionPlayer>{};

  late final List<({String el, Map<MotionProp, _Loop> loops})> _groups;
  double _at = double.nan;
  Map<String, MotionPose> _last = const {};

  /// Every moving group's pose at [seconds].
  Map<String, MotionPose> at(double seconds) {
    if (seconds == _at) return _last;
    _at = seconds;
    return _last = {for (final g in _groups) g.el: _pose(g.loops, seconds)};
  }

  static MotionPose _pose(Map<MotionProp, _Loop> l, double s) {
    final tr = l[MotionProp.translate]?.valueAt(s);
    final sc = l[MotionProp.scale]?.valueAt(s);
    return MotionPose(
      dx: tr?.x ?? 0,
      dy: tr?.y ?? 0,
      rotate: l[MotionProp.rotate]?.valueAt(s).x ?? 0,
      sx: sc?.x ?? 1,
      sy: sc?.y ?? 1,
      opacity: l[MotionProp.opacity]?.valueAt(s).x,
    );
  }
}
