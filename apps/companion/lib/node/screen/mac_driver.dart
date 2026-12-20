// macOS: the picture from `screencapture` (it needs the Screen Recording permission, asked of the
// system for this app) and the mouse and keyboard from CoreGraphics events (they need the
// Accessibility permission). Without a permission the answer says which one and how to give it;
// [openPermissionPane] opens the right pane of System Settings.
import 'dart:async';
import 'dart:ffi';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:ffi/ffi.dart';
import 'package:image/image.dart' as img;

import '../ops.dart';
import 'driver.dart';
import 'geometry.dart';
import 'input.dart';
import 'keys.dart';

final class _CGPoint extends Struct {
  @Double()
  external double x;
  @Double()
  external double y;
}

const kMacScreenHelp =
    'Screen Recording is not allowed for Rasgeth: open System Settings › Privacy & Security › '
    'Screen Recording, switch Rasgeth on, and open the app again';
const kMacInputHelp =
    'Accessibility is not allowed for Rasgeth: open System Settings › Privacy & Security › '
    'Accessibility and switch Rasgeth on';

class MacScreenDriver implements ScreenDriver {
  MacScreenDriver() {
    final cg = DynamicLibrary.open(
      '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics',
    );
    final cf = DynamicLibrary.open(
      '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation',
    );
    final ax = DynamicLibrary.open(
      '/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices',
    );
    _mainDisplay = cg.lookupFunction<Uint32 Function(), int Function()>('CGMainDisplayID');
    _pixelsWide = cg.lookupFunction<IntPtr Function(Uint32), int Function(int)>(
      'CGDisplayPixelsWide',
    );
    _pixelsHigh = cg.lookupFunction<IntPtr Function(Uint32), int Function(int)>(
      'CGDisplayPixelsHigh',
    );
    _preflight = cg.lookupFunction<Bool Function(), bool Function()>(
      'CGPreflightScreenCaptureAccess',
    );
    _request = cg.lookupFunction<Bool Function(), bool Function()>('CGRequestScreenCaptureAccess');
    _trusted = ax.lookupFunction<Bool Function(), bool Function()>('AXIsProcessTrusted');
    _mouseEvent = cg
        .lookupFunction<
          Pointer Function(Pointer, Uint32, _CGPoint, Uint32),
          Pointer Function(Pointer, int, _CGPoint, int)
        >('CGEventCreateMouseEvent');
    _keyEvent = cg
        .lookupFunction<
          Pointer Function(Pointer, Uint16, Bool),
          Pointer Function(Pointer, int, bool)
        >('CGEventCreateKeyboardEvent');
    _scrollEvent = cg
        .lookupFunction<
          Pointer Function(Pointer, Uint32, Uint32, Int32, Int32, Int32),
          Pointer Function(Pointer, int, int, int, int, int)
        >('CGEventCreateScrollWheelEvent2');
    _post = cg.lookupFunction<Void Function(Uint32, Pointer), void Function(int, Pointer)>(
      'CGEventPost',
    );
    _setFlags = cg.lookupFunction<Void Function(Pointer, Uint64), void Function(Pointer, int)>(
      'CGEventSetFlags',
    );
    _setInt = cg
        .lookupFunction<Void Function(Pointer, Uint32, Int64), void Function(Pointer, int, int)>(
          'CGEventSetIntegerValueField',
        );
    _setUnicode = cg
        .lookupFunction<
          Void Function(Pointer, IntPtr, Pointer<Uint16>),
          void Function(Pointer, int, Pointer<Uint16>)
        >('CGEventKeyboardSetUnicodeString');
    _create = cg.lookupFunction<Pointer Function(Pointer), Pointer Function(Pointer)>(
      'CGEventCreate',
    );
    _location = cg.lookupFunction<_CGPoint Function(Pointer), _CGPoint Function(Pointer)>(
      'CGEventGetLocation',
    );
    _keyDown = cg.lookupFunction<Bool Function(Int32, Uint16), bool Function(int, int)>(
      'CGEventSourceKeyState',
    );
    _release = cf.lookupFunction<Void Function(Pointer), void Function(Pointer)>('CFRelease');
  }

  late final int Function() _mainDisplay;
  late final int Function(int) _pixelsWide;
  late final int Function(int) _pixelsHigh;
  late final bool Function() _preflight;
  late final bool Function() _request;
  late final bool Function() _trusted;
  late final Pointer Function(Pointer, int, _CGPoint, int) _mouseEvent;
  late final Pointer Function(Pointer, int, bool) _keyEvent;
  late final Pointer Function(Pointer, int, int, int, int, int) _scrollEvent;
  late final void Function(int, Pointer) _post;
  late final void Function(Pointer, int) _setFlags;
  late final void Function(Pointer, int, int) _setInt;
  late final void Function(Pointer, int, Pointer<Uint16>) _setUnicode;
  late final Pointer Function(Pointer) _create;
  late final _CGPoint Function(Pointer) _location;
  late final bool Function(int, int) _keyDown;
  late final void Function(Pointer) _release;

  /// The screen in points: what events are placed in.
  (int, int) get _points {
    final d = _mainDisplay();
    return (_pixelsWide(d), _pixelsHigh(d));
  }

