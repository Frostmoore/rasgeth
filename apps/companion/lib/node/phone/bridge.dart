// What the phone's own system code (Kotlin on Android, Swift on iOS) does for the node (3.19,
// phase 3), behind one interface so everything above it is plain Dart and tested with a fake.
// The real one is a MethodChannel (`rgcompanion/node`); its Kotlin side is
// android/app/src/main/kotlin/it/rasgeth/app/NodeBridge.kt, its Swift side
// ios/Runner/NodeBridge.swift.
import 'dart:async';

import 'package:flutter/services.dart';

import '../screen/driver.dart';
import 'android_gestures.dart';

/// What the person granted this phone, read when the app comes back to the front.
class PhoneGrants {
  const PhoneGrants({
    this.allFiles = false,
    this.accessibility = false,
    this.sdk = 0,
    this.manufacturer = '',
  });

  /// Android: «Accesso a tutti i file» (or the old storage permission before Android 11).
  final bool allFiles;

  /// Android: the app's accessibility service is switched on in the system.
  final bool accessibility;

  /// Android's API level (0 elsewhere).
  final int sdk;

  /// `Build.MANUFACTURER`, lower case (Android).
  final String manufacturer;

  static const none = PhoneGrants();

  /// The screenshot needs Android 11 (API 30).
  bool get canShoot => sdk >= 30;

  @override
  bool operator ==(Object other) =>
      other is PhoneGrants &&
      other.allFiles == allFiles &&
      other.accessibility == accessibility &&
      other.sdk == sdk &&
      other.manufacturer == manufacturer;

  @override
  int get hashCode => Object.hash(allFiles, accessibility, sdk, manufacturer);
}

abstract class PhoneBridge {
  Future<PhoneGrants> grants();

  /// Raw facts about this phone (model, system, memory, disk, screen, battery); `machine.dart`
  /// puts the words together. Empty when the system code has none.
  Future<Map<String, Object?>> machine();

  /// Opens «Accesso a tutti i file» for this app.
  Future<void> openAllFilesAccess();

  /// Opens the system's accessibility settings (the person switches the app's service on there).
  Future<void> openAccessibilitySettings();

  // ---- Android screen (the accessibility service) ----

  /// The real screen size in pixels.
  Future<(int, int)> screenSize();

  /// The screen as raw RGBA pixels. Throws [ScreenUnavailable] (code `too_fast` when Android
  /// asked to wait a second between two pictures: [PhoneTooFast]).
  Future<RawShot> screenshot();

  Future<void> gesture(List<GestureStroke> strokes);

  /// `back`, `home` or `recents`.
  Future<void> global(String name);

  /// Appends [text] to the focused field.
  Future<void> typeText(String text);

  /// The keyboard's Enter in the focused field.
  Future<void> imeEnter();

  /// The small bar «agent is using the phone, Stop» over every app.
  Future<void> showOverlay({required String text, required String stop});
  Future<void> hideOverlay();

  /// Called when the person presses «Stop» on the overlay.
  void Function()? onStop;

  /// Called when the person touches the screen while no agent gesture is in flight.
  void Function()? onPersonTouch;

  // ---- iOS folders ----

  /// The chosen folders' real paths (bookmarks resolved, security scope opened).
  Future<List<String>> folders();

  /// The system's folder picker; the new folder's path, or null when the person cancelled.
  Future<String?> pickFolder();

  Future<void> removeFolder(String path);
}

/// Android asked to wait before another screenshot.
class PhoneTooFast extends ScreenUnavailable {
  const PhoneTooFast() : super('Android asked to wait a second between two screenshots');
}

class ChannelPhoneBridge implements PhoneBridge {
  static const _ch = MethodChannel('rgcompanion/node');
  bool _listening = false;

  /// The system's own events (the overlay's Stop, the person's touch) arrive once it was used.
  void _listen() {
    if (_listening) return;
    _listening = true;
    _ch.setMethodCallHandler((call) async {
      switch (call.method) {
        case 'stop':
          onStop?.call();
        case 'touch':
          onPersonTouch?.call();
      }
      return null;
    });
  }

  @override
  void Function()? onStop;
  @override
  void Function()? onPersonTouch;

  Future<T?> _call<T>(String method, [Object? args]) async {
    _listen();
    try {
      return await _ch.invokeMethod<T>(method, args);
    } on PlatformException catch (e) {
      if (e.code == 'too_fast') throw const PhoneTooFast();
      throw ScreenUnavailable(e.message ?? e.code);
    }
  }

  @override
  Future<PhoneGrants> grants() async {
    _listen();
    try {
      final m = await _ch.invokeMapMethod<String, Object?>('grants');
      if (m == null) return PhoneGrants.none;
      return PhoneGrants(
        allFiles: m['allFiles'] == true,
        accessibility: m['accessibility'] == true,
        sdk: (m['sdk'] as num?)?.toInt() ?? 0,
        manufacturer: '${m['manufacturer'] ?? ''}'.toLowerCase(),
      );
    } on Object {
      return PhoneGrants.none;
    }
  }

  @override
  Future<Map<String, Object?>> machine() async {
    try {
      return await _ch.invokeMapMethod<String, Object?>('machine') ?? const {};
    } on Object {
      return const {};
    }
  }

  @override
  Future<void> openAllFilesAccess() => _call<void>('openAllFiles');

  @override
  Future<void> openAccessibilitySettings() => _call<void>('openAccessibility');

  @override
  Future<(int, int)> screenSize() async {
    final m = await _call<Map<Object?, Object?>>('screenSize');
    return ((m?['width'] as num?)?.toInt() ?? 0, (m?['height'] as num?)?.toInt() ?? 0);
  }

  @override
  Future<RawShot> screenshot() async {
    final m = await _call<Map<Object?, Object?>>('screenshot');
    final w = (m?['width'] as num?)?.toInt() ?? 0;
    final h = (m?['height'] as num?)?.toInt() ?? 0;
    final bytes = m?['bytes'];
    if (w <= 0 || h <= 0 || bytes is! Uint8List) {
      throw const ScreenUnavailable('The phone gave no picture');
    }
    return RawShot(width: w, height: h, stride: w * 4, bytes: bytes, bgra: false);
  }

  @override
  Future<void> gesture(List<GestureStroke> strokes) => _call<void>('gesture', {
    'strokes': [for (final s in strokes) s.toJson()],
  });

  @override
  Future<void> global(String name) => _call<void>('global', {'name': name});

  @override
  Future<void> typeText(String text) => _call<void>('type', {'text': text});

  @override
  Future<void> imeEnter() => _call<void>('enter');

  @override
  Future<void> showOverlay({required String text, required String stop}) =>
      _call<void>('overlayShow', {'text': text, 'stop': stop});

  @override
  Future<void> hideOverlay() => _call<void>('overlayHide');

  @override
  Future<List<String>> folders() async => [
    for (final p in (await _call<List<Object?>>('folders')) ?? const []) '$p',
  ];

  @override
  Future<String?> pickFolder() => _call<String>('pickFolder');

  @override
  Future<void> removeFolder(String path) => _call<void>('removeFolder', {'path': path});
}
