// 3.19: the signed envelopes of the node channel. One was made by the server's own Node code
// (fixed seed, text with quotes, accents, CJK, control characters, nested numbers): the Dart side
// must read its signature byte for byte, or no real server would ever be heard.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/setup_channel.dart';
import 'package:rgcompanion/node/envelope.dart';

const _tsEnvelope =
    r'{"t":"env","id":"11111111-2222-3333-4444-555555555555","from":"SHA256:/oEsEvOrTOasXbaaw1L5BssbEe9D+zPiUu9/9VImOIk","fromKey":"6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=","to":"SHA256:destination","ts":1766229600000,"kind":"req","op":"exec","body":{"sandbox":"s","command":"echo \"ciao\" è ü 日本\n\ttab \u0001","cwd":"x/y","timeoutMs":5000,"approvedCritical":[],"opId":"op-1","nested":{"a":1.5,"b":[1,2,null,true]}},"sig":"9teYITSFbLycI+vryTtOPmiVAvlrIzT0rjzFqHm1mDgBILDspU9evcWSQFL0IQgpzEyqeKGKjNra3T+TrntMBQ=="}';

void main() {
  test('an envelope signed by the TypeScript server verifies in Dart', () async {
    final e = Envelope.tryParse(jsonDecode(_tsEnvelope))!;
    expect(await envelopeSigned(e), isTrue);
    // Same bytes after a round trip through our own JSON.
    final again = Envelope.tryParse(jsonDecode(jsonEncode(e.toJson())))!;
    expect(await envelopeSigned(again), isTrue);
    // A changed word anywhere breaks it.
    final j = jsonDecode(_tsEnvelope) as Map<String, dynamic>;
    (j['body'] as Map<String, dynamic>)['cwd'] = 'x/z';
    expect(await envelopeSigned(Envelope.tryParse(j)!), isFalse);
  });

  test('our own envelope signs, verifies, and says who sent it', () async {
    final me = (await DeviceIdentity.create()).identity;
    final e = await sealEnvelope(
      me,
      to: 'SHA256:server',
      kind: 'res',
      re: 'abc',
      body: {
        'ok': true,
        'value': {'stdout': 'è\n', 'exitCode': 0},
      },
    );
    expect(e.from, me.fingerprint);
    expect(await envelopeSigned(e), isTrue);
    final j = e.toJson();
    expect(j['re'], 'abc');
    expect(j.containsKey('op'), isFalse);
    // The key must be the sender's: a fingerprint of another key does not pass.
    final other = (await DeviceIdentity.create()).identity;
    final forged = Envelope(
      id: e.id,
      from: other.fingerprint,
      fromKey: e.fromKey,
      to: e.to,
      ts: e.ts,
      kind: e.kind,
      re: e.re,
      body: e.body,
      sig: e.sig,
    );
    expect(await envelopeSigned(forged), isFalse);
    expect(Envelope.tryParse({'t': 'env', 'id': 1}), isNull);
  });

  test(
    'replay guard: fresh stamps only, each id once, ids forgotten after twice the skew',
    () async {
      var now = DateTime.fromMillisecondsSinceEpoch(1766229600000);
      final guard = ReplayGuard(now: () => now);
      final me = (await DeviceIdentity.create()).identity;
      Future<Envelope> at(DateTime t) =>
          sealEnvelope(me, to: 'x', kind: 'req', op: 'status', now: t);
      final a = await at(now);
      expect(guard.admit(a), isTrue);
      expect(guard.admit(a), isFalse, reason: 'the same id twice');
      expect(guard.admit(await at(now.subtract(const Duration(minutes: 6)))), isFalse);
      expect(guard.admit(await at(now.add(const Duration(minutes: 6)))), isFalse);
      expect(guard.admit(await at(now.subtract(const Duration(minutes: 4)))), isTrue);
      now = now.add(const Duration(minutes: 11));
      expect(guard.admit(await at(now)), isTrue);
      expect(guard.remembered, 1, reason: 'the old ones were forgotten');
    },
  );
}
