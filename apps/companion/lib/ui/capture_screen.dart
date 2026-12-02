// Our own capture screen for the phone (3.15.3): a full-screen preview, a round shutter (a tap is
// a photo, press and hold is a video, released it stops), the camera switch and a close button.
// The camera sits behind [CaptureDriver] so the tap/hold rule ([CaptureSession]) is tested alone.
import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';

import '../l10n/app_localizations.dart';
import 'icons.dart';

/// A file ready to attach: its name and its bytes.
typedef CapturedFile = (String, Uint8List);

/// What the screen needs from a camera.
abstract class CaptureDriver {
  Future<void> init();
  Widget preview();
  Future<CapturedFile> photo();
  Future<void> startVideo();
  Future<CapturedFile> stopVideo();
  Future<void> flip();
  bool get canFlip;
  Future<void> dispose();
}

/// The shutter's rule: a press that ends before [holdAfter] is a photo; one that lasts longer
/// becomes a video from [holdAfter] on, which ends when the finger leaves (or after [maxSeconds]).
class CaptureSession extends ChangeNotifier {
  CaptureSession(
    this.driver, {
    this.holdAfter = const Duration(milliseconds: 350),
    this.maxSeconds = 60,
    required this.onCaptured,
    this.onError,
  });

  final CaptureDriver driver;
  final Duration holdAfter;
  final int maxSeconds;
  final void Function(CapturedFile file) onCaptured;
  final void Function(Object error)? onError;

  bool recording = false;
  int seconds = 0;
  bool _down = false;
  bool _busy = false;
  Timer? _hold;
  Timer? _tick;

  /// The finger touches the shutter.
  void down() {
    if (_down || _busy) return;
    _down = true;
    _hold = Timer(holdAfter, () => unawaited(_startVideo()));
  }

  /// The finger leaves the shutter.
  void up() {
    if (!_down) return;
    _down = false;
    if (recording) {
      unawaited(_stopVideo());
    } else if (_hold?.isActive ?? false) {
      _hold!.cancel();
      unawaited(_photo());
    }
  }

  /// The touch was taken away (the screen closes, a call comes): nothing is kept.
  void cancel() {
    _down = false;
    _hold?.cancel();
    if (recording) unawaited(_stopVideo(keep: false));
  }

  Future<void> _photo() async {
    _busy = true;
    try {
      onCaptured(await driver.photo());
    } on Object catch (e) {
      onError?.call(e);
    } finally {
      _busy = false;
    }
  }

  Future<void> _startVideo() async {
    _busy = true;
    try {
      await driver.startVideo();
    } on Object catch (e) {
      _busy = false;
      onError?.call(e);
      return;
    }
    recording = true;
    seconds = 0;
    notifyListeners();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      seconds++;
      notifyListeners();
      if (seconds >= maxSeconds) {
        _down = false;
        unawaited(_stopVideo());
      }
    });
    // The finger may have left while the camera was starting.
    if (!_down) unawaited(_stopVideo());
  }

  Future<void> _stopVideo({bool keep = true}) async {
    if (!recording) return;
    recording = false;
    _tick?.cancel();
    notifyListeners();
    try {
      final f = await driver.stopVideo();
      if (keep) onCaptured(f);
    } on Object catch (e) {
      onError?.call(e);
    } finally {
      _busy = false;
    }
  }

  @override
  void dispose() {
    _hold?.cancel();
    _tick?.cancel();
    super.dispose();
  }
}

/// The real camera (the `camera` package).
class CameraDriver implements CaptureDriver {
  List<CameraDescription> _cams = const [];
  int _at = 0;
  CameraController? _c;

  @override
  bool get canFlip => _cams.length > 1;

  @override
  Future<void> init() async {
    _cams = await availableCameras();
    if (_cams.isEmpty) throw StateError('no camera');
    final back = _cams.indexWhere((c) => c.lensDirection == CameraLensDirection.back);
    _at = back < 0 ? 0 : back;
    await _open();
  }

  Future<void> _open() async {
    final old = _c;
    _c = null;
    await old?.dispose();
    final c = CameraController(_cams[_at], ResolutionPreset.high, enableAudio: true);
    await c.initialize();
    _c = c;
  }

  @override
  Widget preview() => _c == null ? const SizedBox.shrink() : CameraPreview(_c!);

  Future<CapturedFile> _read(XFile f, String stem, String ext) async {
    final bytes = await f.readAsBytes();
    unawaited(File(f.path).delete().then<void>((_) {}, onError: (_) {}));
    final dot = f.path.lastIndexOf('.');
    final e = dot > f.path.lastIndexOf('/') && dot >= 0 ? f.path.substring(dot) : ext;
    return ('$stem-${DateTime.now().millisecondsSinceEpoch}$e', bytes);
  }

  @override
  Future<CapturedFile> photo() async => _read(await _c!.takePicture(), 'photo', '.jpg');

  @override
  Future<void> startVideo() => _c!.startVideoRecording();

