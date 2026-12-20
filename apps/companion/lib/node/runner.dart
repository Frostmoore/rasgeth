// One node link kept alive: dials, serves, and dials again with a growing wait (1, 2, 5, 10, 30 s)
// when it drops. It says where it is (connected, not connected, error) for Settings.
import 'dart:async';

import 'package:flutter/foundation.dart';

import '../api/setup_channel.dart';
import 'link_channel.dart';
import 'responder.dart';

enum NodeLinkPhase { off, connecting, linked, error }

class NodeLinkState {
  const NodeLinkState(this.phase, [this.message]);

  final NodeLinkPhase phase;

  /// Why, for an error (English, from the link; the screen has its own words).
  final String? message;

  @override
  bool operator ==(Object other) =>
      other is NodeLinkState && other.phase == phase && other.message == message;

  @override
  int get hashCode => Object.hash(phase, message);
}

const List<Duration> kReconnectDelays = [
  Duration(seconds: 1),
  Duration(seconds: 2),
  Duration(seconds: 5),
  Duration(seconds: 10),
  Duration(seconds: 30),
];

class NodeRunner {
  NodeRunner({
    required this.dial,
    required this.responder,
    this.delays = kReconnectDelays,
    this.stableAfter = const Duration(seconds: 10),
    this.onRefused,
  });

  /// Opens the link (pairing first when needed); throws [SetupChannelException] or anything else.
  final Future<LinkChannel> Function() dial;
  final NodeResponder responder;
  final List<Duration> delays;

  /// A link that lasted this long starts the waits over.
  final Duration stableAfter;

  /// Called when the server says it does not know this key (closed 4003): paired again next time.
  final void Function()? onRefused;

  final ValueNotifier<NodeLinkState> state = ValueNotifier(const NodeLinkState(NodeLinkPhase.off));

  bool _running = false;
  LinkChannel? _link;
  Completer<void>? _wake;

  bool get running => _running;

  void start() {
    if (_running) return;
    _running = true;
    unawaited(_loop());
  }

  Future<void> stop() async {
    _running = false;
    _wake?.complete();
    responder.stopAll();
    await _link?.close();
    _link = null;
    state.value = const NodeLinkState(NodeLinkPhase.off);
  }

  Future<void> _loop() async {
    var attempt = 0;
    while (_running) {
      state.value = const NodeLinkState(NodeLinkPhase.connecting);
      final began = DateTime.now();
      try {
        final ch = await dial();
        if (!_running) {
          await ch.close();
          break;
        }
        _link = ch;
        state.value = const NodeLinkState(NodeLinkPhase.linked);
        ch.messages.listen((m) {
          unawaited(
            responder.onMessage(m, (e) async {
              await ch.send(e.toJson());
            }),
          );
        });
        await ch.done;
        _link = null;
        if (!_running) break;
        state.value = const NodeLinkState(NodeLinkPhase.connecting);
        if (DateTime.now().difference(began) >= stableAfter) attempt = 0;
      } on SetupChannelException catch (e) {
        if (e.code == SetupChannelErrorCode.protocol) onRefused?.call();
        state.value = NodeLinkState(NodeLinkPhase.error, e.message);
      } on Object catch (e) {
        state.value = NodeLinkState(NodeLinkPhase.error, '$e');
      }
      if (!_running) break;
      final wait = delays[attempt < delays.length ? attempt : delays.length - 1];
      attempt++;
      final w = _wake = Completer<void>();
      await Future.any([Future<void>.delayed(wait), w.future]);
      _wake = null;
    }
  }
}
