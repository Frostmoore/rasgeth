// Linux on X11: the screen with XGetImage, the mouse and keyboard with the XTEST extension
// (XTestFake*Event). Wayland has no such thing for a plain program: with no DISPLAY and a
// WAYLAND_DISPLAY the answer says so (not supported yet) instead of failing in some other way.
import 'dart:async';
import 'dart:ffi';
import 'dart:io';
import 'dart:typed_data';

import 'package:ffi/ffi.dart';

import '../ops.dart';
import 'driver.dart';
import 'geometry.dart';
import 'input.dart';
import 'keys.dart';

/// The XImage struct (Xlib.h), as far as the pixels.
final class _XImage extends Struct {
  @Int32()
  external int width;
  @Int32()
  external int height;
  @Int32()
  external int xoffset;
  @Int32()
  external int format;
  external Pointer<Uint8> data;
  @Int32()
  external int byteOrder;
  @Int32()
  external int bitmapUnit;
  @Int32()
  external int bitmapBitOrder;
  @Int32()
  external int bitmapPad;
  @Int32()
  external int depth;
  @Int32()
  external int bytesPerLine;
  @Int32()
  external int bitsPerPixel;
}

/// Why X11 cannot be used here, or null when it can: no display at all, or Wayland only.
String? x11Unavailable(Map<String, String> env) {
  final display = env['DISPLAY'] ?? '';
  if (display.isEmpty) {
    return (env['WAYLAND_DISPLAY'] ?? '').isNotEmpty
        ? 'Screen control is not supported on Wayland yet: log in to an X11 session to let Rasgeth use the screen'
        : 'There is no graphical display (DISPLAY is not set): nothing to look at';
  }
  return null;
}

class X11ScreenDriver implements ScreenDriver {
  X11ScreenDriver({Map<String, String>? env}) {
    final why = x11Unavailable(env ?? Platform.environment);
    if (why != null) throw ScreenUnavailable(why);
    final DynamicLibrary x, t;
    try {
      x = DynamicLibrary.open('libX11.so.6');
      t = DynamicLibrary.open('libXtst.so.6');
    } on Object {
      throw const ScreenUnavailable(
        'libX11 and libXtst are needed to use the screen: install them (libx11-6, libxtst6)',
      );
    }
    final open = x.lookupFunction<Pointer Function(Pointer<Utf8>), Pointer Function(Pointer<Utf8>)>(
      'XOpenDisplay',
    );
    _width = x.lookupFunction<Int32 Function(Pointer, Int32), int Function(Pointer, int)>(
      'XDisplayWidth',
    );
    _height = x.lookupFunction<Int32 Function(Pointer, Int32), int Function(Pointer, int)>(
      'XDisplayHeight',
    );
    _root = x.lookupFunction<Uint64 Function(Pointer, Int32), int Function(Pointer, int)>(
      'XRootWindow',
    );
    _getImage = x
        .lookupFunction<
          Pointer<_XImage> Function(Pointer, Uint64, Int32, Int32, Uint32, Uint32, Uint64, Int32),
          Pointer<_XImage> Function(Pointer, int, int, int, int, int, int, int)
        >('XGetImage');
    _destroyImage = x
        .lookupFunction<Int32 Function(Pointer<_XImage>), int Function(Pointer<_XImage>)>(
          'XDestroyImage',
        );
    _queryPointer = x
        .lookupFunction<
          Int32 Function(
            Pointer,
            Uint64,
            Pointer<Uint64>,
            Pointer<Uint64>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Uint32>,
          ),
          int Function(
            Pointer,
            int,
            Pointer<Uint64>,
            Pointer<Uint64>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Int32>,
            Pointer<Uint32>,
          )
        >('XQueryPointer');
    _queryKeymap = x
        .lookupFunction<
          Int32 Function(Pointer, Pointer<Uint8>),
          int Function(Pointer, Pointer<Uint8>)
        >('XQueryKeymap');
    _keysymToKeycode = x
        .lookupFunction<Uint8 Function(Pointer, Uint64), int Function(Pointer, int)>(
          'XKeysymToKeycode',
        );
    _keycodeToKeysym = x
        .lookupFunction<Uint64 Function(Pointer, Uint8, Int32), int Function(Pointer, int, int)>(
          'XKeycodeToKeysym',
        );
    _displayKeycodes = x
        .lookupFunction<
          Int32 Function(Pointer, Pointer<Int32>, Pointer<Int32>),
          int Function(Pointer, Pointer<Int32>, Pointer<Int32>)
        >('XDisplayKeycodes');
    _changeMapping = x
        .lookupFunction<
          Int32 Function(Pointer, Int32, Int32, Pointer<Uint64>, Int32),
          int Function(Pointer, int, int, Pointer<Uint64>, int)
        >('XChangeKeyboardMapping');
    _sync = x.lookupFunction<Int32 Function(Pointer, Int32), int Function(Pointer, int)>('XSync');
    _fakeMotion = t
        .lookupFunction<
          Int32 Function(Pointer, Int32, Int32, Int32, Uint64),
          int Function(Pointer, int, int, int, int)
        >('XTestFakeMotionEvent');
    _fakeButton = t
        .lookupFunction<
          Int32 Function(Pointer, Uint32, Int32, Uint64),
          int Function(Pointer, int, int, int)
        >('XTestFakeButtonEvent');
    _fakeKey = t
        .lookupFunction<
          Int32 Function(Pointer, Uint32, Int32, Uint64),
          int Function(Pointer, int, int, int)
        >('XTestFakeKeyEvent');
    final name = (env ?? Platform.environment)['DISPLAY']!.toNativeUtf8();
    _dpy = open(name);
    calloc.free(name);
    if (_dpy == nullptr) {
      throw ScreenUnavailable(
        'The X display ${(env ?? Platform.environment)['DISPLAY']} cannot be opened',
      );
    }
  }

