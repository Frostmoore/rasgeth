// The phone's screen for the `screen` operation (3.19, phase 3): the accessibility service's
// screenshot and gestures through [PhoneBridge]. Nothing here knows the system: the table that maps
// the protocol's inputs to gestures is `mapAndroidInput`.
import 'dart:async';

import '../phone/android_gestures.dart';
import '../phone/bridge.dart';
import 'driver.dart';
import 'input.dart';

class AndroidScreenDriver implements ScreenDriver, PersonTouchSource {
  AndroidScreenDriver(this.bridge, {this.retryAfter = const Duration(milliseconds: 1100)}) {
    bridge.onPersonTouch = () => onPersonTouch?.call();
  }

  final PhoneBridge bridge;

  /// Android allows one screenshot a second: asked again after this.
  final Duration retryAfter;

  @override
  void Function()? onPersonTouch;

  @override
  Future<RawShot> grab() async {
    for (var tries = 0; ; tries++) {
      try {
        return await bridge.screenshot();
      } on PhoneTooFast {
        if (tries >= 2) rethrow;
        await Future<void>.delayed(retryAfter);
      }
    }
  }

  @override
  Future<void> input(ScreenInput i) async {
    final (w, h) = await bridge.screenSize();
    if (w <= 0 || h <= 0) throw const ScreenUnavailable('The phone gave no screen size');
    switch (mapAndroidInput(i, w, h)) {
      case GestureAction(:final strokes):
        await bridge.gesture(strokes);
      case GlobalKeyAction(:final name):
        await bridge.global(name);
      case TypeTextAction(:final text):
        await bridge.typeText(text);
      case EnterAction():
        await bridge.imeEnter();
      case NoAction():
        break;
    }
  }

  /// A phone has no cursor: the person's touch is reported by [onPersonTouch] instead.
  @override
  Future<(int, int)?> cursor() async => null;

  @override
  Future<bool> escapeDown() async => false;
}
