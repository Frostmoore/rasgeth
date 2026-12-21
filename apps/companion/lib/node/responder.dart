// What the app answers on the node channel: checks every envelope (signed by the pinned server's
// key, addressed to this app, fresh, never seen) and serves `status`, `fs`, `exec`, `screen` and `cancel`.
//
// Who may do what is the app's own check, with the semantics of `nodeCan` (packages/hierarchy):
// the server holds the right «use» here (granted at pairing), so `status` and `cancel` ("see") and
// `fs`/`exec` ("use") are served; nothing that needs more (grants, unpair) is. What the server
// checks before sending (policy, `criticalOf`, the person's approvals) is not ported to Dart: the
// server is the person's own authority, pinned and signed. The app keeps a small hard refusal
// list (hard_refusals.dart) and the person's switches (commands, files).
import 'dart:async';

import '../api/setup_channel.dart';
import 'envelope.dart';
import 'ops.dart';
import 'screen/service.dart';

/// How long a finished operation's answer is kept: one asked again after a reconnect is not
/// run twice.
const Duration kResultsKept = Duration(minutes: 10);

class _Op {
  _Op(this.answer, this.cancel) : at = DateTime.now();

  final Future<Map<String, Object?>> answer;
  final CancelToken cancel;
  bool settled = false;
  DateTime at;
}

class NodeResponder {
  NodeResponder({
    required this.identity,
    this.serverFingerprint = '',
    required this.name,
    required this.files,
    required this.exec,
    required this.abilities,
    this.screen,
    this.machine,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now,
       guard = ReplayGuard(now: now),
       _since = (now ?? DateTime.now)();

  final DeviceIdentity identity;

  /// The only machine whose envelopes count (set once pairing says who it is, when not known).
  String serverFingerprint;

  /// This machine's name on the server (the computer's name, or the person's own for it); the
  /// person may rename it while the link is up.
  String name;
  final NodeFiles files;
  final NodeExec exec;

  /// The screen, mouse and keyboard (null where the app has none to lend).
  final NodeScreen? screen;

  /// The machine's facts for `status.machine` (null: the answer carries none).
  final Future<Map<String, Object?>?> Function()? machine;

  /// What the person switched on now: `exec`, `fs`, `screen`.
  final Set<String> Function() abilities;
  final DateTime Function() _now;
  final ReplayGuard guard;
  final DateTime _since;
  final Map<String, _Op> _ops = {};

  /// The right the server holds here, in the shape of `NodeView.grants`.
  Map<String, Object?> get _grant => {
    'id': 'app-use',
    'controller': serverFingerprint,
    'controllerName': 'server',
    'target': identity.fingerprint,
    'targetName': name,
    'rights': ['use'],
    'grantedAt': _since.toUtc().toIso8601String(),
    'grantedFrom': identity.fingerprint,
  };

  Future<Map<String, Object?>> status() async {
    Map<String, Object?>? facts;
    try {
      facts = await machine?.call();
    } on Object {
      // The facts are a courtesy: a failing probe never fails the answer.
    }
    return {
      'fingerprint': identity.fingerprint,
      'name': name,
      'relation': 'self',
      'status': 'online',
      'grants': [_grant],
      'children': <Object?>[],
      'machine': ?facts,
    };
  }

  /// A message from the link. [send] puts a signed envelope back on it. Anything that is not a
  /// fresh request, signed by the pinned server, for this app, is dropped without an answer.
  Future<void> onMessage(Object? m, Future<void> Function(Envelope) send) async {
    final env = Envelope.tryParse(m);
    if (env == null || env.kind != 'req' || env.op == null) return;
    if (env.from != serverFingerprint || env.to != identity.fingerprint) return;
    if (!await envelopeSigned(env)) return;
    if (!guard.admit(env)) return;
    Future<void> reply(Map<String, Object?> body) async => send(
      await sealEnvelope(identity, to: env.from, kind: 'res', re: env.id, body: body, now: _now()),
    );
    final op = env.op!;
    final body = env.body is Map<String, dynamic>
        ? env.body as Map<String, dynamic>
        : <String, dynamic>{};
    switch (op) {
      case 'status':
        return reply({'ok': true, 'value': await status()});
      case 'cancel':
        final r = _ops['${body['target'] ?? ''}'];
        final stop = r != null && !r.settled;
        if (stop) r.cancel.cancel();
        return reply({
          'ok': true,
          'value': {'stopped': stop},
        });
      case 'fs' || 'exec':
      case 'screen' when screen != null:
        final opId = body['opId'] is String ? body['opId'] as String : env.id;
        final now = _now();
        _ops.removeWhere((_, o) => o.settled && now.difference(o.at) > kResultsKept);
        // Asked again after a reconnect: the same operation is never run twice.
        final kept = _ops[opId] ?? _start(opId, op, body);
        return reply(await kept.answer);
      default:
        return reply({
          'ok': false,
          'code': 'forbidden',
          'message': '$name refused: this computer does not offer "$op" to the server',
        });
    }
  }

  _Op _start(String opId, String op, Map<String, dynamic> body) {
    final cancel = CancelToken();
    final answer = _run(op, body, cancel);
    final o = _Op(answer, cancel);
    _ops[opId] = o;
    unawaited(
      answer.whenComplete(() {
        o.settled = true;
        o.at = _now();
      }),
    );
    return o;
  }

  Future<Map<String, Object?>> _run(String op, Map<String, dynamic> body, CancelToken c) async {
    try {
      final need = op;
      if (!abilities().contains(need)) {
        throw NodeOpError(
          'refused',
          'The person switched ${switch (op) {
            'fs' => 'files',
            'screen' => 'the screen, mouse and keyboard',
            _ => 'commands',
          }} off on this computer',
        );
      }
      final value = switch (op) {
        'fs' => await files.run(body),
        'screen' => await screen!.run(body),
        _ => await exec.run(body, c),
      };
      return {'ok': true, 'value': value};
    } on NodeOpError catch (e) {
      return {'ok': false, 'code': e.code, 'message': e.message};
    } on Object catch (e) {
      return {'ok': false, 'code': 'invalid', 'message': '$e'};
    }
  }

  /// The link went away for good (the app ends): what still runs stops.
  void stopAll() {
    for (final o in _ops.values) {
      if (!o.settled) o.cancel.cancel();
    }
  }
}
