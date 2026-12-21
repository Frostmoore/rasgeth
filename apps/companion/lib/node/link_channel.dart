// The app's side of the node channel in `link` mode (packages/server/src/nodes/channel.ts): the
// same handshake as the setup channel (setup_channel.dart, whose primitives it reuses), dialled at
// the server's /nodes path against a pinned fingerprint, then plain JSON messages (the envelopes)
// in encrypted, ordered frames.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';

import '../api/setup_channel.dart';
import '../brand.dart';

final _x25519 = X25519();

/// `http(s)://host[:port]` as the node channel's WebSocket URL.
Uri nodeChannelUrl(Uri base) => base.replace(
  scheme: base.scheme == 'https' || base.scheme == 'wss' ? 'wss' : 'ws',
  path: '/nodes',
  query: null,
);

/// How often the WebSocket pings: a peer that stops answering (a VPN that went away, a sleeping
/// router) closes the socket from inside dart:io within two intervals, so a half-open link never
/// stays «linked».
const Duration kLinkPingInterval = Duration(seconds: 15);

/// Notices a link that went silent: [touch] on every frame received, [check] now and then; after
/// [limit] without a frame [onDead] fires once. Pure over an injectable clock (tested with a
/// fake one).
class IdleWatchdog {
  IdleWatchdog({required this.limit, required this.onDead, DateTime Function()? now})
    : _now = now ?? DateTime.now {
    _seen = _now();
  }

  final Duration limit;
  final void Function() onDead;
  final DateTime Function() _now;
  late DateTime _seen;
  bool _fired = false;

  void touch() => _seen = _now();

  /// True when the link is dead (and [onDead] has been called, once).
  bool check() {
    if (_fired) return true;
    if (_now().difference(_seen) < limit) return false;
    _fired = true;
    onDead();
    return true;
  }
}

class LinkChannel {
  LinkChannel._(this._ws, this._sendKey, this._recvKey, this.peerFingerprint, this.peerKey);

  final WebSocket _ws;
  final Uint8List _sendKey;
  final Uint8List _recvKey;

  /// The other machine's fingerprint (checked against the pinned one) and its public key.
  final String peerFingerprint;
  final Uint8List peerKey;

  int _sent = 0;
  int _received = 0;
  bool _closed = false;
  Future<void> _receiving = Future.value();
  StreamSubscription<dynamic>? _sub;
  final _messages = StreamController<Object?>();
  final _done = Completer<void>();

  /// Decrypted messages, in order. Ends when the link closes.
  Stream<Object?> get messages => _messages.stream;
  Future<void> get done => _done.future;
  bool get isOpen => !_closed;