  @override
  Future<CapturedFile> stopVideo() async => _read(await _c!.stopVideoRecording(), 'video', '.mp4');

  @override
  Future<void> flip() async {
    _at = (_at + 1) % _cams.length;
    await _open();
  }

  @override
  Future<void> dispose() async => _c?.dispose();
}

/// Opens the capture screen; the photo or video taken, or null.
Future<CapturedFile?> openCapture(BuildContext context, {CaptureDriver? driver}) =>
    Navigator.of(context).push<CapturedFile>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => CaptureScreen(driver: driver ?? CameraDriver()),
      ),
    );

class CaptureScreen extends StatefulWidget {
  const CaptureScreen({super.key, required this.driver});

  final CaptureDriver driver;

  @override
  State<CaptureScreen> createState() => _CaptureScreenState();
}

class _CaptureScreenState extends State<CaptureScreen> {
  late final CaptureSession _s;
  bool _ready = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _s = CaptureSession(
      widget.driver,
      onCaptured: (f) {
        if (mounted) Navigator.of(context).pop(f);
      },
      onError: (_) {
        if (mounted) setState(() => _failed = true);
      },
    )..addListener(() => setState(() {}));
    unawaited(_open());
  }

  Future<void> _open() async {
    try {
      await widget.driver.init();
      if (mounted) setState(() => _ready = true);
    } on Object {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    _s.cancel();
    _s.dispose();
    unawaited(widget.driver.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      key: const Key('capture-screen'),
      backgroundColor: Colors.black,
      body: SafeArea(
        child: Stack(
          children: [
            Positioned.fill(
              child: _ready && !_failed
                  ? Center(child: widget.driver.preview())
                  : Center(
                      child: _failed
                          ? Text(l.captureFailed, style: const TextStyle(color: Colors.white70))
                          : const RgSpinner(),
                    ),
            ),
            Positioned(
              top: 12,
              left: 16,
              right: 16,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  _RoundButton(
                    key: const Key('capture-close'),
                    tooltip: l.captureClose,
                    icon: RgIcons.x,
                    onTap: () => Navigator.of(context).pop(),
                  ),
                  if (_s.recording)
                    Container(
                      key: const Key('capture-seconds'),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                      decoration: BoxDecoration(
                        color: const Color(0xFFE5483F),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 8,
                            height: 8,
                            decoration: const BoxDecoration(
                              color: Colors.white,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            '${_s.seconds ~/ 60}:${(_s.seconds % 60).toString().padLeft(2, '0')}',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  widget.driver.canFlip && _ready && !_s.recording
                      ? _RoundButton(
                          key: const Key('capture-flip'),
                          tooltip: l.captureFlip,
                          icon: RgIcons.rotate,
                          onTap: () async {
                            await widget.driver.flip();
                            if (mounted) setState(() {});
                          },
                        )
                      : const SizedBox(width: 40),
                ],
              ),
            ),
            Positioned(
              left: 0,
              right: 0,
              bottom: 38,
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: Text(
                      _s.recording ? l.captureHintHold : l.captureHint,
                      style: const TextStyle(
                        color: Colors.white70,
                        fontSize: 12,
                        shadows: [Shadow(blurRadius: 3)],
                      ),
                    ),
                  ),
                  Semantics(
                    button: true,
                    label: l.captureShutter,
                    child: Listener(
                      key: const Key('capture-shutter'),
                      onPointerDown: (_) {
                        if (_ready && !_failed) _s.down();
                      },
                      onPointerUp: (_) => _s.up(),
                      onPointerCancel: (_) => _s.cancel(),
                      child: SizedBox(
                        width: 96,
                        height: 96,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            // The ring fills while the video is held, up to the longest video.
                            TweenAnimationBuilder<double>(
                              tween: Tween(
                                end: _s.recording ? (_s.seconds + 1) / _s.maxSeconds : 0,
                              ),
                              duration: const Duration(seconds: 1),
                              builder: (_, v, _) => SizedBox(
                                width: 96,
                                height: 96,
                                child: CircularProgressIndicator(
                                  key: const Key('capture-ring'),
                                  value: v.clamp(0, 1),
                                  strokeWidth: 5,
                                  color: const Color(0xFFE5483F),
                                  backgroundColor: Colors.white24,
                                ),
                              ),
                            ),
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 120),
                              width: _s.recording ? 52 : 72,
                              height: _s.recording ? 52 : 72,
                              decoration: BoxDecoration(
                                color: _s.recording ? const Color(0xFFE5483F) : Colors.white,
                                borderRadius: BorderRadius.circular(_s.recording ? 12 : 36),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({super.key, required this.tooltip, required this.icon, required this.onTap});

  final String tooltip;
  final RgIcons icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: tooltip,
    child: Material(
      color: const Color(0x99000000),
      shape: const CircleBorder(),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: SizedBox(
          width: 40,
          height: 40,
          child: Center(child: RgIcon(icon, size: 20, color: Colors.white)),
        ),
      ),
    ),
  );
}
