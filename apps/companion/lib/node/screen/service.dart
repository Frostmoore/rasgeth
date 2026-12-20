// The `screen` operation of the node protocol (packages/server/src/nodes/*): `look` answers a JPEG
// and the real size; `input` does one gesture. The person's control (ControlGuard) is checked
// before every input; `look` stays allowed even after they took control back.
import 'dart:async';
import 'dart:convert';

import '../ops.dart';
import 'driver.dart';
import 'encode.dart';
import 'guard.dart';
import 'input.dart';

class NodeScreen {
  NodeScreen({
    required this.driver,
    required this.guard,
    this.pollEvery = const Duration(milliseconds: 150),
  });

  /// Built when first needed (loading the system's libraries is not done at startup).
  final ScreenDriver Function() driver;
  final ControlGuard guard;
  final Duration pollEvery;

  ScreenDriver? _driver;
  Timer? _timer;
  Future<void> _queue = Future<void>.value();

  /// An input is being injected: the cursor moves by itself, so it is not looked at.
  bool _busy = false;

  ScreenDriver get _d {
    final made = _driver;
    if (made != null) return made;
    final d = _driver = driver();
    // A phone has no cursor: the person's touch stops the agent (same as moving the mouse).
    final Object any = d;
    if (any is PersonTouchSource) any.onPersonTouch = guard.handTouched;
    return d;
  }

  Future<Map<String, Object?>> run(Map<String, dynamic> body) async {
    switch (body['action']) {
      case 'look':
        final mw = body['maxWidth'];
        if (mw != null && (mw is! int || mw < 160 || mw > 4096)) {
          throw const NodeOpError('invalid', 'maxWidth must be a whole number from 160 to 4096');
        }
        return await _guarded(() async {
          final shot = await encodeShot(await _d.grab(), mw as int?);
          return {
            'jpegBase64': base64.encode(shot.jpeg),
            'width': shot.width,
            'height': shot.height,
          };
        });
      case 'input':
        final input = ScreenInput.parse(body['input']);
        final who = body['agent'] is String && (body['agent'] as String).trim().isNotEmpty
            ? (body['agent'] as String).trim()
            : 'Rasgeth';
        // One at a time: two gestures never interleave.
        final done = _queue.then((_) => _guarded(() => _input(input, who)));
        _queue = done.then((_) {}, onError: (Object _) {});
        return await done;
      default:
        throw const NodeOpError('invalid', 'Unknown screen action');
    }
  }

  Future<Map<String, Object?>> _guarded(Future<Map<String, Object?>> Function() f) async {
    try {
      return await f();
    } on ScreenUnavailable catch (e) {
      throw NodeOpError('refused', e.message);
    }
  }

  Future<Map<String, Object?>> _input(ScreenInput input, String who) async {
    final d = _d;
    final why = guard.beforeInput(who, await d.cursor());
    if (why != null) throw NodeOpError('refused', why);
    _watch();
    _busy = true;
    try {
      await d.input(input);
      final escape =
          input is KeyInput &&
          (input.key.toLowerCase() == 'escape' || input.key.toLowerCase() == 'esc');
      guard.afterInput(await d.cursor(), escape: escape);
    } finally {
      _busy = false;
    }
    return {'ok': true};
  }

  /// While an agent drives: the cursor and Esc are looked at a few times a second.
  void _watch() {
    if (_timer != null) return;
    _timer = Timer.periodic(pollEvery, (t) async {
      if (!guard.driving) {
        t.cancel();
        _timer = null;
        return;
      }
      if (_busy) return;
      try {
        guard.poll(await _d.cursor(), await _d.escapeDown());
      } on Object {
        // Not readable now: tried again.
      }
    });
  }

  void dispose() {
    _timer?.cancel();
    _timer = null;
  }
}