  @override
  Future<RawShot> grab() async {
    if (!_preflight()) {
      _request();
      throw const ScreenUnavailable(kMacScreenHelp);
    }
    final dir = await Directory.systemTemp.createTemp('rgscreen');
    final file = File('${dir.path}/s.png');
    try {
      final r = await Process.run('/usr/sbin/screencapture', ['-x', '-t', 'png', file.path]);
      if (r.exitCode != 0 || !await file.exists()) {
        throw ScreenUnavailable('screencapture failed: ${r.stderr}'.trim());
      }
      final bytes = await file.readAsBytes();
      final (w, h, rgba) = await Isolate.run(() {
        final d = img.decodePng(bytes);
        if (d == null) return (0, 0, Uint8List(0));
        return (
          d.width,
          d.height,
          d.convert(numChannels: 4).getBytes(order: img.ChannelOrder.rgba),
        );
      });
      if (w == 0) throw const ScreenUnavailable('screencapture gave no picture');
      return RawShot(width: w, height: h, stride: w * 4, bytes: rgba, bgra: false);
    } finally {
      await dir.delete(recursive: true).catchError((Object _) => dir);
    }
  }

  void _needTrust() {
    if (!_trusted()) throw const ScreenUnavailable(kMacInputHelp);
  }

  _CGPoint _pt(double fx, double fy, Arena a) {
    final (w, h) = _points;
    final p = a<_CGPoint>().ref;
    p.x = pixelOf(fx, w).toDouble();
    p.y = pixelOf(fy, h).toDouble();
    return p;
  }

  void _postEvent(Pointer ev) {
    _post(0, ev); // kCGHIDEventTap
    _release(ev);
  }

  @override
  Future<(int, int)?> cursor() async {
    final ev = _create(nullptr);
    if (ev == nullptr) return null;
    final p = _location(ev);
    _release(ev);
    return (p.x.round(), p.y.round());
  }

  @override
  Future<bool> escapeDown() async => _keyDown(1, 53); // HID system state, Escape

  Future<void> _pause(int ms) => Future<void>.delayed(Duration(milliseconds: ms));

  // CGEventType and button numbers.
  static const _down = {'left': 1, 'right': 3, 'middle': 25};
  static const _up = {'left': 2, 'right': 4, 'middle': 26};
  static const _dragged = {'left': 6, 'right': 7, 'middle': 27};
  static const _button = {'left': 0, 'right': 1, 'middle': 2};

  void _mouse(int type, _CGPoint at, String button, {int clicks = 0}) {
    final ev = _mouseEvent(nullptr, type, at, _button[button]!);
    if (clicks > 0) _setInt(ev, 1, clicks); // kCGMouseEventClickState
    _postEvent(ev);
  }

  void _key(int code, bool down, {int flags = 0}) {
    final ev = _keyEvent(nullptr, code, down);
    if (flags != 0) _setFlags(ev, flags);
    _postEvent(ev);
  }

  @override
  Future<void> input(ScreenInput i) async {
    _needTrust();
    final arena = Arena();
    try {
      switch (i) {
        case MoveInput():
          _mouse(5, _pt(i.x, i.y, arena), 'left');
        case ClickInput():
          final at = _pt(i.x, i.y, arena);
          _mouse(5, at, 'left');
          await _pause(30);
          for (var n = 1; n <= (i.twice ? 2 : 1); n++) {
            _mouse(_down[i.button]!, at, i.button, clicks: n);
            _mouse(_up[i.button]!, at, i.button, clicks: n);
            if (i.twice && n == 1) await _pause(60);
          }
        case DragInput():
          final from = _pt(i.fromX, i.fromY, arena);
          _mouse(5, from, 'left');
          await _pause(50);
          _mouse(_down['left']!, from, 'left', clicks: 1);
          const steps = 12;
          for (var s = 1; s <= steps; s++) {
            await _pause(15);
            _mouse(
              _dragged['left']!,
              _pt(
                i.fromX + (i.toX - i.fromX) * s / steps,
                i.fromY + (i.toY - i.fromY) * s / steps,
                arena,
              ),
              'left',
            );
          }
          await _pause(30);
          _mouse(_up['left']!, _pt(i.toX, i.toY, arena), 'left', clicks: 1);
        case ScrollInput():
          if (i.x != null && i.y != null) {
            _mouse(5, _pt(i.x!, i.y!, arena), 'left');
            await _pause(30);
          }
          // Line units; vertical positive is up, horizontal positive is left.
          _postEvent(_scrollEvent(nullptr, 1, 2, -i.dy, -i.dx, 0));
        case TypeInput():
          final units = i.text.replaceAll('\r\n', '\n').codeUnits;
          for (var at = 0; at < units.length;) {
            if (units[at] == 0x0A) {
              _key(36, true);
              _key(36, false);
              at++;
              continue;
            }
            var end = at;
            while (end < units.length && end - at < 16 && units[end] != 0x0A) {
              end++;
            }
            final buf = arena<Uint16>(end - at);
            for (var k = at; k < end; k++) {
              buf[k - at] = units[k];
            }
            for (final down in [true, false]) {
              final ev = _keyEvent(nullptr, 0, down);
              _setUnicode(ev, end - at, buf);
              _postEvent(ev);
            }
            at = end;
            await _pause(4);
          }
        case KeyInput():
          final k = lookupKey(i.key);
          if (k == null) throw NodeOpError('invalid', 'Unknown key: ${i.key}');
          var flags = 0;
          for (final m in i.modifiers) {
            flags |= macFlags[m] ?? 0;
          }
          if (k.isChar && k.mac < 0) {
            if (flags != 0) {
              throw NodeOpError('invalid', 'Key "${i.key}" cannot be combined with modifiers here');
            }
            await input(TypeInput(k.char!));
            return;
          }
          _key(k.mac, true, flags: flags);
          _key(k.mac, false, flags: flags);
      }
    } finally {
      arena.releaseAll();
    }
  }
}
