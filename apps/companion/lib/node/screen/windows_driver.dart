// Windows: the primary screen through GDI (BitBlt into a 32-bit DIB) and the mouse and keyboard
// through SendInput. Raw dart:ffi on user32/gdi32 (the structs are laid out by hand: INPUT is 40
// bytes on 64-bit Windows). The thread is made per-monitor DPI aware so that the pixels read, the
// pixels clicked and the picture's size are the same.
import 'dart:async';
import 'dart:ffi';
import 'dart:typed_data';

import 'package:ffi/ffi.dart';

import '../ops.dart';
import 'driver.dart';
import 'geometry.dart';
import 'input.dart';
import 'keys.dart';

typedef _I32 = Int32;

class WindowsScreenDriver implements ScreenDriver {
  WindowsScreenDriver() {
    final u = DynamicLibrary.open('user32.dll');
    final g = DynamicLibrary.open('gdi32.dll');
    _dpi = _tryLookup(
      () => u.lookupFunction<IntPtr Function(IntPtr), int Function(int)>(
        'SetThreadDpiAwarenessContext',
      ),
    );
    _metrics = u.lookupFunction<_I32 Function(_I32), int Function(int)>('GetSystemMetrics');
    _getDc = u.lookupFunction<IntPtr Function(IntPtr), int Function(int)>('GetDC');
    _releaseDc = u.lookupFunction<_I32 Function(IntPtr, IntPtr), int Function(int, int)>(
      'ReleaseDC',
    );
    _sendInput = u
        .lookupFunction<
          Uint32 Function(Uint32, Pointer<Uint8>, _I32),
          int Function(int, Pointer<Uint8>, int)
        >('SendInput');
    _getCursor = u.lookupFunction<_I32 Function(Pointer<Uint8>), int Function(Pointer<Uint8>)>(
      'GetCursorPos',
    );
    _keyState = u.lookupFunction<Int16 Function(_I32), int Function(int)>('GetAsyncKeyState');
    _createDc = g.lookupFunction<IntPtr Function(IntPtr), int Function(int)>('CreateCompatibleDC');
    _createBmp = g.lookupFunction<IntPtr Function(IntPtr, _I32, _I32), int Function(int, int, int)>(
      'CreateCompatibleBitmap',
    );
    _select = g.lookupFunction<IntPtr Function(IntPtr, IntPtr), int Function(int, int)>(
      'SelectObject',
    );
    _bitBlt = g
        .lookupFunction<
          _I32 Function(IntPtr, _I32, _I32, _I32, _I32, IntPtr, _I32, _I32, Uint32),
          int Function(int, int, int, int, int, int, int, int, int)
        >('BitBlt');
    _getBits = g
        .lookupFunction<
          _I32 Function(IntPtr, IntPtr, Uint32, Uint32, Pointer<Uint8>, Pointer<Uint8>, Uint32),
          int Function(int, int, int, int, Pointer<Uint8>, Pointer<Uint8>, int)
        >('GetDIBits');
    _deleteObj = g.lookupFunction<_I32 Function(IntPtr), int Function(int)>('DeleteObject');
    _deleteDc = g.lookupFunction<_I32 Function(IntPtr), int Function(int)>('DeleteDC');
  }

  late final int Function(int)? _dpi;
  late final int Function(int) _metrics;
  late final int Function(int) _getDc;
  late final int Function(int, int) _releaseDc;
  late final int Function(int, Pointer<Uint8>, int) _sendInput;
  late final int Function(Pointer<Uint8>) _getCursor;
  late final int Function(int) _keyState;
  late final int Function(int) _createDc;
  late final int Function(int, int, int) _createBmp;
  late final int Function(int, int) _select;
  late final int Function(int, int, int, int, int, int, int, int, int) _bitBlt;
  late final int Function(int, int, int, int, Pointer<Uint8>, Pointer<Uint8>, int) _getBits;
  late final int Function(int) _deleteObj;
  late final int Function(int) _deleteDc;

