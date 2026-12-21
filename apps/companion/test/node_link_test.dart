// 3.19: the app as a node, end to end against a Dart stand-in for the server's /nodes listener
// (test/fake_node_server.dart, the other side of the same handshake code): the link in `link`
// mode with a pinned key, signed envelopes, `status`/`fs`/`exec`/`cancel`, replay and strangers,
// the same operation never run twice, reconnecting, and the host's switches and pairing.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/client.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/setup_channel.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/transport.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/node/envelope.dart';
import 'package:rgcompanion/node/link_channel.dart';
import 'package:rgcompanion/node/machine.dart';
import 'package:rgcompanion/node/node_host.dart';
import 'package:rgcompanion/node/ops.dart';
import 'package:rgcompanion/node/responder.dart';
import 'package:rgcompanion/node/runner.dart';

import 'fake_node_server.dart';

Future<T> until<T>(FutureOr<T?> Function() f, {int ms = 10000}) async {
  final end = DateTime.now().add(Duration(milliseconds: ms));
  while (true) {
    final v = await f();
    if (v != null && v != false) return v as T;
    if (DateTime.now().isAfter(end)) throw StateError('timed out waiting');
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }
}

class _Rig {
  _Rig(this.server, this.identity, this.home, this.responder, this.runner, this.net);

  final FakeNodeServer server;
  final DeviceIdentity identity;
  final Directory home;
  final NodeResponder responder;
  final NodeRunner runner;
  Set<String> abilities = {'exec', 'fs'};
  Map<String, Object?>? machine;
  final StreamController<void> net;

  static Future<_Rig> start({List<Duration>? delays}) async {
    final identity = (await DeviceIdentity.create()).identity;
    final server = await FakeNodeServer.start(known: {identity.fingerprint});
    final home = await Directory.systemTemp.createTemp('rg-node-link');
    final files = NodeFiles(home: home.path);
    late _Rig rig;
    final net = StreamController<void>.broadcast();
    final responder = NodeResponder(
      identity: identity,
      serverFingerprint: server.fingerprint,
      name: 'Test PC',
      files: files,
      exec: NodeExec(files: files),
      abilities: () => rig.abilities,
      machine: () async => rig.machine,
    );
    final runner = NodeRunner(
      dial: () => LinkChannel.dial(
        nodeChannelUrl(server.base),
        identity: identity,
        expect: server.fingerprint,
      ),
      responder: responder,
      delays: delays ?? const [Duration(milliseconds: 50)],
      networkChanges: net.stream,
    );
    rig = _Rig(server, identity, home, responder, runner, net);
    return rig;
  }

  Future<void> stop() async {
    await runner.stop();
    await server.close();
    await home.delete(recursive: true);
  }
}

