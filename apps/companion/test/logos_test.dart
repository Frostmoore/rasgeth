// Real logos only where the licence allows it (assets/logos/NOTICE.md): the files and the notice
// the app ships with, as a table (the page's twin is packages/web/test/logos.test.ts).
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  const licensed = {'godot': 'godot.svg'};
  const notUsed = [
    'pixelorama', 'blender', 'libreoffice', 'ffmpeg', 'scribus', 'krita', 'inkscape', 'gimp', //
    'fal', 'meshy', 'tripo', 'openai', 'elevenlabs',
  ];
  final notice = File('assets/logos/NOTICE.md').readAsStringSync();
  final pubspec = File('pubspec.yaml').readAsStringSync();

  for (final e in licensed.entries) {
    test('${e.key} has its file, its notice entry and is bundled', () {
      expect(File('assets/logos/${e.value}').existsSync(), isTrue);
      expect(notice, contains('### ${e.key}'));
      expect(notice, contains('Attribution shown'));
      expect(pubspec, contains('assets/logos/${e.value}'));
    });
  }

  test('every program without a licensed logo is listed as not used', () {
    for (final id in notUsed) {
      expect(notice, contains(id));
      expect(File('assets/logos/$id.svg').existsSync(), isFalse);
    }
  });

  test('the app copy is the page copy', () {
    final page = File('../../packages/web/src/assets/logos/NOTICE.md').readAsStringSync();
    expect(notice, page);
  });
}
