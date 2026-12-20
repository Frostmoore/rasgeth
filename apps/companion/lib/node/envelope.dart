// The signed envelopes of the node channel (packages/server/src/nodes/service.ts): every request
// and answer between two machines is `{t:"env", id, from, fromKey, to, ts, kind, re?, op?, body,
// sig}`, with `sig` an ed25519 signature over
// `JSON.stringify([id, from, fromKey, to, ts, kind, re ?? null, op ?? null, body])`.
// Bodies must not carry integral doubles (`1.0`): JavaScript prints them as `1`, so the bytes
// the other side re-creates would differ. Only ints, strings, bools, lists and maps go in.
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import '../api/setup_channel.dart';

/// How far a stamp may be from now (the server's `CLOCK_SKEW_MS`).
const Duration kClockSkew = Duration(minutes: 5);

class Envelope {
  const Envelope({
    required this.id,
    required this.from,
    required this.fromKey,
    required this.to,
    required this.ts,
    required this.kind,
    this.re,
    this.op,
    this.body,
    required this.sig,
  });

  final String id;
  final String from;

  /// The sender's public key (base64 of the 32 raw bytes); its fingerprint must be [from].
  final String fromKey;
  final String to;
  final int ts;

  /// `req`, `res` or `chunk`.
  final String kind;
  final String? re;
  final String? op;
  final Object? body;
  final String sig;

  static Envelope? tryParse(Object? m) {
    if (m is! Map<String, dynamic> || m['t'] != 'env') return null;
    final ts = m['ts'];
    if (m['id'] is! String ||
        m['from'] is! String ||
        m['fromKey'] is! String ||
        m['to'] is! String ||
        ts is! num ||
        m['kind'] is! String ||
        m['sig'] is! String) {
      return null;
    }
    return Envelope(
      id: m['id'] as String,
      from: m['from'] as String,
      fromKey: m['fromKey'] as String,
      to: m['to'] as String,
      ts: ts.toInt(),
      kind: m['kind'] as String,
      re: m['re'] as String?,
      op: m['op'] as String?,
      body: m['body'],
      sig: m['sig'] as String,
    );
  }

  Map<String, Object?> toJson() => {
    't': 'env',
    'id': id,
    'from': from,
    'fromKey': fromKey,
    'to': to,
    'ts': ts,
    'kind': kind,
    if (re != null) 're': re,
    if (op != null) 'op': op,
    'body': body,
    'sig': sig,
  };

  /// The bytes both sides sign.
  Uint8List get signedBytes => envelopeBytes(
    id: id,
    from: from,
    fromKey: fromKey,
    to: to,
    ts: ts,
    kind: kind,
    re: re,
    op: op,
    body: body,
  );
}

Uint8List envelopeBytes({
  required String id,
  required String from,
  required String fromKey,
  required String to,
  required int ts,
  required String kind,
  String? re,
  String? op,
  Object? body,
}) => Uint8List.fromList(utf8.encode(jsonEncode([id, from, fromKey, to, ts, kind, re, op, body])));

String _newId() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

/// An answer (or a piece of one) to [req], signed by [identity].
Future<Envelope> sealEnvelope(
  DeviceIdentity identity, {
  required String to,
  required String kind,
  String? re,
  String? op,
  Object? body,
  DateTime? now,
}) async {
  final id = 'app-${_newId()}';
  final from = identity.fingerprint;
  final fromKey = base64.encode(identity.raw);
  final ts = (now ?? DateTime.now()).millisecondsSinceEpoch;
  final sig = await identity.sign(
    envelopeBytes(
      id: id,
      from: from,
      fromKey: fromKey,
      to: to,
      ts: ts,
      kind: kind,
      re: re,
      op: op,
      body: body,
    ),
  );
  return Envelope(
    id: id,
    from: from,
    fromKey: fromKey,
    to: to,
    ts: ts,
    kind: kind,
    re: re,
    op: op,
    body: body,
    sig: base64.encode(sig),
  );
}

/// Whether [e] is signed by the key it carries, and that key is the one it says ([Envelope.from]).
Future<bool> envelopeSigned(Envelope e) async {
  final Uint8List raw;
  final Uint8List sig;
  try {
    raw = base64.decode(e.fromKey);
    sig = base64.decode(e.sig);
  } on FormatException {
    return false;
  }
  if (raw.length != 32 || await fingerprintOf(raw) != e.from) return false;
  return verifyEd25519(raw, e.signedBytes, sig);
}

/// Replay protection: a stamp within [kClockSkew] of now, and an id seen once (kept twice the
/// skew, as the server keeps them).
class ReplayGuard {
  ReplayGuard({DateTime Function()? now}) : _now = now ?? DateTime.now;

  final DateTime Function() _now;
  final Map<String, int> _seen = {};

  /// True when [e] is fresh and new; it then counts as seen.
  bool admit(Envelope e) {
    final nowMs = _now().millisecondsSinceEpoch;
    if ((nowMs - e.ts).abs() > kClockSkew.inMilliseconds) return false;
    _seen.removeWhere((_, until) => until < nowMs);
    if (_seen.containsKey(e.id)) return false;
    _seen[e.id] = nowMs + 2 * kClockSkew.inMilliseconds;
    return true;
  }

  int get remembered => _seen.length;
}
