// 3.19 phase 2: the `screen` operation with a fake driver: parsing the gestures, `look`, the
// person's control, the switch, and the responder's answers (signed envelope in, signed out).
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:rgcompanion/api/setup_channel.dart';
import 'package:rgcompanion/node/envelope.dart';
import 'package:rgcompanion/node/ops.dart';
import 'package:rgcompanion/node/responder.dart';
import 'package:rgcompanion/node/screen/driver.dart';
import 'package:rgcompanion/node/screen/encode.dart';
import 'package:rgcompanion/node/screen/guard.dart';
import 'package:rgcompanion/node/screen/input.dart';
import 'package:rgcompanion/node/screen/service.dart';

class FakeDriver implements ScreenDriver {
  final List<ScreenInput> done = [];
  (int, int) at = (10, 10);
  bool esc = false;
  Object? failWith;

  /// 64x32 BGRX: left half blue, right half red.
  @override
  Future<RawShot> grab() async {
    if (failWith != null) throw failWith!;
    const w = 64, h = 32;
    final b = Uint8List(w * h * 4);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        final o = (y * w + x) * 4;
        if (x < 32) {
          b[o] = 255; // B
        } else {
          b[o + 2] = 255; // R
        }
      }
    }
    return RawShot(width: w, height: h, stride: w * 4, bytes: b);
  }

  @override
  Future<void> input(ScreenInput i) async {
    if (failWith != null) throw failWith!;
    done.add(i);
    if (i is ClickInput) at = ((i.x * 1000).round(), (i.y * 1000).round());
  }

  @override
  Future<(int, int)?> cursor() async => at;

  @override
  Future<bool> escapeDown() async => esc;
}

