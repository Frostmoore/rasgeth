// 3.19 phase 3: the app as a node on phones and tablets, the parts that do not need the system:
// Android's gesture table, the driver over a fake bridge, the abilities per platform and grants,
// iPhone's chosen-folder root, and the host's reading of what was granted. The Kotlin and Swift
// sides are small and are tried on a real phone.
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/widgets.dart' show Locale;
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/node/node_host.dart';
import 'package:rgcompanion/node/ops.dart';
import 'package:rgcompanion/node/phone/abilities.dart';
import 'package:rgcompanion/node/phone/android_gestures.dart';
import 'package:rgcompanion/node/phone/bridge.dart';
import 'package:rgcompanion/node/phone/folders.dart';
import 'package:rgcompanion/node/screen/android_driver.dart';
import 'package:rgcompanion/node/screen/driver.dart';
import 'package:rgcompanion/node/screen/guard.dart';
import 'package:rgcompanion/node/screen/input.dart';
import 'package:rgcompanion/node/screen/service.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/settings/notices_settings.dart' show isXiaomiFamily;
import 'package:rgcompanion/settings/this_device_screen.dart' show nodeErrorWords;

class FakeBridge implements PhoneBridge {
  PhoneGrants g = const PhoneGrants(allFiles: true, accessibility: true, sdk: 34);
  List<String> chosen = [];
  final List<String> log = [];
  final List<List<GestureStroke>> gestures = [];
  int tooFast = 0;
  (int, int) size = (1000, 2000);

  @override
  Future<PhoneGrants> grants() async => g;
  @override
  Future<Map<String, Object?>> machine() async => machineFacts;
  Map<String, Object?> machineFacts = {};
  @override
  Future<void> openAllFilesAccess() async => log.add('allfiles');
  @override
  Future<void> openAccessibilitySettings() async => log.add('a11y');
  @override
  Future<(int, int)> screenSize() async => size;
  @override
  Future<RawShot> screenshot() async {
    if (tooFast > 0) {
      tooFast--;
      throw const PhoneTooFast();
    }
    return RawShot(width: 2, height: 2, stride: 8, bytes: Uint8List(16), bgra: false);
  }

  @override
  Future<void> gesture(List<GestureStroke> strokes) async => gestures.add(strokes);
  @override
  Future<void> global(String name) async => log.add('global:$name');
  @override
  Future<void> typeText(String text) async => log.add('type:$text');
  @override
  Future<void> imeEnter() async => log.add('enter');
  @override
  Future<void> showOverlay({required String text, required String stop}) async =>
      log.add('overlay:$text|$stop');
  @override
  Future<void> hideOverlay() async => log.add('overlay-hide');
  @override
  void Function()? onStop;
  @override
  void Function()? onPersonTouch;
  @override
  Future<List<String>> folders() async => chosen;
  @override
  Future<String?> pickFolder() async => null;
  @override
  Future<void> removeFolder(String path) async => chosen.remove(path);
}

ScreenInput parse(Map<String, Object?> m) => ScreenInput.parse(m);

