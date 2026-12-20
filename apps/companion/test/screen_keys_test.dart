// 3.19 phase 2: the key names in one table, and the arithmetic of the screen.
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/node/screen/geometry.dart';
import 'package:rgcompanion/node/screen/keys.dart';

void main() {
  group('key names', () {
    test('the names an agent uses, case and aliases', () {
      expect(lookupKey('Enter')!.vk, 0x0D);
      expect(lookupKey('return')!.keysym, 0xFF0D);
      expect(lookupKey('ENTER')!.mac, 36);
      expect(lookupKey('Tab')!.vk, 0x09);
      expect(lookupKey('Esc')!.name, 'escape');
      expect(lookupKey('Escape')!.mac, 53);
      expect(lookupKey('Backspace')!.vk, 0x08);
      expect(lookupKey('Delete')!.extended, isTrue);
      expect(lookupKey('PageDown')!.keysym, 0xFF56);
      expect(lookupKey('pgup')!.vk, 0x21);
      expect(lookupKey(' ')!.name, 'space');
    });

    test('arrows', () {
      expect(
        [
          for (final n in ['Left', 'Up', 'Right', 'Down']) lookupKey(n)!.vk,
        ],
        [0x25, 0x26, 0x27, 0x28],
      );
      expect(lookupKey('ArrowDown')!.mac, 125);
      expect(lookupKey('Up')!.keysym, 0xFF52);
      expect(lookupKey('Left')!.extended, isTrue);
    });

    test('F1 to F12 on the three systems; F13 is not a key', () {
      for (var i = 1; i <= 12; i++) {
        final k = lookupKey('F$i')!;
        expect(k.vk, 0x6F + i, reason: 'F$i vk');
        expect(k.keysym, 0xFFBD + i, reason: 'F$i keysym');
        expect(k.mac, greaterThan(0), reason: 'F$i mac');
      }
      expect(lookupKey('F5')!.mac, 96);
      expect(lookupKey('f12')!.mac, 111);
      expect(lookupKey('F13'), isNull);
    });

    test('letters and digits', () {
      expect(lookupKey('a')!.vk, 0x41);
      expect(lookupKey('A')!.vk, 0x41);
      expect(lookupKey('z')!.keysym, 0x7A);
      expect(lookupKey('a')!.mac, 0);
      expect(lookupKey('s')!.mac, 1);
      expect(lookupKey('5')!.vk, 0x35);
      expect(lookupKey('0')!.mac, 29);
      // Every letter and digit has all three codes, all different on the Mac.
      final macs = <int>{};
      for (final ch in 'abcdefghijklmnopqrstuvwxyz0123456789'.split('')) {
        final k = lookupKey(ch)!;
        expect(k.vk, greaterThan(0));
        expect(k.keysym, greaterThan(0));
        expect(macs.add(k.mac), isTrue, reason: 'mac code of $ch repeats');
      }
    });

    test('modifiers: names, aliases, a fixed order', () {
      expect(lookupKey('ctrl')!.vk, 0x11);
      expect(lookupKey('Control')!.name, 'ctrl');
      expect(lookupKey('cmd')!.name, 'meta');
      expect(lookupKey('win')!.mac, 55);
      expect(
        [
          for (final m in modifierKeys(['shift', 'ctrl'])) m.name,
        ],
        ['ctrl', 'shift'],
      );
      expect(
        [
          for (final m in modifierKeys(['meta', 'alt', 'shift', 'ctrl'])) m.name,
        ],
        ['ctrl', 'alt', 'shift', 'meta'],
      );
      expect(modifierKeys([]), isEmpty);
      expect(macFlags['meta'], 0x100000);
    });

    test('a lone other character is text; a word that is no key is nothing', () {
      expect(lookupKey('/')!.isChar, isTrue);
      expect(lookupKey('é')!.char, 'é');
      expect(lookupKey('banana'), isNull);
      expect(lookupKey(''), isNull);
    });
  });

  group('geometry', () {
    test('fractions to pixels: 0 is the first, 1 the last', () {
      expect(pixelOf(0, 1920), 0);
      expect(pixelOf(1, 1920), 1919);
      expect(pixelOf(0.5, 1920), 960);
      expect(pixelOf(0.25, 2560), 640);
      expect(pixelOf(1.5, 100), 99);
      expect(pixelOf(-1, 100), 0);
    });

    test('the size a picture is sent at', () {
      expect(scaledSize(2560, 1440, null), (1280, 720));
      expect(scaledSize(1920, 1080, 800), (800, 450));
      expect(scaledSize(1024, 768, null), (1024, 768));
      expect(scaledSize(3840, 2160, 4096), (3840, 2160));
      expect(scaledSize(3000, 1, 160), (160, 1));
    });

    test('Windows absolute coordinates over the virtual desktop', () {
      // One monitor 1920 wide: the middle of pixel 0 is near 0, of the last near 65535.
      expect(winAbsolute(0, 0, 1920), 17);
      expect(winAbsolute(1919, 0, 1920), 65518);
      expect(winAbsolute(960, 0, 1920), 32785);
      // A second monitor on the left: the virtual desktop starts at -1920.
      expect(winAbsolute(-1920, -1920, 3840), 8);
      expect(winAbsolute(0, -1920, 3840), 32776);
      expect(winAbsolute(5000, 0, 1920), 65535);
      expect(winAbsolute(-5, 0, 1920), 0);
    });

    test('a pixel goes to the same pixel through the absolute coordinate (any size)', () {
      for (final w in [800, 1366, 1920, 2560, 3840]) {
        for (final px in [0, 1, w ~/ 3, w - 2, w - 1]) {
          final a = winAbsolute(px, 0, w);
          // Windows maps the coordinate back with floor(a * w / 65536).
          expect((a * w / 65536).floor(), px, reason: 'w=$w px=$px');
        }
      }
    });

    test('DPI scale', () {
      expect(dpiScale(96), 1.0);
      expect(dpiScale(144), 1.5);
      expect(dpiScale(192), 2.0);
    });
  });
}
