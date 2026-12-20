// 3.19 phase 2: the person keeps control. A pure state machine over a fake clock: the banner's
// states, «Ferma», the person's hand, Esc three times, «Riprendi».
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/node/screen/guard.dart';

void main() {
  late DateTime t;
  late ControlGuard g;
  late int notes;
  setUp(() {
    t = DateTime(2026, 12, 20, 12);
    g = ControlGuard(now: () => t);
    notes = 0;
    g.addListener(() => notes++);
  });
  void tick([int ms = 100]) => t = t.add(Duration(milliseconds: ms));

  test('idle until an input; the first one makes the agent the one driving', () {
    expect(g.state, ControlState.idle);
    expect(g.beforeInput('Atlas', (10, 10)), isNull);
    expect(g.driving, isTrue);
    expect(g.agent, 'Atlas');
    expect(notes, 1);
    g.afterInput((300, 200));
    expect(g.beforeInput('Atlas', (300, 200)), isNull);
    expect(notes, 1);
  });

  test('«Ferma»: further input is refused with the reason, until «Riprendi»', () {
    g.beforeInput('Rasgeth', (0, 0));
    g.stop();
    expect(g.stopped, isTrue);
    expect(g.reason, StopReason.person);
    expect(g.beforeInput('Rasgeth', (0, 0)), kTookBack);
    expect(g.beforeInput('Rasgeth', (0, 0)), kTookBack);
    g.resume();
    expect(g.state, ControlState.idle);
    expect(g.beforeInput('Rasgeth', (0, 0)), isNull);
    expect(g.driving, isTrue);
  });

  test('the person moving the mouse stops it, a pixel or two of rounding does not', () {
    g.beforeInput('Rasgeth', (100, 100));
    g.afterInput((500, 400));
    g.poll((502, 399), false);
    expect(g.driving, isTrue);
    g.poll((560, 400), false);
    expect(g.stopped, isTrue);
    expect(g.reason, StopReason.hand);
    // Found out at the next input too, when polling did not catch it.
    g.resume();
    g.beforeInput('Rasgeth', (500, 400));
    g.afterInput((500, 400));
    expect(g.beforeInput('Rasgeth', (900, 10)), kTookBack);
    expect(g.reason, StopReason.hand);
  });

  test('the cursor not being readable is not the person moving it', () {
    g.beforeInput('Rasgeth', (1, 1));
    g.afterInput(null);
    g.poll(null, false);
    expect(g.driving, isTrue);
  });

  test('Esc three times within two seconds stops; slow presses and holding do not', () {
    g.beforeInput('Rasgeth', (1, 1));
    void press() {
      g.poll((1, 1), true);
      tick(80);
      g.poll((1, 1), false);
      tick(80);
    }

    press();
    press();
    expect(g.driving, isTrue);
    press();
    expect(g.stopped, isTrue);
    expect(g.reason, StopReason.escape);

    g.resume();
    g.beforeInput('Rasgeth', (1, 1));
    // Held down: one press.
    for (var i = 0; i < 10; i++) {
      g.poll((1, 1), true);
      tick();
    }
    expect(g.driving, isTrue);
    g.poll((1, 1), false);
    tick(2500);
    // Two presses, a long pause, one: not three in two seconds.
    press();
    press();
    tick(2500);
    g.beforeInput('Rasgeth', (1, 1));
    press();
    expect(g.driving, isTrue);
  });

  test('an Escape the agent pressed itself does not count', () {
    g.beforeInput('Rasgeth', (1, 1));
    for (var i = 0; i < 3; i++) {
      g.afterInput((1, 1), escape: true);
      g.poll((1, 1), true);
      tick(100);
      g.poll((1, 1), false);
      tick(100);
    }
    expect(g.driving, isTrue);
  });

  test('quiet for a while: the agent no longer counts as driving; a stop stays', () {
    g.beforeInput('Rasgeth', (1, 1));
    tick(7000);
    g.poll((1, 1), false);
    expect(g.driving, isTrue);
    tick(2000);
    g.poll((1, 1), false);
    expect(g.state, ControlState.idle);
    // Idle: the person's hand is no stop, the next input starts again where the cursor is.
    expect(g.beforeInput('Rasgeth', (900, 900)), isNull);
    g.stop();
    tick(60000);
    g.poll((1, 1), false);
    expect(g.stopped, isTrue);
  });

  test('stopping twice or resuming when not stopped changes nothing', () {
    g.resume();
    expect(notes, 0);
    g.beforeInput('Rasgeth', (1, 1));
    g.stop();
    final n = notes;
    g.stop();
    expect(notes, n);
  });
}
