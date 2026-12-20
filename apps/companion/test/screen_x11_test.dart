// 3.19 phase 2: Linux. The Wayland answer is checked everywhere; the real X11 driver only where
// an X server is running (DISPLAY set, e.g. under Xvfb), and says why when it is skipped.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/node/screen/driver.dart';
import 'package:rgcompanion/node/screen/input.dart';
import 'package:rgcompanion/node/screen/x11_driver.dart';

void main() {
  test('Wayland and no display are said clearly', () {
    expect(x11Unavailable({'DISPLAY': ':0'}), isNull);
    expect(x11Unavailable({'WAYLAND_DISPLAY': 'wayland-0'}), contains('not supported on Wayland yet'));
    expect(x11Unavailable({}), contains('no graphical display'));
    expect(
      () => X11ScreenDriver(env: {'WAYLAND_DISPLAY': 'wayland-0'}),
      throwsA(isA<ScreenUnavailable>().having((e) => e.message, 'm', contains('Wayland'))),
    );
  });

  final display = Platform.environment['DISPLAY'];
  final live = Platform.isLinux && display != null && display.isNotEmpty;
  test(
    'a real X server: the screen is read, the pointer moves where it is told',
    () async {
      final d = X11ScreenDriver();
      final shot = await d.grab();
      expect(shot.width, greaterThan(0));
      expect(shot.bytes.length, greaterThanOrEqualTo(shot.stride * shot.height));
      await d.input(const MoveInput(0.5, 0.5));
      final at = (await d.cursor())!;
      expect((at.$1 - shot.width ~/ 2).abs(), lessThanOrEqualTo(2));
      expect((at.$2 - shot.height ~/ 2).abs(), lessThanOrEqualTo(2));
      expect(await d.escapeDown(), isFalse);
    },
    skip: live ? false : 'no X server here (DISPLAY not set; Xvfb is not in this image)',
  );
}