  static T? _tryLookup<T>(T Function() f) {
    try {
      return f();
    } on Object {
      return null;
    }
  }

  /// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4) for this thread, every time (cheap).
  void _aware() => _dpi?.call(-4);

  // GetSystemMetrics indexes.
  static const _cx = 0, _cy = 1, _vx = 76, _vy = 77, _vw = 78, _vh = 79;

  @override
  Future<RawShot> grab() async {
    _aware();
    final w = _metrics(_cx);
    final h = _metrics(_cy);
    if (w <= 0 || h <= 0) throw const ScreenUnavailable('Windows gave no screen to look at');
    final screen = _getDc(0);
    if (screen == 0) throw const ScreenUnavailable('Windows would not open the screen for reading');
    final mem = _createDc(screen);
    final bmp = _createBmp(screen, w, h);
    final old = _select(mem, bmp);
    final info = calloc<Uint8>(48);
    final buf = calloc<Uint8>(w * h * 4);
    try {
      // SRCCOPY | CAPTUREBLT: also the layered windows.
      if (_bitBlt(mem, 0, 0, w, h, screen, 0, 0, 0x40CC0020) == 0) {
        throw const ScreenUnavailable('Windows would not copy the screen (a locked session?)');
      }
      _select(mem, old);
      final bi = info.cast<Int32>();
      bi[0] = 40; // biSize
      bi[1] = w; // biWidth
      bi[2] = -h; // biHeight: negative = rows from the top
      info.cast<Int16>()[6] = 1; // biPlanes
      info.cast<Int16>()[7] = 32; // biBitCount
      bi[4] = 0; // BI_RGB
      final lines = _getBits(mem, bmp, 0, h, buf, info, 0);
      if (lines == 0)
        throw const ScreenUnavailable('Windows would not hand over the screen pixels');
      return RawShot(
        width: w,
        height: h,
        stride: w * 4,
        bytes: Uint8List.fromList(buf.asTypedList(w * h * 4)),
      );
    } finally {
      calloc.free(info);
      calloc.free(buf);
      _deleteObj(bmp);
      _deleteDc(mem);
      _releaseDc(0, screen);
    }
  }

  @override
  Future<(int, int)?> cursor() async {
    _aware();
    final p = calloc<Uint8>(8);
    try {
      if (_getCursor(p) == 0) return null;
      final v = p.cast<Int32>();
      return (v[0], v[1]);
    } finally {
      calloc.free(p);
    }
  }

  @override
  Future<bool> escapeDown() async => _keyState(0x1B) & 0x8000 != 0;

  // ---- SendInput ----

  static const _sizeOfInput = 40;
  static const _mMove = 0x0001, _mAbs = 0x8000, _mVirtual = 0x4000;
  static const _mDown = {'left': 0x0002, 'right': 0x0008, 'middle': 0x0020};
  static const _mUp = {'left': 0x0004, 'right': 0x0010, 'middle': 0x0040};
  static const _mWheel = 0x0800, _mHWheel = 0x1000;
  static const _kUp = 0x0002, _kUnicode = 0x0004, _kExtended = 0x0001;

  void _send(List<List<int>> events) {
    // Each event: [type, a, b, c, d] (mouse: dx, dy, data, flags; key: vk, scan, flags, 0).
    final mem = calloc<Uint8>(_sizeOfInput * events.length);
    try {
      for (var i = 0; i < events.length; i++) {
        final e = events[i];
        final base = mem + i * _sizeOfInput;
        final v = base.cast<Int32>();
        v[0] = e[0];
        if (e[0] == 0) {
          v[2] = e[1]; // dx
          v[3] = e[2]; // dy
          v[4] = e[3]; // mouseData
          v[5] = e[4]; // dwFlags
        } else {
          (base + 8).cast<Uint16>().value = e[1]; // wVk
          (base + 10).cast<Uint16>().value = e[2]; // wScan
          v[3] = e[3]; // dwFlags
        }
      }
      final sent = _sendInput(events.length, mem, _sizeOfInput);
      if (sent != events.length) {
        throw const ScreenUnavailable(
          'Windows refused the input (a window of a higher privilege, or a locked screen, has the focus)',
        );
      }
    } finally {
      calloc.free(mem);
    }
  }