  late final Pointer _dpy;
  late final int Function(Pointer, int) _width;
  late final int Function(Pointer, int) _height;
  late final int Function(Pointer, int) _root;
  late final Pointer<_XImage> Function(Pointer, int, int, int, int, int, int, int) _getImage;
  late final int Function(Pointer<_XImage>) _destroyImage;
  late final int Function(
    Pointer,
    int,
    Pointer<Uint64>,
    Pointer<Uint64>,
    Pointer<Int32>,
    Pointer<Int32>,
    Pointer<Int32>,
    Pointer<Int32>,
    Pointer<Uint32>,
  )
  _queryPointer;
  late final int Function(Pointer, Pointer<Uint8>) _queryKeymap;
  late final int Function(Pointer, int) _keysymToKeycode;
  late final int Function(Pointer, int, int) _keycodeToKeysym;
  late final int Function(Pointer, Pointer<Int32>, Pointer<Int32>) _displayKeycodes;
  late final int Function(Pointer, int, int, Pointer<Uint64>, int) _changeMapping;
  late final int Function(Pointer, int) _sync;
  late final int Function(Pointer, int, int, int, int) _fakeMotion;
  late final int Function(Pointer, int, int, int) _fakeButton;
  late final int Function(Pointer, int, int, int) _fakeKey;

  int get _w => _width(_dpy, 0);
  int get _h => _height(_dpy, 0);

  @override
  Future<RawShot> grab() async {
    final w = _w, h = _h;
    final img = _getImage(_dpy, _root(_dpy, 0), 0, 0, w, h, 0xFFFFFFFFFFFFFFFF, 2);
    if (img == nullptr) throw const ScreenUnavailable('X11 would not hand over the screen');
    try {
      final im = img.ref;
      if (im.bitsPerPixel != 32) {
        throw ScreenUnavailable('Unsupported screen depth: ${im.bitsPerPixel} bits per pixel');
      }
      final bytes = Uint8List.fromList(im.data.asTypedList(im.bytesPerLine * im.height));
      return RawShot(width: im.width, height: im.height, stride: im.bytesPerLine, bytes: bytes);
    } finally {
      _destroyImage(img);
    }
  }

  @override
  Future<(int, int)?> cursor() async {
    final root = calloc<Uint64>(2);
    final ints = calloc<Int32>(4);
    final mask = calloc<Uint32>();
    try {
      _queryPointer(_dpy, _root(_dpy, 0), root, root + 1, ints, ints + 1, ints + 2, ints + 3, mask);
      return (ints[0], ints[1]);
    } finally {
      calloc.free(root);
      calloc.free(ints);
      calloc.free(mask);
    }
  }

  @override
  Future<bool> escapeDown() async {
    final keys = calloc<Uint8>(32);
    try {
      _queryKeymap(_dpy, keys);
      final code = _keysymToKeycode(_dpy, 0xFF1B);
      return code != 0 && (keys[code >> 3] >> (code & 7)) & 1 == 1;
    } finally {
      calloc.free(keys);
    }
  }

  Future<void> _pause(int ms) => Future<void>.delayed(Duration(milliseconds: ms));