void main() {
  late FakeDriver d;
  late ControlGuard g;
  late NodeScreen s;
  setUp(() {
    d = FakeDriver();
    g = ControlGuard();
    s = NodeScreen(driver: () => d, guard: g, pollEvery: const Duration(milliseconds: 20));
  });
  tearDown(() => s.dispose());

  Map<String, dynamic> click(double x, double y) => {
    'action': 'input',
    'input': {'kind': 'click', 'x': x, 'y': y},
  };

  group('look', () {
    test('a JPEG and the real size, scaled to maxWidth and never up', () async {
      final r = await s.run({'action': 'look', 'maxWidth': 160});
      expect(r['width'], 64);
      expect(r['height'], 32);
      final jpeg = base64.decode(r['jpegBase64'] as String);
      expect(jpeg.sublist(0, 2), [0xFF, 0xD8]);
      final back = img.decodeJpg(jpeg)!;
      expect(back.width, 64);
    });

    test('a smaller maxWidth shrinks the picture, the colours survive', () async {
      final shot = await encodeShot((await d.grab()), 160);
      expect(shot.width, 64);
      final big = Uint8List.fromList(
        List.generate(400 * 100 * 4, (i) => i % 4 == 0 ? 255 : (i % 4 == 3 ? 255 : 0)),
      );
      final small = await encodeShot(
        RawShot(width: 400, height: 100, stride: 1600, bytes: big),
        200,
      );
      expect((small.width, small.height), (400, 100));
      final back = img.decodeJpg(small.jpeg)!;
      expect((back.width, back.height), (200, 50));
      final p = back.getPixel(100, 25);
      expect(p.b, greaterThan(200)); // blue came in as B
      expect(p.r, lessThan(60));
    });

    test('allowed after the person took control back', () async {
      await s.run(click(0.5, 0.5));
      g.stop();
      expect((await s.run({'action': 'look'}))['width'], 64);
    });

    test('a refusal the person can fix comes as «refused» with its words', () async {
      d.failWith = const ScreenUnavailable('Screen Recording is not allowed');
      expect(
        () => s.run({'action': 'look'}),
        throwsA(
          isA<NodeOpError>()
              .having((e) => e.code, 'code', 'refused')
              .having((e) => e.message, 'message', contains('Screen Recording')),
        ),
      );
    });

    test('maxWidth out of range is invalid', () {
      expect(s.run({'action': 'look', 'maxWidth': 50}), throwsA(isA<NodeOpError>()));
    });
  });

  group('input', () {
    test('every gesture of the protocol is read', () async {
      final bodies = <Map<String, Object?>>[
        {'kind': 'move', 'x': 0, 'y': 1},
        {'kind': 'click', 'x': 0.25, 'y': 0.5, 'button': 'right', 'double': true},
        {
          'kind': 'drag',
          'from': {'x': 0.1, 'y': 0.2},
          'to': {'x': 0.9, 'y': 0.8},
        },
        {'kind': 'scroll', 'dx': 0, 'dy': 3},
        {'kind': 'scroll', 'x': 0.5, 'y': 0.5, 'dy': -2, 'dx': 1},
        {'kind': 'type', 'text': 'héllo\nworld'},
        {
          'kind': 'key',
          'key': 'a',
          'modifiers': ['ctrl', 'shift'],
        },
        {'kind': 'key', 'key': 'F5'},
      ];
      for (final b in bodies) {
        expect(await s.run({'action': 'input', 'input': b}), {'ok': true});
      }
      expect(d.done.map((e) => e.runtimeType.toString()), [
        'MoveInput',
        'ClickInput',
        'DragInput',
        'ScrollInput',
        'ScrollInput',
        'TypeInput',
        'KeyInput',
        'KeyInput',
      ]);
      final c = d.done[1] as ClickInput;
      expect((c.x, c.y, c.button, c.twice), (0.25, 0.5, 'right', true));
      expect((d.done[3] as ScrollInput).movesMouse, isFalse);
      expect((d.done[6] as KeyInput).modifiers, ['ctrl', 'shift']);
      expect(g.driving, isTrue);
    });

    test('bad input is invalid and never reaches the driver', () async {
      final bad = <Map<String, Object?>>[
        {'kind': 'click', 'x': 1.5, 'y': 0},
        {'kind': 'click', 'x': 0, 'y': 0, 'button': 'back'},
        {'kind': 'type', 'text': ''},
        {'kind': 'key', 'key': ' '},
        {
          'kind': 'key',
          'key': 'a',
          'modifiers': ['hyper'],
        },
        {'kind': 'scroll', 'dy': 500},
        {'kind': 'fly'},
      ];
      for (final b in bad) {
        await expectLater(
          s.run({'action': 'input', 'input': b}),
          throwsA(isA<NodeOpError>().having((e) => e.code, 'code', 'invalid')),
          reason: '$b',
        );
      }
      expect(d.done, isEmpty);
      expect(g.state, ControlState.idle);
    });

    test('the agent named in the body is the one on the banner', () async {
      await s.run({...click(0.5, 0.5), 'agent': 'Atlas'});
      expect(g.agent, 'Atlas');
    });

    test('«Ferma» : the next input answers that the person took back control', () async {
      await s.run(click(0.1, 0.1));
      g.stop();
      await expectLater(
        s.run(click(0.2, 0.2)),
        throwsA(
          isA<NodeOpError>()
              .having((e) => e.code, 'code', 'refused')
              .having((e) => e.message, 'message', contains('took back control')),
        ),
      );
      expect(d.done, hasLength(1));
      g.resume();
      await s.run(click(0.2, 0.2));
      expect(d.done, hasLength(2));
    });

    test('the person moving the mouse between two inputs stops the second', () async {
      await s.run(click(0.1, 0.1));
      d.at = (700, 700);
      await expectLater(s.run(click(0.2, 0.2)), throwsA(isA<NodeOpError>()));
      expect(g.reason, StopReason.hand);
    });

    test('the watch notices the hand and Esc three times by itself', () async {
      await s.run(click(0.1, 0.1));
      d.at = (700, 700);
      await until(() => g.stopped);
      expect(g.reason, StopReason.hand);

      g.resume();
      await s.run(click(0.3, 0.3));
      for (var i = 0; i < 3; i++) {
        d.esc = true;
        await Future<void>.delayed(const Duration(milliseconds: 60));
        d.esc = false;
        await Future<void>.delayed(const Duration(milliseconds: 60));
      }
      await until(() => g.stopped);
      expect(g.reason, StopReason.escape);
    });

    test('inputs never overlap', () async {
      final order = <String>[];
      final slow = _SlowDriver(order);
      final sv = NodeScreen(driver: () => slow, guard: ControlGuard());
      await Future.wait([sv.run(click(0.1, 0.1)), sv.run(click(0.2, 0.2))]);
      expect(order, ['start', 'end', 'start', 'end']);
      sv.dispose();
    });
  });

  group('the responder', () {
    late DeviceIdentity server, app;
    late Set<String> abilities;
    late NodeResponder r;
    late List<Envelope> sent;

    setUp(() async {
      server = (await DeviceIdentity.create()).identity;
      app = (await DeviceIdentity.create()).identity;
      abilities = {'exec', 'fs', 'screen'};
      final files = NodeFiles(home: '/tmp');
      r = NodeResponder(
        identity: app,
        serverFingerprint: server.fingerprint,
        name: 'Test PC',
        files: files,
        exec: NodeExec(files: files),
        abilities: () => abilities,
        screen: s,
      );
      sent = [];
    });

    Future<Map<String, dynamic>> ask(Map<String, Object?> body) async {
      final req = await sealEnvelope(
        server,
        to: app.fingerprint,
        kind: 'req',
        op: 'screen',
        body: body,
      );
      await r.onMessage(req.toJson(), (e) async => sent.add(e));
      expect(sent, hasLength(1));
      expect(sent.single.re, req.id);
      final res = sent.single.body as Map<String, dynamic>;
      sent.clear();
      return res;
    }

    test('look and input are answered in the shape the server reads', () async {
      final look = await ask({'action': 'look', 'maxWidth': 800});
      expect(look['ok'], isTrue);
      final v = look['value'] as Map<String, dynamic>;
      expect(v['width'], 64);
      expect(v['height'], 32);
      expect(base64.decode(v['jpegBase64'] as String).sublist(0, 2), [0xFF, 0xD8]);

      final input = await ask({
        'action': 'input',
        'input': {'kind': 'type', 'text': 'hi'},
      });
      expect(input, {
        'ok': true,
        'value': {'ok': true},
      });
      expect(d.done.single, isA<TypeInput>());
    });

    test('the switch off: refused and nothing touched', () async {
      abilities = {'exec', 'fs'};
      final res = await ask({'action': 'look'});
      expect(res['ok'], isFalse);
      expect(res['code'], 'refused');
      expect(res['message'], contains('screen'));
      expect(d.done, isEmpty);
    });

    test('took back control: input is an error, look is not', () async {
      await ask({
        'action': 'input',
        'input': {'kind': 'key', 'key': 'Enter'},
      });
      g.stop();
      final res = await ask({
        'action': 'input',
        'input': {'kind': 'key', 'key': 'Enter'},
      });
      expect(res['ok'], isFalse);
      expect(res['code'], 'refused');
      expect(res['message'], contains('took back control'));
      expect((await ask({'action': 'look'}))['ok'], isTrue);
    });

    test('no screen at all (a phone): not offered', () async {
      final files = NodeFiles(home: '/tmp');
      final none = NodeResponder(
        identity: app,
        serverFingerprint: server.fingerprint,
        name: 'Phone',
        files: files,
        exec: NodeExec(files: files),
        abilities: () => abilities,
      );
      final req = await sealEnvelope(
        server,
        to: app.fingerprint,
        kind: 'req',
        op: 'screen',
        body: {'action': 'look'},
      );
      await none.onMessage(req.toJson(), (e) async => sent.add(e));
      expect((sent.single.body as Map)['code'], 'forbidden');
    });
  });
}

class _SlowDriver extends FakeDriver {
  _SlowDriver(this.order);
  final List<String> order;

  @override
  Future<void> input(ScreenInput i) async {
    order.add('start');
    await Future<void>.delayed(const Duration(milliseconds: 40));
    order.add('end');
  }
}

Future<void> until(bool Function() f) async {
  final end = DateTime.now().add(const Duration(seconds: 5));
  while (!f()) {
    if (DateTime.now().isAfter(end)) throw StateError('timed out');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}