void main() {
  late _Rig rig;
  var rigUp = false;
  late FakeLink link;

  Future<void> make({List<Duration>? delays}) async {
    rig = await _Rig.start(delays: delays);
    rigUp = true;
  }

  Future<void> up({List<Duration>? delays}) async {
    await make(delays: delays);
    final next = rig.server.nextLink();
    rig.runner.start();
    link = await next;
    await until(() => rig.runner.state.value.phase == NodeLinkPhase.linked);
  }

  tearDown(() async {
    if (!rigUp) return;
    rigUp = false;
    await rig.stop();
  });

  test('a network change closes the link and dials again at once, without the wait', () async {
    await up(delays: const [Duration(minutes: 5)]);
    final again = rig.server.nextLink();
    rig.net.add(null);
    final second = await again.timeout(const Duration(seconds: 5));
    await until(() => rig.runner.state.value.phase == NodeLinkPhase.linked);
    expect(second, isNot(same(link)));
    final r = (await second.ask('status', {}))!;
    expect(r['ok'], true);
  });

  test('the idle watchdog: touched links live, a silent one dies once', () {
    var now = DateTime(2026, 12, 21, 10);
    var dead = 0;
    final w = IdleWatchdog(
      limit: const Duration(seconds: 45),
      onDead: () => dead++,
      now: () => now,
    );
    now = now.add(const Duration(seconds: 44));
    expect(w.check(), isFalse);
    w.touch();
    now = now.add(const Duration(seconds: 44));
    expect(w.check(), isFalse);
    now = now.add(const Duration(seconds: 2));
    expect(w.check(), isTrue);
    expect(w.check(), isTrue);
    expect(dead, 1);
  });

  test('status carries the machine when the app has its facts, and none when it has not', () async {
    await up();
    var v = (await link.ask('status', {}))!['value'] as Map<String, dynamic>;
    expect(v.containsKey('machine'), isFalse);
    rig.machine = {
      'hostname': 'DESKTOP-DH869G4',
      'os': 'Windows 10 Pro 22H2',
      'ramMb': 16384,
      'disks': [
        {'mount': 'C:\\', 'totalGb': 476, 'freeGb': 120},
      ],
    };
    v = (await link.ask('status', {}))!['value'] as Map<String, dynamic>;
    expect((v['machine'] as Map)['hostname'], 'DESKTOP-DH869G4');
    expect((v['machine'] as Map)['ramMb'], 16384);
  });

  test('status: who it is, and the right «use» held by the server only', () async {
    await up();
    final r = (await link.ask('status', {}))!;
    expect(r['ok'], true);
    final v = r['value'] as Map<String, dynamic>;
    expect(v['fingerprint'], rig.identity.fingerprint);
    expect(v['relation'], 'self');
    expect(v['status'], 'online');
    final grants = v['grants'] as List;
    expect(grants, hasLength(1));
    expect(grants.single['controller'], rig.server.fingerprint);
    expect(grants.single['target'], rig.identity.fingerprint);
    expect(grants.single['rights'], ['use']);
    // The answer is signed by the app, to the server, and says which request it answers.
    final res = link.received.firstWhere((e) => e.kind == 'res');
    expect(res.from, rig.identity.fingerprint);
    expect(res.to, rig.server.fingerprint);
    expect(await envelopeSigned(res), isTrue);
  });

  test('fs and exec answer in the shapes the server expects', () async {
    await up();
    final root = (await link.ask('fs', {'sandbox': 's', 'action': 'root'}))!;
    expect(root['value'], {'root': rig.home.path});
    final w = await link.ask('fs', {'action': 'write', 'path': 'n/hello.txt', 'content': 'ciao'});
    expect(w!['ok'], true);
    expect((await link.ask('fs', {'action': 'read', 'path': 'n/hello.txt'}))!['value'], {
      'text': 'ciao',
    });
    expect((await link.ask('fs', {'action': 'exists', 'path': 'n/hello.txt'}))!['value'], {
      'value': true,
    });
    expect((await link.ask('fs', {'action': 'glob', 'pattern': '**/*.txt'}))!['value'], {
      'files': ['n/hello.txt'],
    });
    final x = (await link.ask('exec', {
      'sandbox': 's',
      'command': 'cat n/hello.txt; echo " \$((1+2))"',
      'timeoutMs': 20000,
      'approvedCritical': <String>[],
    }))!;
    expect(x['ok'], true);
    final v = x['value'] as Map<String, dynamic>;
    expect((v['stdout'] as String).trim(), 'ciao 3');
    expect(v['exitCode'], 0);
    expect(v['timedOut'], false);
    expect(v['root'], rig.home.path);
    // Failures come back as {ok:false, code, message}.
    final bad = (await link.ask('exec', {'command': 'rm -rf /'}))!;
    expect(bad['ok'], false);
    expect(bad['code'], 'refused');
    final miss = (await link.ask('fs', {'action': 'read', 'path': 'nope'}))!;
    expect(miss['code'], 'not-found');
  }, skip: Platform.isWindows);

  test('the person switched commands or files off: refused, and said', () async {
    await up();
    rig.abilities = {'fs'};
    final r = (await link.ask('exec', {'command': 'echo hi'}))!;
    expect(r['ok'], false);
    expect(r['code'], 'refused');
    expect(r['message'], contains('commands off'));
    expect((await link.ask('fs', {'action': 'root'}))!['ok'], true);
    rig.abilities = {};
    expect((await link.ask('fs', {'action': 'root'}))!['message'], contains('files off'));
  });

  test('what needs more than «use» is not served', () async {
    await up();
    for (final op in ['grant.set', 'grant.revoke', 'unpair', 'models', 'storage', 'screen']) {
      final r = (await link.ask(op, {}))!;
      expect(r['ok'], false, reason: op);
      expect(r['code'], 'forbidden', reason: op);
    }
  });

  test('replayed, stale, foreign and badly signed requests get no answer', () async {
    await up();
    // Replay: the same envelope twice is answered once.
    final e = await link.seal('status', {});
    await link.sendEnvelope(e);
    expect(await link.answerTo(e.id), isNotNull);
    await link.sendEnvelope(e);
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(link.received.where((r) => r.re == e.id), hasLength(1));
    // Stale: a stamp ten minutes old.
    final old = await link.seal(
      'status',
      {},
      now: DateTime.now().subtract(const Duration(minutes: 10)),
    );
    await link.sendEnvelope(old);
    // A stranger's key, even with a valid signature of its own.
    final stranger = (await DeviceIdentity.create()).identity;
    final other = await link.seal('status', {}, as: stranger);
    await link.sendEnvelope(other);
    // Signed by the server but changed afterwards.
    final good = await link.seal('fs', {'action': 'root'});
    final tampered = Envelope(
      id: good.id,
      from: good.from,
      fromKey: good.fromKey,
      to: good.to,
      ts: good.ts,
      kind: good.kind,
      op: good.op,
      body: {'action': 'write', 'path': 'evil.txt', 'content': 'x'},
      sig: good.sig,
    );
    await link.sendEnvelope(tampered);
    // Addressed to another machine.
    final elsewhere = await sealEnvelope(
      rig.server.identity,
      to: 'SHA256:somebodyelse',
      kind: 'req',
      op: 'status',
      body: {},
    );
    await link.sendEnvelope(elsewhere);
    await Future<void>.delayed(const Duration(milliseconds: 500));
    for (final id in [old.id, other.id, tampered.id, elsewhere.id]) {
      expect(link.received.where((r) => r.re == id), isEmpty, reason: id);
    }
    expect(File('${rig.home.path}/evil.txt').existsSync(), isFalse);
    // And the link still serves the real one.
    expect((await link.ask('status', {}))!['ok'], true);
  });

  test('the same operation id asked twice runs once; its answer comes again', () async {
    await up();
    final marker = '${rig.home.path}/count.txt';
    final a = await link.ask('exec', {'command': 'echo x >> $marker; sleep 0.3', 'opId': 'op-9'});
    final b = await link.ask('exec', {'command': 'echo x >> $marker; sleep 0.3', 'opId': 'op-9'});
    expect(a!['ok'], true);
    expect(b!['ok'], true);
    expect(File(marker).readAsLinesSync(), ['x']);
    expect(b['value'], a['value']);
  }, skip: Platform.isWindows);

  test('cancel stops a running command by its opId', () async {
    await up();
    final run = link.ask('exec', {'command': 'sleep 60', 'opId': 'long', 'timeoutMs': 120000});
    await Future<void>.delayed(const Duration(milliseconds: 500));
    final c = (await link.ask('cancel', {'target': 'long'}))!;
    expect(c['value'], {'stopped': true});
    final r = (await run.timeout(const Duration(seconds: 10)))!;
    expect(r['ok'], true);
    expect((r['value'] as Map)['exitCode'], isNull);
    // Nothing running by that name any more.
    expect((await link.ask('cancel', {'target': 'long'}))!['value'], {'stopped': false});
    expect((await link.ask('cancel', {'target': 'never-was'}))!['value'], {'stopped': false});
  }, skip: Platform.isWindows);

  test('a dropped link is dialled again, and the same key is still pinned', () async {
    await up(delays: const [Duration(milliseconds: 50), Duration(milliseconds: 100)]);
    final next = rig.server.nextLink();
    await link.close();
    link = await next;
    await until(() => rig.runner.state.value.phase == NodeLinkPhase.linked);
    expect((await link.ask('status', {}))!['ok'], true);
  });

  test('a server with another key than the pinned one is refused: nothing is sent', () async {
    await make();
    final impostor = await FakeNodeServer.start(known: {rig.identity.fingerprint});
    addTearDown(impostor.close);
    final r = NodeRunner(
      dial: () => LinkChannel.dial(
        nodeChannelUrl(impostor.base),
        identity: rig.identity,
        expect: rig.server.fingerprint,
      ),
      responder: rig.responder,
      delays: const [Duration(milliseconds: 50)],
    )..start();
    addTearDown(r.stop);
    final s = await until(() {
      final v = r.state.value;
      return v.phase == NodeLinkPhase.error ? v : null;
    });
    expect(s.message, contains('another key'));
    expect(impostor.all, isEmpty);
  });

  test('an unknown app key is turned away by the server and shows as an error', () async {
    await make();
    final stranger = (await DeviceIdentity.create()).identity;
    final r = NodeRunner(
      dial: () => LinkChannel.dial(
        nodeChannelUrl(rig.server.base),
        identity: stranger,
        expect: rig.server.fingerprint,
      ),
      responder: rig.responder,
      delays: const [Duration(milliseconds: 50)],
    )..start();
    addTearDown(r.stop);
    await until(() => r.state.value.phase == NodeLinkPhase.error ? true : null);
  });

  group('the host: switches, pairing, unpairing', () {
    late FakeNodeServer server;
    late MemoryTokenStore tokens;
    late MemoryAppPrefs prefs;
    late List<String> calls;
    late Directory home;
    late String pairedKey;
    late SavedServer saved;

    setUp(() async {
      server = await FakeNodeServer.start();
      tokens = MemoryTokenStore();
      prefs = MemoryAppPrefs();
      calls = [];
      home = await Directory.systemTemp.createTemp('rg-node-host');
      saved = SavedServer(
        id: 'srv1',
        label: 'Casa',
        address: server.base.toString(),
        fingerprint: server.fingerprint,
      );
      await tokens.write('srv1', 'rgd_token');
    });
    tearDown(() async {
      await server.close();
      await home.delete(recursive: true);
    });

    NodeHost host({DevicePlatform platform = DevicePlatform.linux}) => NodeHost(
      tokens: tokens,
      prefs: prefs,
      servers: () => [saved],
      clientFor: (s, t) => RedGiantClient(
        s.base,
        token: t,
        transport: _PairTransport(server, calls, (k) async {
          pairedKey = k;
          server.allow(await fingerprintOf(base64.decode(k)));
        }),
      ),
      platform: platform,
      deviceName: 'Rasgeth (Linux)',
      home: home.path,
      delays: const [Duration(milliseconds: 50)],
    );

    test('pairing names the machine after the computer, not «Rasgeth (Windows)»', () async {
      final h = NodeHost(
        tokens: tokens,
        prefs: prefs,
        servers: () => [saved],
        clientFor: (s, t) => RedGiantClient(
          s.base,
          token: t,
          transport: _PairTransport(server, calls, (k) async {
            server.allow(await fingerprintOf(base64.decode(k)));
          }),
        ),
        platform: DevicePlatform.windows,
        deviceName: 'Rasgeth (Windows)',
        home: home.path,
        delays: const [Duration(milliseconds: 50)],
        probe: MachineProbe(
          platform: DevicePlatform.windows,
          hostname: 'DESKTOP-DH869G4',
          run: (exe, args) async => null,
          addresses: () async => const [],
          screens: () => const [],
        ),
      );
      await h.load();
      final next = server.nextLink();
      await h.setOn(true);
      await next;
      final body = jsonDecode(_lastBody) as Map<String, dynamic>;
      expect(body['name'], 'DESKTOP-DH869G4');
      await h.stopAll();
    });

    test('rename: kept, sent to the server as the node label, used by the next pairing', () async {
      final h = NodeHost(
        tokens: tokens,
        prefs: prefs,
        servers: () => [saved],
        clientFor: (s, t) => RedGiantClient(
          s.base,
          token: t,
          transport: _PairTransport(server, calls, (k) async {
            pairedKey = k;
            server.allow(await fingerprintOf(base64.decode(k)));
          }),
        ),
        platform: DevicePlatform.linux,
        deviceName: 'Rasgeth (Linux)',
        home: home.path,
        delays: const [Duration(milliseconds: 50)],
        probe: MachineProbe(
          platform: DevicePlatform.linux,
          hostname: 'box',
          run: (exe, args) async => null,
          addresses: () async => const [],
          screens: () => const [],
        ),
      );
      await h.load();
      expect(await h.nodeName(), 'box');
      final next = server.nextLink();
      await h.setOn(true);
      await next;
      await h.rename('Studio PC');
      expect(calls.last, 'PUT /api/nodes/label Bearer rgd_token');
      final put = jsonDecode(_lastBody) as Map<String, dynamic>;
      expect(put['name'], 'Studio PC');
      expect(put['fingerprint'], await fingerprintOf(base64.decode(pairedKey)));
      expect(await prefs.get(nodeNamePref), 'Studio PC');
      expect(await h.nodeName(), 'Studio PC');
      await h.stopAll();
    });

    test('off by default: nothing is paired, nothing is dialled', () async {
      final h = host();
      await h.load();
      expect(h.switches.on, isFalse);
      await h.sync();
      expect(calls, isEmpty);
      expect(server.all, isEmpty);
      expect(h.switches.abilities, isEmpty);
    });

    test('switching on pairs (with the device token) and links; off unpairs and closes', () async {
      final h = host();
      await h.load();
      final next = server.nextLink();
      await h.setOn(true);
      final l = await next;
      expect(calls.first, 'POST /api/nodes/app Bearer rgd_token');
      final body = jsonDecode(_lastBody) as Map<String, dynamic>;
      expect(body['abilities'], ['exec', 'fs', 'screen']);
      expect(body['platform'], 'linux');
      expect(base64.decode(body['publicKey'] as String), hasLength(32));
      expect(pairedKey, body['publicKey']);
      // The key sits in the keystore, not in a file.
      expect(tokens.values['rgcompanion.token.node.identity.srv1'], isNotNull);
      await until(() => h.states['srv1']?.phase == NodeLinkPhase.linked);
      expect((await l.ask('status', {}))!['ok'], true);
      expect(prefs.values['node.on'], '1');

      // A sub-switch off: declared again, the link stays.
      await h.setFiles(false);
      await until(() => calls.where((c) => c.startsWith('POST')).length >= 2);
      expect(jsonDecode(_lastBody)['abilities'], ['exec', 'screen']);
      expect((await l.ask('fs', {'action': 'root'}))!['code'], 'refused');
      expect(l.closed, isFalse);

      // All the sub-switches off = nothing to lend: unpaired.
      await h.setScreen(false);
      await h.setExec(false);
      await until(() => calls.contains('DELETE /api/nodes/app Bearer rgd_token'));
      await until(() => l.closed);
      expect(h.states, isEmpty);

      // Commands back on (the main switch still on): pairs again, with commands only.
      await h.setExec(true);
      expect(h.switches.abilities, {'exec'});
      await h.setOn(false);
      expect(calls.last, 'DELETE /api/nodes/app Bearer rgd_token');
    });

    test('a device that is no computer, phone or tablet never starts a link', () async {
      for (final p in [DevicePlatform.other]) {
        final h = host(platform: p);
        expect(h.supported, isFalse);
        await h.load();
        await h.setOn(true);
        await h.sync();
        expect(calls, isEmpty, reason: p.name);
        expect(server.all, isEmpty, reason: p.name);
      }
    });

    test('forgetting a Rasgeth unpairs it and drops the key', () async {
      final h = host();
      await h.load();
      await h.setOn(true);
      await until(() => h.states['srv1']?.phase == NodeLinkPhase.linked);
      await h.forget(saved);
      expect(calls.last, 'DELETE /api/nodes/app Bearer rgd_token');
      expect(tokens.values['rgcompanion.token.node.identity.srv1'], isNull);
    });
  });
}

String _lastBody = '';

class _PairTransport implements Transport {
  _PairTransport(this.server, this.calls, this.onKey);

  final FakeNodeServer server;
  final List<String> calls;
  final Future<void> Function(String key) onKey;

  @override
  TransportKind get kind => TransportKind.loopback;

  @override
  bool get live => true;

  @override
  Future<ApiResponse> send(
    String method,
    String pathAndQuery, {
    Map<String, String> headers = const {},
    List<int>? body,
    Duration timeout = const Duration(seconds: 20),
  }) async {
    calls.add('$method $pathAndQuery ${headers['authorization']}');
    if (method == 'POST' || method == 'PUT') _lastBody = utf8.decode(body!);
    if (method == 'POST') {
      await onKey((jsonDecode(_lastBody) as Map<String, dynamic>)['publicKey'] as String);
    }
    Uint8List bytes(Object o) => Uint8List.fromList(utf8.encode(jsonEncode(o)));
    return ApiResponse(
      200,
      'application/json',
      bytes(
        method == 'POST'
            ? {
                'fingerprint': server.fingerprint,
                'nodeId': 'x',
                'rights': ['use'],
              }
            : {'ok': true},
      ),
    );
  }

  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}
