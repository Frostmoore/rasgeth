// A stand-in for RedGiant's /nodes listener, written with the app's own handshake code (the other
// side of lib/api/setup_channel.dart): it accepts a dialler in link mode, then sends signed
// envelopes and reads the answers. The real server is covered by the TypeScript suite
// (packages/server/test/app-node.test.ts) and by test/node_golden_test.dart's TS-made envelope.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:rgcompanion/api/setup_channel.dart';
import 'package:rgcompanion/node/envelope.dart';

class FakeNodeServer {
  FakeNodeServer._(this._http, this.identity, this._known);

  final HttpServer _http;
  final DeviceIdentity identity;
  final Set<String> _known;
  final _links = StreamController<FakeLink>.broadcast();
  final List<FakeLink> all = [];

  static Future<FakeNodeServer> start({Set<String> known = const {}}) async {
    final id = (await DeviceIdentity.create()).identity;
    final http = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final s = FakeNodeServer._(http, id, {...known});
    http.listen((req) async {
      if (req.uri.path != '/nodes') {
        req.response.statusCode = 404;
        await req.response.close();
        return;
      }
      final ws = await WebSocketTransformer.upgrade(req);
      unawaited(s._handshake(ws));
    });
    return s;
  }

  int get port => _http.port;
  Uri get base => Uri.parse('http://127.0.0.1:$port');
  String get fingerprint => identity.fingerprint;

  void allow(String fp) => _known.add(fp);

  Future<FakeLink> nextLink() => _links.stream.first.timeout(const Duration(seconds: 10));

  Future<void> close() async {
    for (final l in all) {
      await l.close();
    }
    await _http.close(force: true);
  }

  Future<void> _handshake(WebSocket ws) async {
    final inbox = StreamQueue(ws);
    try {
      final hello = await inbox.nextJson(const Duration(seconds: 10), ws);
      if (hello['t'] != 'hello' || hello['mode'] != 'link') {
        await ws.close(4006);
        return;
      }
      final dId = base64.decode(hello['id'] as String);
      final dFp = await fingerprintOf(dId);
      if (!_known.contains(dFp)) {
        await ws.close(4003, 'unknown peer');
        return;
      }
      final eph = await X25519().newKeyPair();
      final ephPub = (await eph.extractPublicKey()).bytes;
      final nonce = List.generate(32, (_) => Random.secure().nextInt(256));
      final th = await transcriptHash(
        'link',
        dEph: base64.decode(hello['eph'] as String),
        dId: dId,
        dNonce: base64.decode(hello['nonce'] as String),
        lEph: ephPub,
        lId: identity.raw,
        lNonce: nonce,
      );
      final sig = await identity.sign([...utf8.encode('listener'), ...th]);
      ws.add(
        jsonEncode({
          't': 'welcome',
          'eph': base64.encode(ephPub),
          'id': base64.encode(identity.raw),
          'nonce': base64.encode(nonce),
          'sig': base64.encode(sig),
        }),
      );
      final auth = await inbox.nextJson(const Duration(seconds: 10), ws);
      if (!await verifyEd25519(dId, [
        ...utf8.encode('dialler'),
        ...th,
      ], base64.decode(auth['sig'] as String))) {
        await ws.close(4003);
        return;
      }
      ws.add(jsonEncode({'t': 'ready'}));
      final secret = await X25519().sharedSecretKey(
        keyPair: eph,
        remotePublicKey: SimplePublicKey(
          base64.decode(hello['eph'] as String),
          type: KeyPairType.x25519,
        ),
      );
      final k = await channelKeys(await secret.extractBytes(), th);
      final link = FakeLink._(ws, k.l2d, k.d2l, this, dFp);
      all.add(link);
      link._listen(inbox);
      _links.add(link);
    } on Object {
      await ws.close(4006).catchError((Object _) {});
    }
  }
}

class FakeLink {
  FakeLink._(this._ws, this._sendKey, this._recvKey, this.server, this.peer);

  final WebSocket _ws;
  final Uint8List _sendKey;
  final Uint8List _recvKey;
  final FakeNodeServer server;

  /// The app's fingerprint.
  final String peer;
  int _sent = 0;
  int _received = 0;
  Future<void> _chain = Future.value();
  final received = <Envelope>[];
  final _wake = StreamController<void>.broadcast();
  bool closed = false;

  void _listen(StreamQueue inbox) {
    void take(dynamic d) {
      _chain = _chain.then((_) async {
        final m = await openFrame(_recvKey, _received, d as List<int>);
        if (m == null) return;
        _received++;
        final e = Envelope.tryParse(m);
        if (e != null) {
          received.add(e);
          _wake.add(null);
        }
      });
    }

    inbox.rest().forEach(take);
    inbox.subscription
      ..onData(take)
      ..onDone(() {
        closed = true;
        _wake.add(null);
      });
  }

  Future<void> sendEnvelope(Envelope e) async =>
      _ws.add(await sealFrame(_sendKey, _sent++, e.toJson()));

  /// A request signed by the server, with a fresh id unless given.
  Future<Envelope> seal(
    String op,
    Map<String, Object?> body, {
    String? id,
    DateTime? now,
    DeviceIdentity? as,
  }) async {
    final who = as ?? server.identity;
    final e = await sealEnvelope(who, to: peer, kind: 'req', op: op, body: body, now: now);
    if (id == null) return e;
    final fixed = Envelope(
      id: id,
      from: e.from,
      fromKey: e.fromKey,
      to: e.to,
      ts: e.ts,
      kind: e.kind,
      op: e.op,
      body: e.body,
      sig: '',
    );
    return Envelope(
      id: id,
      from: e.from,
      fromKey: e.fromKey,
      to: e.to,
      ts: e.ts,
      kind: e.kind,
      op: e.op,
      body: e.body,
      sig: base64.encode(await who.sign(fixed.signedBytes)),
    );
  }

  /// Sends a request and waits for its answer's body (null: none within [wait]).
  Future<Map<String, dynamic>?> ask(
    String op,
    Map<String, Object?> body, {
    String? id,
    Duration wait = const Duration(seconds: 15),
  }) async {
    final e = await seal(op, body, id: id);
    await sendEnvelope(e);
    return answerTo(e.id, wait: wait);
  }

  Future<Map<String, dynamic>?> answerTo(
    String id, {
    Duration wait = const Duration(seconds: 15),
  }) async {
    final end = DateTime.now().add(wait);
    while (true) {
      for (final r in received) {
        if (r.kind == 'res' && r.re == id) return r.body as Map<String, dynamic>;
      }
      final left = end.difference(DateTime.now());
      if (left <= Duration.zero || closed) return null;
      await _wake.stream.first.timeout(left, onTimeout: () {});
    }
  }

  Future<void> close() async {
    closed = true;
    await _ws.close(1000).catchError((Object _) {});
  }
}