void main() {
  group('Android gesture table', () {
    GestureAction gest(Map<String, Object?> m, {int w = 1000, int h = 2000}) =>
        mapAndroidInput(parse(m), w, h) as GestureAction;

    test('click is a tap at the pixel, the last pixel for 1', () {
      final a = gest({'kind': 'click', 'x': 0.5, 'y': 1.0});
      expect(a.strokes, [
        const GestureStroke([(500, 1999)], durationMs: kTapMs),
      ]);
    });

    test('double click is two taps in one gesture', () {
      final a = gest({'kind': 'click', 'x': 0, 'y': 0, 'double': true});
      expect(a.strokes, hasLength(2));
      expect(a.strokes[0].startMs, 0);
      expect(a.strokes[1].startMs, kTapMs + kDoubleTapGapMs);
      expect(a.strokes[1].points, a.strokes[0].points);
    });

    test('right click is a long press', () {
      final a = gest({'kind': 'click', 'x': 0.1, 'y': 0.1, 'button': 'right'});
      expect(a.strokes.single.durationMs, kLongPressMs);
      expect(a.strokes.single.points, hasLength(1));
    });

    test('drag is one stroke from to', () {
      final a = gest({
        'kind': 'drag',
        'from': {'x': 0.2, 'y': 0.2},
        'to': {'x': 0.8, 'y': 0.6},
      });
      expect(a.strokes.single.points, [(200, 400), (799, 1199)]);
      expect(a.strokes.single.durationMs, kDragMs);
    });

    test('scroll down moves the finger up from the centre; right moves it left', () {
      final down = gest({'kind': 'scroll', 'dy': 3});
      final (_, y0) = down.strokes.single.points.first;
      final (_, y1) = down.strokes.single.points.last;
      expect(y0, 1000);
      expect(y1, lessThan(y0));
      final up = gest({'kind': 'scroll', 'dy': -3});
      expect(up.strokes.single.points.last.$2, greaterThan(1000));
      final right = gest({'kind': 'scroll', 'dx': 2, 'x': 0.5, 'y': 0.5});
      expect(right.strokes.single.points.last.$1, lessThan(500));
    });

    test('a huge scroll never leaves the screen or travels more than the cap', () {
      final a = gest({'kind': 'scroll', 'dy': 100, 'y': 0.9});
      final (_, y1) = a.strokes.single.points.last;
      expect(y1, greaterThanOrEqualTo(40));
      expect(a.strokes.single.points.first.$2 - y1, lessThanOrEqualTo((0.7 * 2000).round()));
    });

    test('a scroll that goes nowhere is nothing', () {
      expect(mapAndroidInput(parse({'kind': 'scroll'}), 1000, 2000), isA<NoAction>());
    });

    test('move does nothing (no pointer on a phone)', () {
      expect(mapAndroidInput(parse({'kind': 'move', 'x': 0.5, 'y': 0.5}), 1, 1), isA<NoAction>());
    });

    test('keys: back, home, recents, Enter; others and combinations are refused', () {
      for (final k in ['back', 'home', 'recents']) {
        final a = mapAndroidInput(parse({'kind': 'key', 'key': k.toUpperCase()}), 1, 1);
        expect((a as GlobalKeyAction).name, k);
      }
      expect(mapAndroidInput(parse({'kind': 'key', 'key': 'Enter'}), 1, 1), isA<EnterAction>());
      expect(
        () => mapAndroidInput(parse({'kind': 'key', 'key': 'F5'}), 1, 1),
        throwsA(isA<ScreenUnavailable>()),
      );
      expect(
        () => mapAndroidInput(
          parse({
            'kind': 'key',
            'key': 'back',
            'modifiers': ['ctrl'],
          }),
          1,
          1,
        ),
        throwsA(isA<ScreenUnavailable>()),
      );
    });

    test('type is text for the focused field', () {
      expect(
        (mapAndroidInput(parse({'kind': 'type', 'text': 'ciao'}), 1, 1) as TypeTextAction).text,
        'ciao',
      );
    });
  });

  group('the screen on a fake Android bridge', () {
    late FakeBridge b;
    late ControlGuard g;
    late NodeScreen s;
    setUp(() {
      b = FakeBridge();
      g = ControlGuard();
      s = NodeScreen(
        driver: () => AndroidScreenDriver(b, retryAfter: Duration.zero),
        guard: g,
      );
    });
    tearDown(() => s.dispose());

    Map<String, dynamic> input(Map<String, Object?> i) => {'action': 'input', 'input': i};

    test('look waits out Android\'s one-screenshot-a-second rule', () async {
      b.tooFast = 2;
      final r = await s.run({'action': 'look'});
      expect(r['width'], 2);
      b.tooFast = 5;
      await expectLater(s.run({'action': 'look'}), throwsA(isA<NodeOpError>()));
    });

    test('a tap becomes a gesture at pixels; back goes through the global key', () async {
      await s.run(input({'kind': 'click', 'x': 0.5, 'y': 0.5}));
      expect(b.gestures.single.single.points.single, (500, 1000));
      await s.run(input({'kind': 'key', 'key': 'back'}));
      await s.run(input({'kind': 'type', 'text': 'hi'}));
      expect(b.log, ['global:back', 'type:hi']);
    });

    test('the person touching the screen stops the agent; Stop does too', () async {
      await s.run(input({'kind': 'click', 'x': 0.1, 'y': 0.1}));
      expect(g.driving, isTrue);
      b.onPersonTouch!();
      expect(g.stopped, isTrue);
      await expectLater(s.run(input({'kind': 'key', 'key': 'home'})), throwsA(isA<NodeOpError>()));
      expect(b.log, isEmpty);
      // Looking stays allowed.
      expect((await s.run({'action': 'look'}))['width'], 2);
      g.resume();
      await s.run(input({'kind': 'key', 'key': 'home'}));
      expect(b.log, ['global:home']);
      g.stop();
      expect(g.stopped, isTrue);
    });

    test('a touch with no agent driving does nothing', () async {
      await s.run({'action': 'look'});
      b.onPersonTouch!();
      expect(g.state, ControlState.idle);
    });
  });

  group('abilities per platform and grants', () {
    Set<String> a(
      DevicePlatform p, {
      bool on = true,
      bool exec = true,
      bool fs = true,
      bool screen = true,
      PhoneGrants grants = PhoneGrants.none,
    }) => abilitiesFor(platform: p, on: on, exec: exec, fs: fs, screen: screen, grants: grants);

    test('computers: the switches alone', () {
      expect(a(DevicePlatform.linux), {'exec', 'fs', 'screen'});
      expect(a(DevicePlatform.windows, fs: false), {'exec', 'screen'});
      expect(a(DevicePlatform.macos, on: false), isEmpty);
    });

    test('Android: files need all-files access, the screen needs the service and Android 11', () {
      const none = PhoneGrants(sdk: 34);
      expect(a(DevicePlatform.android, grants: none), {'exec'});
      expect(a(DevicePlatform.android, grants: const PhoneGrants(allFiles: true, sdk: 34)), {
        'exec',
        'fs',
      });
      expect(
        a(
          DevicePlatform.android,
          grants: const PhoneGrants(allFiles: true, accessibility: true, sdk: 34),
        ),
        {'exec', 'fs', 'screen'},
      );
      // Service on, but Android 10: no screenshot, no screen.
      expect(a(DevicePlatform.android, grants: const PhoneGrants(accessibility: true, sdk: 29)), {
        'exec',
      });
      expect(
        a(DevicePlatform.android, exec: false, grants: const PhoneGrants(allFiles: true, sdk: 34)),
        {'fs'},
      );
      expect(a(DevicePlatform.android, on: false), isEmpty);
    });

    test('iPhone and iPad: files only', () {
      expect(a(DevicePlatform.ios), {'fs'});
      expect(a(DevicePlatform.ios, fs: false), isEmpty);
      expect(a(DevicePlatform.ios, on: false), isEmpty);
    });
  });

  group('iPhone folders are the root', () {
    late Directory docs, other;
    late FolderFiles f;
    setUp(() async {
      final t = await Directory.systemTemp.createTemp('rg-ios');
      docs = Directory('${t.path}/Documents')..createSync();
      other = Directory('${t.path}/a/Documents')..createSync(recursive: true);
      File('${docs.path}/notes.txt').writeAsStringSync('uno');
      Directory('${docs.path}/sub').createSync();
      File('${docs.path}/sub/x.md').writeAsStringSync('due');
      File('${other.path}/y.txt').writeAsStringSync('tre');
      f = FolderFiles()..setFolders([docs.path, other.path]);
    });
    tearDown(() => docs.parent.delete(recursive: true));

    test('names: the last segment, repeats numbered', () {
      expect(folderNames(['/x/Documents', '/y/Documents', '/z/']).keys, [
        'Documents',
        'Documents 2',
        'z',
      ]);
      expect(folderNames(['/']).keys, ['Folder']);
    });

    test('root is /, the top level exists and is not a file', () async {
      expect((await f.run({'action': 'root'}))['root'], '/');
      expect((await f.run({'action': 'exists', 'path': '/'}))['value'], true);
      expect((await f.run({'action': 'isFile', 'path': ''}))['value'], false);
      expect((await f.run({'action': 'exists', 'path': 'Documents/notes.txt'}))['value'], true);
    });

    test('read and write by chosen-folder name', () async {
      expect((await f.run({'action': 'read', 'path': '/Documents/notes.txt'}))['text'], 'uno');
      expect((await f.run({'action': 'read', 'path': 'Documents 2/y.txt'}))['text'], 'tre');
      await f.run({'action': 'write', 'path': 'Documents/new/z.txt', 'content': 'ok'});
      expect(File('${docs.path}/new/z.txt').readAsStringSync(), 'ok');
    });

    test('nothing leaves a chosen folder, and an unknown name says which exist', () async {
      await expectLater(
        f.run({'action': 'read', 'path': 'Documents/../../etc/passwd'}),
        throwsA(isA<NodeOpError>().having((e) => e.code, 'code', 'refused')),
      );
      await expectLater(
        f.run({'action': 'read', 'path': 'Elsewhere/a'}),
        throwsA(isA<NodeOpError>().having((e) => e.message, 'message', contains('Documents 2'))),
      );
      await expectLater(f.run({'action': 'read', 'path': '/'}), throwsA(isA<NodeOpError>()));
    });

    test('glob lists every folder under its name, or one place inside one', () async {
      expect((await f.run({'action': 'glob', 'pattern': '**/*'}))['files'], [
        'Documents 2/y.txt',
        'Documents/notes.txt',
        'Documents/sub/x.md',
      ]);
      expect(
        (await f.run({'action': 'glob', 'pattern': '*.md', 'under': 'Documents/sub'}))['files'],
        ['Documents/sub/x.md'],
      );
    });

    test('no folder chosen: said so', () async {
      await expectLater(
        FolderFiles().run({'action': 'read', 'path': 'a/b'}),
        throwsA(isA<NodeOpError>().having((e) => e.message, 'message', contains('not chosen'))),
      );
    });
  });

  group('the host on a phone', () {
    late FakeBridge b;
    late MemoryAppPrefs prefs;
    NodeHost host(DevicePlatform p) => NodeHost(
      tokens: MemoryTokenStore(),
      prefs: prefs,
      servers: () => const <SavedServer>[],
      clientFor: (s, t) => throw StateError('no network here'),
      platform: p,
      deviceName: 'Phone',
      phone: b,
    );
    setUp(() {
      b = FakeBridge();
      prefs = MemoryAppPrefs();
    });

    test('Android and iOS are supported; Android files are the shared storage', () {
      expect(host(DevicePlatform.android).supported, isTrue);
      expect(host(DevicePlatform.android).home, '/storage/emulated/0');
      expect(host(DevicePlatform.ios).supported, isTrue);
      expect(host(DevicePlatform.other).supported, isFalse);
    });

    test('abilities follow what was granted, read when the app comes back', () async {
      b.g = const PhoneGrants(sdk: 34);
      final h = host(DevicePlatform.android);
      await h.load();
      await h.setOn(true);
      expect(h.abilities, {'exec'});
      b.g = const PhoneGrants(allFiles: true, accessibility: true, sdk: 34);
      await h.refreshGrants();
      expect(h.abilities, {'exec', 'fs', 'screen'});
      await h.setScreen(false);
      expect(h.abilities, {'exec', 'fs'});
    });

    test('iOS reads the chosen folders into the file system', () async {
      b.chosen = ['/private/var/Documents', '/private/var/Photos'];
      final h = host(DevicePlatform.ios);
      await h.load();
      await h.setOn(true);
      expect(h.abilities, {'fs'});
      expect(h.folderFiles.folders.keys, ['Documents', 'Photos']);
      await h.removeFolder('Documents');
      expect(h.folderFiles.folders.keys, ['Photos']);
    });

    test('the bar over every app follows the agent driving, Stop stops it', () async {
      final h = host(DevicePlatform.android);
      h.overlayText = (a) => '$a sta usando il telefono';
      h.overlayStop = 'Ferma';
      h.guard.beforeInput('God', null);
      await Future<void>.delayed(Duration.zero);
      expect(b.log.last, 'overlay:God sta usando il telefono|Ferma');
      b.onStop!();
      expect(h.guard.stopped, isTrue);
      await Future<void>.delayed(Duration.zero);
      expect(b.log.last, 'overlay-hide');
    });
  });

  test('Xiaomi, Redmi and POCO get the HyperOS advice', () {
    expect(isXiaomiFamily('Xiaomi'), isTrue);
    expect(isXiaomiFamily('POCO'), isTrue);
    expect(isXiaomiFamily('redmi '), isTrue);
    expect(isXiaomiFamily('samsung'), isFalse);
  });

  test('the link errors in words', () {
    final l = lookupAppLocalizations(const Locale('en'));
    expect(nodeErrorWords(l, 'ApiException(404): HTTP 404'), l.thisDeviceOldServer);
    expect(nodeErrorWords(l, 'Plain http to x'), l.thisDeviceOpenFirst);
    expect(nodeErrorWords(l, 'SocketException: x'), l.thisDeviceNoAnswer);
    expect(nodeErrorWords(l, 'ApiException(0): x'), l.thisDeviceNoAnswer);
    expect(nodeErrorWords(l, 'Connection refused'), l.thisDeviceNoAnswer);
    expect(nodeErrorWords(l, 'boom'), l.thisDeviceError('boom'));
    expect(nodeErrorWords(l, null), l.thisDeviceError(''));
  });
}