  /// Dials [url] and runs the handshake; [expect]: the pinned fingerprint (required: nothing is
  /// sent to another key).
  static Future<LinkChannel> dial(
    Uri url, {
    required DeviceIdentity identity,
    required String expect,
    Duration timeout = const Duration(seconds: 15),
    HttpClient? httpClient,

    /// Closes the link when nothing at all arrived for this long (null: never). The server must
    /// then send something now and then (its own pings are invisible here, below the frames).
    Duration? idleLimit,
  }) async {
    WebSocket ws;
    try {
      ws = await WebSocket.connect(url.toString(), customClient: httpClient).timeout(timeout);
    } on TimeoutException {
      throw const SetupChannelException(
        SetupChannelErrorCode.timeout,
        '$kProductName did not answer in time',
      );
    } on Object catch (e) {
      throw SetupChannelException(SetupChannelErrorCode.unreachable, 'Cannot reach $url: $e');
    }
    ws.pingInterval = kLinkPingInterval;
    final inbox = StreamQueue(ws);
    try {
      final eph = await _x25519.newKeyPair();
      final ephPub = (await eph.extractPublicKey()).bytes;
      final nonce = List.generate(32, (_) => Random.secure().nextInt(256));
      ws.add(
        jsonEncode({
          't': 'hello',
          'v': kChannelVersion,
          'mode': 'link',
          'eph': base64.encode(ephPub),
          'id': base64.encode(identity.raw),
          'nonce': base64.encode(nonce),
        }),
      );
      final w = await inbox.nextJson(timeout, ws);
      if (w['t'] != 'welcome') {
        throw const SetupChannelException(
          SetupChannelErrorCode.protocol,
          'Not a $kProductName node channel',
        );
      }
      final peerRaw = _b64(w['id']);
      final peerEph = _b64(w['eph']);
      final th = await transcriptHash(
        'link',
        dEph: ephPub,
        dId: identity.raw,
        dNonce: nonce,
        lEph: peerEph,
        lId: peerRaw,
        lNonce: _b64(w['nonce']),
      );
      if (!await verifyEd25519(peerRaw, [...utf8.encode('listener'), ...th], _b64(w['sig']))) {
        throw const SetupChannelException(
          SetupChannelErrorCode.protocol,
          "$kProductName's signature is wrong",
        );
      }
      final fp = await fingerprintOf(peerRaw);
      if (fp != expect) {
        throw SetupChannelException(
          SetupChannelErrorCode.fingerprintChanged,
          '$kProductName answered with another key: another computer may be in its place',
          seen: fp,
        );
      }
      final sig = await identity.sign([...utf8.encode('dialler'), ...th]);
      ws.add(jsonEncode({'t': 'auth', 'sig': base64.encode(sig)}));
      final r = await inbox.nextJson(timeout, ws);
      if (r['t'] != 'ready') {
        throw const SetupChannelException(SetupChannelErrorCode.protocol, 'Unexpected answer');
      }
      final secret = await _x25519.sharedSecretKey(
        keyPair: eph,
        remotePublicKey: SimplePublicKey(peerEph, type: KeyPairType.x25519),
      );
      final k = await channelKeys(await secret.extractBytes(), th);
      final ch = LinkChannel._(ws, k.d2l, k.l2d, fp, peerRaw);
      ch._listen(inbox);
      if (idleLimit != null) ch._watch(idleLimit);
      return ch;
    } on Object {
      await ws.close(1000);
      rethrow;
    }
  }

  void _listen(StreamQueue inbox) {
    for (final f in inbox.rest()) {
      _take(f);
    }
    _sub = inbox.subscription
      ..onData(_take)
      ..onDone(() => unawaited(_receiving.then((_) => _shut())));
  }

  Timer? _idleTimer;
  IdleWatchdog? _idle;

  void _watch(Duration limit) {
    final w = _idle = IdleWatchdog(
      limit: limit,
      onDead: () => _fail('nothing received for $limit'),
    );
    _idleTimer = Timer.periodic(limit ~/ 3, (_) => w.check());
  }

  void _take(dynamic data) {
    _idle?.touch();
    // Frames are opened one after the other: the counters must stay in order.
    _receiving = _receiving.then((_) async {
      if (_closed) return;
      if (data is! List<int>) return _fail('a plain frame on the link');
      final m = await openFrame(_recvKey, _received, data);
      if (m == null) return _fail('a frame that does not decrypt or is out of order');
      _received++;
      if (!_messages.isClosed) _messages.add(m);
    });
  }

  void _fail(String why) {
    unawaited(_ws.close(4006, why).catchError((Object _) {}));
    _shut();
  }

  void _shut() {
    if (_closed) return;
    _closed = true;
    _idleTimer?.cancel();
    unawaited(_messages.close());
    if (!_done.isCompleted) _done.complete();
  }

  Future<void> _sending = Future.value();

  /// Encrypts and sends; false when the link is not open. Frames keep their order.
  Future<bool> send(Object? message) {
    if (_closed) return Future.value(false);
    final n = _sent++;
    final next = _sending.then((_) async {
      final frame = await sealFrame(_sendKey, n, message);
      if (_closed) return false;
      _ws.add(frame);
      return true;
    });
    _sending = next.then((_) {}, onError: (Object _) {});
    return next.catchError((Object _) => false);
  }

  Future<void> close([int code = 1000]) async {
    _shut();
    await _sub?.cancel();
    try {
      await _ws.close(code);
    } on Object {
      // Already gone.
    }
  }
}

Uint8List _b64(Object? v) {
  try {
    return base64.decode(v is String ? v : '');
  } on FormatException {
    return Uint8List(0);
  }
}
