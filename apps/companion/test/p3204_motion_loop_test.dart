// p3.20.4: the mascots move twelve times a second, and each mascot's motion is a loop worked out
// once (`MotionPlayer`) instead of computed again on every tick. The loop must show what the exact
// motion shows: at any moment its value is the exact one of a moment at most one step earlier.
import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/mascot/clock.dart';
import 'package:rgcompanion/mascot/motion.dart';
import 'package:rgcompanion/mascot/rhythm.dart';

double _prop(MotionPose? p, int i) => switch (i) {
  0 => p?.dx ?? 0,
  1 => p?.dy ?? 0,
  2 => p?.rotate ?? 0,
  3 => p?.sx ?? 1,
  4 => p?.sy ?? 1,
  _ => p?.opacity ?? 1,
};

void main() {
  final table = MotionTable.instance;

  test('the clock moves the mascots twelve times a second', () {
    expect(MascotClock.fps, 12);
    expect(MascotClock.step, closeTo(1 / 12, 1e-12));
  });

  for (final tiny in [false, true]) {
    for (final state in tiny ? [MascotState.idle] : MascotState.values) {
      test(
        '${tiny ? 'tiny' : state.name}: the loop shows the exact motion, one step late at most',
        () {
          final r = math.Random(7);
          for (final seed in ['Ada', 'Orchestratore GAIA 3', 'zz']) {
            final k = rhythmOf(seed);
            final player = MotionPlayer.of(table, state, k, tiny: tiny);
            // A step of the longest loop is a little over 1/12 s; look back a little further.
            const back = 1.6 / 12;
            for (var n = 0; n < 120; n++) {
              final t = 5 + r.nextDouble() * 400;
              final got = player.at(t);
              final exact = table.poses(state, t, k, tiny: tiny);
              expect(got.keys.toSet(), exact.keys.toSet());
              final window = [
                for (var j = 0; j <= 40; j++) table.poses(state, t - back * j / 40, k, tiny: tiny),
              ];
              for (final el in exact.keys) {
                for (var i = 0; i < 6; i++) {
                  var lo = double.infinity, hi = double.negativeInfinity;
                  for (final w in window) {
                    final v = _prop(w[el], i);
                    lo = math.min(lo, v);
                    hi = math.max(hi, v);
                  }
                  final v = _prop(got[el], i);
                  final slack = 0.05 * (hi - lo) + 1e-6;
                  expect(
                    v >= lo - slack && v <= hi + slack,
                    isTrue,
                    reason: '$seed $el prop $i at $t: $v not in [$lo, $hi]',
                  );
                }
              }
            }
          }
        },
      );
    }
  }

  test('a player is made once per state and rhythm, and a tick reads the same answer', () {
    final k = rhythmOf('Ada');
    final a = MotionPlayer.of(table, MascotState.work, k);
    expect(identical(MotionPlayer.of(table, MascotState.work, k), a), isTrue);
    expect(identical(MotionPlayer.of(table, MascotState.idle, k), a), isFalse);
    expect(identical(a.at(10), a.at(10)), isTrue);
  });
}