  void _moveTo(double fx, double fy) {
    _fakeMotion(_dpy, 0, pixelOf(fx, _w), pixelOf(fy, _h), 0);
    _sync(_dpy, 0);
  }

  // X buttons: 1 left, 2 middle, 3 right, 4/5 wheel up/down, 6/7 wheel left/right.
  static const _buttons = {'left': 1, 'middle': 2, 'right': 3};

  void _button(int b, bool down) {
    _fakeButton(_dpy, b, down ? 1 : 0, 0);
    _sync(_dpy, 0);
  }

  void _keysym(int keysym, bool down) {
    final code = _keysymToKeycode(_dpy, keysym);
    if (code == 0) throw NodeOpError('invalid', 'This keyboard has no key for that');
    _fakeKey(_dpy, code, down ? 1 : 0, 0);
    _sync(_dpy, 0);
  }

  /// One character as key presses: its own key (with Shift when it needs it), or a spare keycode
  /// mapped to it for the moment.
  void _typeChar(int cp) {
    final keysym = cp < 0x100 ? cp : 0x01000000 + cp;
    var code = _keysymToKeycode(_dpy, keysym);
    var shift = false;
    if (code != 0) {
      shift = _keycodeToKeysym(_dpy, code, 0) != keysym;
    } else {
      final lo = calloc<Int32>(2);
      try {
        _displayKeycodes(_dpy, lo, lo + 1);
        code = lo[1];
        final map = calloc<Uint64>(1)..value = keysym;
        _changeMapping(_dpy, code, 1, map, 1);
        calloc.free(map);
        _sync(_dpy, 0);
      } finally {
        calloc.free(lo);
      }
    }
    final shiftCode = _keysymToKeycode(_dpy, 0xFFE1);
    if (shift) _fakeKey(_dpy, shiftCode, 1, 0);
    _fakeKey(_dpy, code, 1, 0);
    _fakeKey(_dpy, code, 0, 0);
    if (shift) _fakeKey(_dpy, shiftCode, 0, 0);
    _sync(_dpy, 0);
  }

  @override
  Future<void> input(ScreenInput i) async {
    switch (i) {
      case MoveInput():
        _moveTo(i.x, i.y);
      case ClickInput():
        _moveTo(i.x, i.y);
        await _pause(30);
        for (var n = 0; n < (i.twice ? 2 : 1); n++) {
          _button(_buttons[i.button]!, true);
          _button(_buttons[i.button]!, false);
          if (i.twice && n == 0) await _pause(60);
        }
      case DragInput():
        _moveTo(i.fromX, i.fromY);
        await _pause(50);
        _button(1, true);
        const steps = 12;
        for (var s = 1; s <= steps; s++) {
          await _pause(15);
          _moveTo(i.fromX + (i.toX - i.fromX) * s / steps, i.fromY + (i.toY - i.fromY) * s / steps);
        }
        await _pause(30);
        _button(1, false);
      case ScrollInput():
        if (i.x != null && i.y != null) {
          _moveTo(i.x!, i.y!);
          await _pause(30);
        }
        void wheel(int button, int times) {
          for (var n = 0; n < times; n++) {
            _button(button, true);
            _button(button, false);
          }
        }
        if (i.dy != 0) wheel(i.dy > 0 ? 5 : 4, i.dy.abs());
        if (i.dx != 0) wheel(i.dx > 0 ? 7 : 6, i.dx.abs());
      case TypeInput():
        for (final cp in i.text.replaceAll('\r\n', '\n').runes) {
          if (cp == 0x0A) {
            _keysym(0xFF0D, true);
            _keysym(0xFF0D, false);
          } else if (cp == 0x09) {
            _keysym(0xFF09, true);
            _keysym(0xFF09, false);
          } else {
            _typeChar(cp);
          }
          await _pause(4);
        }
      case KeyInput():
        final k = lookupKey(i.key);
        if (k == null) throw NodeOpError('invalid', 'Unknown key: ${i.key}');
        final mods = modifierKeys(i.modifiers);
        if (k.isChar) {
          if (mods.isNotEmpty) {
            throw NodeOpError('invalid', 'Key "${i.key}" cannot be combined with modifiers here');
          }
          _typeChar(k.char!.runes.first);
          return;
        }
        for (final m in mods) {
          _keysym(m.keysym, true);
        }
        _keysym(k.keysym, true);
        _keysym(k.keysym, false);
        for (final m in mods.reversed) {
          _keysym(m.keysym, false);
        }
    }
  }
}
