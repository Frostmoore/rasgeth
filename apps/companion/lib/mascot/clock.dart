// One clock for every mascot on screen (as the page's CSS animations share the page's clock): a
// single timer, twelve updates a second, running only while some mascot moves and the app is in
// front. Each mascot reads the same seconds and applies its own rhythm.
//
// A timer, not a ticker (p3.20.4): a ticker asks for a frame on every vsync even when it moves
// nothing, and on a weak laptop those empty frames alone kept the CPU busy.
import 'dart:async';

import 'package:flutter/widgets.dart';

class MascotClock extends ChangeNotifier with WidgetsBindingObserver {
  MascotClock._();

  static final MascotClock instance = MascotClock._();

  /// How many times a second the mascots move: a mascot is not a game, 10-15 frames are plenty
  /// (the person's decision, 2026-12-24); more only burnt a weak laptop's CPU.
  static const fps = 12;
  static const step = 1 / fps;

  Timer? _timer;
  bool _observing = false;
  bool _foreground = true;
  int _users = 0;
  double _seconds = 0;

  /// Seconds since the clock first ran (it stands still while paused).
  double get seconds => _seconds;

  bool get running => _timer?.isActive ?? false;

  void attach(VoidCallback listener) {
    addListener(listener);
    _users++;
    if (!_observing) {
      _observing = true;
      WidgetsBinding.instance.addObserver(this);
      final s = WidgetsBinding.instance.lifecycleState;
      _foreground = s == null || s == AppLifecycleState.resumed;
    }
    _sync();
  }

  void detach(VoidCallback listener) {
    removeListener(listener);
    _users--;
    _sync();
  }

  void _sync() {
    final want = _users > 0 && _foreground;
    if (want && !running) {
      _timer = Timer.periodic(const Duration(microseconds: 1000000 ~/ fps), (_) => _tick());
    } else if (!want && running) {
      _timer!.cancel();
      _timer = null;
    }
  }

  // One step per tick: a late tick moves on one step, it never skips (the motion is slow).
  void _tick() {
    _seconds += step;
    notifyListeners();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _sync();
  }
}
