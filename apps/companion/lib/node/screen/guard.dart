// The person keeps control: while an agent drives the mouse and keyboard, this says so (the
// banner), and stops it when the person presses «Ferma», moves the mouse themselves, or presses
// Esc three times. A pure state machine over a clock and what the driver reads (the cursor and the
// Esc key); once stopped, further input is refused until the person resumes.
import 'package:flutter/foundation.dart';

enum ControlState { idle, driving, stopped }

enum StopReason { person, hand, escape }

/// What the agent is told when input is refused.
const String kTookBack =
    'the person took back control of this computer: no more input until they resume it';

class ControlGuard extends ChangeNotifier {
  ControlGuard({
    DateTime Function()? now,
    this.quiet = const Duration(seconds: 8),
    this.tolerance = 4,
    this.escTaps = 3,
    this.escWindow = const Duration(seconds: 2),
  }) : _now = now ?? DateTime.now;

  final DateTime Function() _now;

  /// After this long without input an agent no longer counts as driving (the banner goes).
  final Duration quiet;

  /// Pixels the cursor may differ from where the app left it before it counts as the person's hand.
  final int tolerance;
  final int escTaps;
  final Duration escWindow;

  ControlState state = ControlState.idle;
  StopReason? reason;

  /// Who is using the computer, for the banner.
  String agent = 'Rasgeth';

  (int, int)? _last;
  DateTime? _lastInput;
  bool _escWas = false;
  DateTime? _ignoreEscUntil;
  final List<DateTime> _taps = [];

  bool get driving => state == ControlState.driving;
  bool get stopped => state == ControlState.stopped;

  bool _moved((int, int)? cursor) {
    final l = _last;
    if (l == null || cursor == null) return false;
    return (cursor.$1 - l.$1).abs() > tolerance || (cursor.$2 - l.$2).abs() > tolerance;
  }

  /// Before an input is injected. Null when it may go ahead; else why not (said to the agent).
  String? beforeInput(String agentName, (int, int)? cursor) {
    if (stopped) return kTookBack;
    if (driving && _moved(cursor)) {
      _stop(StopReason.hand);
      return kTookBack;
    }
    final changed = state != ControlState.driving || agent != agentName;
    state = ControlState.driving;
    agent = agentName;
    _lastInput = _now();
    _last ??= cursor;
    _taps.clear();
    if (changed) notifyListeners();
    return null;
  }

  /// After it was injected: where the cursor is now is where the app left it. An Escape the
  /// agent pressed itself is not the person's.
  void afterInput((int, int)? cursor, {bool escape = false}) {
    _last = cursor ?? _last;
    _lastInput = _now();
    if (escape) _ignoreEscUntil = _now().add(const Duration(milliseconds: 600));
  }

  /// Looked at now and then (a few times a second) while an agent drives.
  void poll((int, int)? cursor, bool escDown) {
    if (!driving) return;
    final t = _now();
    if (_moved(cursor)) return _stop(StopReason.hand);
    final ignored = _ignoreEscUntil != null && t.isBefore(_ignoreEscUntil!);
    if (escDown && !_escWas && !ignored) {
      _taps.add(t);
      _taps.removeWhere((x) => t.difference(x) > escWindow);
      if (_taps.length >= escTaps) return _stop(StopReason.escape);
    }
    _escWas = escDown;
    final li = _lastInput;
    if (li != null && t.difference(li) > quiet) {
      state = ControlState.idle;
      _last = null;
      notifyListeners();
    }
  }

  /// The person touched the phone's screen (no cursor there to compare): same as their hand on the mouse.
  void handTouched() {
    if (driving) _stop(StopReason.hand);
  }

  /// «Ferma».
  void stop() => _stop(StopReason.person);

  void _stop(StopReason r) {
    if (stopped) return;
    state = ControlState.stopped;
    reason = r;
    _last = null;
    _taps.clear();
    notifyListeners();
  }

  /// «Riprendi», or the switch turned on again.
  void resume() {
    if (!stopped) return;
    state = ControlState.idle;
    reason = null;
    _last = null;
    _escWas = false;
    notifyListeners();
  }
}
