// The phone's always-open link (3.17.6): a loop that keeps one long ask on the inbox of every saved
// RedGiant (`GET /api/devices/me/notices?wait=55`: the server answers the moment a notice is
// queued) and shows what comes, with the app closed. It runs inside Android's foreground service
// (`instant_service.dart`) and is plain Dart: the ask, the clock, the network and the servers
// are handed in, so the tests drive it with a fake server and a fake clock.
//
// The rules: an answer with notices, or an empty one after the wait, is followed at once by the
// next ask; an error waits 5, 10, 20, 40, then 60 seconds (and is cut short when the network
// comes back); with no network nothing is asked until it returns; an answer that comes back
// empty almost at once (an older server that does not hold the request) is not asked again for
// a while, so it is never hammered; each server has its own ask, so one that is down never delays
// the other.
import 'dart:async';

import 'push_center.dart';

typedef PollInbox = Future<InboxPoll> Function(String serverId, int waitSeconds);

class InboxLoop {
  InboxLoop({
    required this.servers,
    required this.poll,
    Future<void> Function(Duration)? sleep,
    DateTime Function()? now,
    this.online,
    this.onlineChanges,
    this.waitSeconds = 55,
  }) : _sleep = sleep ?? ((d) => Future<void>.delayed(d)),
       _now = now ?? DateTime.now;

  /// The ids of the saved RedGiants, asked again every [rescanEvery] (one added or removed joins or
  /// leaves the loop).
  final Future<List<String>> Function() servers;
  final PollInbox poll;

  /// Whether the device has a network now; null: always assumed.
  final Future<bool> Function()? online;

  /// The network coming and going (true: back).
  final Stream<bool>? onlineChanges;
  final int waitSeconds;
  final Future<void> Function(Duration) _sleep;
  final DateTime Function() _now;

  static const backoff = [5, 10, 20, 40, 60];
  static const rescanEvery = Duration(seconds: 30);

  /// An empty answer sooner than this means the server did not hold the ask.
  static const heldAtLeast = Duration(seconds: 3);
  static const notHeldPause = Duration(seconds: 15);

  final _stop = Completer<void>();
  final _back = StreamController<void>.broadcast();
  StreamSubscription<bool>? _netSub;
  var _current = <String>{};

  bool get stopped => _stop.isCompleted;

  /// Ends the loop (its asks in flight finish first).
  void stop() {
    if (!_stop.isCompleted) _stop.complete();
  }

  /// Runs until [stop].
  Future<void> run() async {
    _netSub = onlineChanges?.listen((on) {
      if (on) _back.add(null);
    });
    final running = <String, Future<void>>{};
    try {
      while (!stopped) {
        List<String> ids;
        try {
          ids = await servers();
        } on Object {
          ids = _current.toList();
        }
        _current = ids.toSet();
        for (final id in ids) {
          running[id] ??= _serve(id).whenComplete(() {
            // (a block: `remove` returns the very future this one waits for)
            running.remove(id);
          });
        }
        await _pause(rescanEvery);
      }
      await Future.wait(running.values.toList());
    } finally {
      await _netSub?.cancel();
      await _back.close();
    }
  }

  /// A pause that ends early when the loop stops (and, with [untilBack], when the network returns).
  Future<void> _pause(Duration d, {bool untilBack = false}) async {
    final wake = Completer<void>();
    final sub = untilBack
        ? _back.stream.listen((_) => wake.isCompleted ? null : wake.complete())
        : null;
    try {
      await Future.any([_sleep(d), _stop.future, wake.future]);
    } finally {
      await sub?.cancel();
    }
  }

  Future<void> _serve(String id) async {
    var failures = 0;
    while (!stopped && _current.contains(id)) {
      if (online != null && !await online!()) {
        // No network: nothing is asked until it comes back (or a minute passes and it is looked at again).
        await _pause(const Duration(seconds: 60), untilBack: true);
        continue;
      }
      final started = _now();
      InboxPoll r;
      try {
        r = await poll(id, waitSeconds);
      } on Object {
        r = const InboxPoll(ok: false);
      }
      if (stopped) return;
      if (!r.ok) {
        final s = backoff[failures < backoff.length ? failures : backoff.length - 1];
        failures++;
        await _pause(Duration(seconds: s), untilBack: true);
        continue;
      }
      failures = 0;
      if (r.items == 0 && _now().difference(started) < heldAtLeast) {
        await _pause(notHeldPause);
      }
    }
  }
}