  List<int> _mouse(int flags, {int dx = 0, int dy = 0, int data = 0}) => [0, dx, dy, data, flags];

  List<int> _key(int vk, {bool up = false, bool extended = false}) => [
    1,
    vk,
    0,
    (up ? _kUp : 0) | (extended ? _kExtended : 0),
  ];

  /// The pixel (x, y) of the primary screen as absolute coordinates over the virtual desktop.
  (int, int) _abs(int px, int py) {
    final vx = _metrics(_vx), vy = _metrics(_vy);
    final vw = _metrics(_vw), vh = _metrics(_vh);
    return (winAbsolute(px, vx, vw), winAbsolute(py, vy, vh));
  }

  List<int> _moveTo(double fx, double fy) {
    final (px, py) = (pixelOf(fx, _metrics(_cx)), pixelOf(fy, _metrics(_cy)));
    final (ax, ay) = _abs(px, py);
    return _mouse(_mMove | _mAbs | _mVirtual, dx: ax, dy: ay);
  }

  Future<void> _pause(int ms) => Future<void>.delayed(Duration(milliseconds: ms));

  @override
  Future<void> input(ScreenInput i) async {
    _aware();
    switch (i) {
      case MoveInput():
        _send([_moveTo(i.x, i.y)]);
      case ClickInput():
        _send([_moveTo(i.x, i.y)]);
        await _pause(30);
        for (var n = 0; n < (i.twice ? 2 : 1); n++) {
          _send([_mouse(_mDown[i.button]!), _mouse(_mUp[i.button]!)]);
          if (i.twice && n == 0) await _pause(60);
        }
      case DragInput():
        _send([_moveTo(i.fromX, i.fromY)]);
        await _pause(50);
        _send([_mouse(_mDown['left']!)]);
        const steps = 12;
        for (var s = 1; s <= steps; s++) {
          await _pause(15);
          _send([
            _moveTo(
              i.fromX + (i.toX - i.fromX) * s / steps,
              i.fromY + (i.toY - i.fromY) * s / steps,
            ),
          ]);
        }
        await _pause(30);
        _send([_mouse(_mUp['left']!)]);
      case ScrollInput():
        if (i.x != null && i.y != null) {
          _send([_moveTo(i.x!, i.y!)]);
          await _pause(30);
        }
        if (i.dy != 0) _send([_mouse(_mWheel, data: -i.dy * 120)]);
        if (i.dx != 0) _send([_mouse(_mHWheel, data: i.dx * 120)]);
      case TypeInput():
        for (final unit in i.text.replaceAll('\r\n', '\n').codeUnits) {
          if (unit == 0x0A) {
            _send([_key(0x0D), _key(0x0D, up: true)]);
          } else if (unit == 0x09) {
            _send([_key(0x09), _key(0x09, up: true)]);
          } else {
            _send([
              [1, 0, unit, _kUnicode],
              [1, 0, unit, _kUnicode | _kUp],
            ]);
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
          final u = k.char!.codeUnits.first;
          _send([
            [1, 0, u, _kUnicode],
            [1, 0, u, _kUnicode | _kUp],
          ]);
          return;
        }
        _send([
          for (final m in mods) _key(m.vk, extended: m.extended),
          _key(k.vk, extended: k.extended),
          _key(k.vk, up: true, extended: k.extended),
          for (final m in mods.reversed) _key(m.vk, up: true, extended: m.extended),
        ]);
    }
  }
}
