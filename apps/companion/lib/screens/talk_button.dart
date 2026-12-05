// «Press and talk»: the microphone, held down while speaking. While it is held a bubble above it
// shows that Rasgeth is listening (a pulse, the time, what to do); sliding up to the lock puts the
// recording «hands-free»: the finger can leave, and the bubble gets Stop and Discard buttons.
// The same gestures work with a finger and with the mouse.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../mascot/mascot_source.dart' show MascotScope;
import '../theme/colors.dart';
import '../ui/icons.dart';
import '../voice/voice_controller.dart';

/// How far up (logical pixels, from where the press began) the lock is reached, and how far to
/// the left the recording is thrown away.
const double kTalkLockReach = 70;
const double kTalkCancelReach = 90;

/// What the bubble shows, shared with the button's gesture.
class _TalkUi extends ChangeNotifier {
  bool locked = false;
  bool cancelling = false;
  double lift = 0;
  Duration elapsed = Duration.zero;

  void changed() => notifyListeners();
}

class TalkButton extends StatefulWidget {
  const TalkButton({
    super.key,
    this.size = 40,
    required this.onStart,
    required this.onEnd,
    required this.onCancel,
    required this.onTap,
  });

  final double size;

  /// Recording starts (the finger is down).
  final VoidCallback onStart;

  /// Recording ends, to be written down (released, or Stop when locked).
  final VoidCallback onEnd;

  /// Recording is thrown away.
  final VoidCallback onCancel;
  final VoidCallback onTap;

  @override
  State<TalkButton> createState() => _TalkButtonState();
}

class _TalkButtonState extends State<TalkButton> {
  final LayerLink _link = LayerLink();
  final _TalkUi _ui = _TalkUi();
  OverlayEntry? _entry;
  Timer? _clock;
  final Stopwatch _watch = Stopwatch();
  VoiceController? _voice;
  bool _held = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final v = AppScope.of(context).voice;
    if (!identical(v, _voice)) {
      _voice?.removeListener(_voiceChanged);
      _voice = v..addListener(_voiceChanged);
    }
  }

  @override
  void dispose() {
    _voice?.removeListener(_voiceChanged);
    _hide();
    _ui.dispose();
    super.dispose();
  }

  /// A recording that ends by itself (an error) closes the locked bubble.
  void _voiceChanged() {
    if (_ui.locked && !(_voice?.recording ?? false)) _hide();
  }

  void _show() {
    _ui
      ..locked = false
      ..cancelling = false
      ..lift = 0
      ..elapsed = Duration.zero;
    _watch
      ..reset()
      ..start();
    _clock?.cancel();
    _clock = Timer.periodic(const Duration(milliseconds: 250), (_) {
      _ui.elapsed = _watch.elapsed;
      _ui.changed();
    });
    _entry?.remove();
    _entry = OverlayEntry(
      builder: (_) => _TalkBubble(
        link: _link,
        ui: _ui,
        voice: _voice!,
        onStop: _stopLocked,
        onDiscard: _discardLocked,
      ),
    );
    Overlay.of(context, rootOverlay: true).insert(_entry!);
  }

  void _hide() {
    _clock?.cancel();
    _clock = null;
    _watch.stop();
    _entry?.remove();
    _entry?.dispose();
    _entry = null;
    _ui
      ..locked = false
      ..cancelling = false
      ..lift = 0;
  }

  void _down() {
    _held = true;
    _show();
    widget.onStart();
  }

  void _move(LongPressMoveUpdateDetails d) {
    if (!_held || _ui.locked) return;
    final up = (-d.offsetFromOrigin.dy / kTalkLockReach).clamp(0.0, 1.0);
    final left = -d.offsetFromOrigin.dx > kTalkCancelReach;
    if (up >= 1) {
      _ui
        ..locked = true
        ..cancelling = false
        ..lift = 1;
      unawaited(HapticFeedback.mediumImpact());
    } else {
      _ui
        ..lift = up
        ..cancelling = left;
    }
    _ui.changed();
  }

  void _up() {
    if (!_held) return;
    _held = false;
    if (_ui.locked) return; // hands-free: it goes on until Stop
    final cancel = _ui.cancelling;
    _hide();
    if (cancel) {
      widget.onCancel();
    } else {
      widget.onEnd();
    }
  }

  void _cancelled() {
    if (!_held) return;
    _held = false;
    if (_ui.locked) return;
    _hide();
    widget.onCancel();
  }

  void _stopLocked() {
    _hide();
    widget.onEnd();
  }

  void _discardLocked() {
    _hide();
    widget.onCancel();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final v = AppScope.of(context).voice;
    return ListenableBuilder(
      listenable: Listenable.merge([v, _ui]),
      builder: (context, _) {
        final label = v.transcribing
            ? l.voiceWriting
            : _ui.locked && v.recording
            ? l.voiceRecordingLocked
            : v.recording
            ? l.voiceRecordingNow
            : l.voiceHoldToTalk;
        return CompositedTransformTarget(
          link: _link,
          child: Semantics(
            button: true,
            label: label,
            child: Tooltip(
              message: label,
              child: GestureDetector(
                key: const Key('composer-talk'),
                onTap: widget.onTap,
                onLongPressStart: (_) => _down(),
                onLongPressMoveUpdate: _move,
                onLongPressEnd: (_) => _up(),
                onLongPressCancel: _cancelled,
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 150),
                  width: widget.size,
                  height: widget.size,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: v.recording ? c.err.withValues(alpha: .14) : Colors.transparent,
                  ),
                  child: Center(
                    child: v.transcribing
                        ? RgSpinner(size: 20, color: v.recording ? c.err : c.dim)
                        : RgIcon(RgIcons.mic, size: 20, color: v.recording ? c.err : c.dim),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// The bubble above the microphone, in the overlay.
class _TalkBubble extends StatefulWidget {
  const _TalkBubble({
    required this.link,
    required this.ui,
    required this.voice,
    required this.onStop,
    required this.onDiscard,
  });

  final LayerLink link;
  final _TalkUi ui;
  final VoiceController voice;
  final VoidCallback onStop;
  final VoidCallback onDiscard;

  @override
  State<_TalkBubble> createState() => _TalkBubbleState();
}

class _TalkBubbleState extends State<_TalkBubble> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still =
        (MediaQuery.maybeDisableAnimationsOf(context) ?? false) ||
        (MascotScope.maybeOf(context)?.reduceMotion ?? false);
    if (still) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      _pulse.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  static String _clock(Duration d) {
    final m = d.inMinutes.toString().padLeft(2, '0');
    final s = (d.inSeconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final ui = widget.ui;
    return Positioned(
      left: 0,
      top: 0,
      child: CompositedTransformFollower(
        link: widget.link,
        showWhenUnlinked: false,
        targetAnchor: Alignment.topRight,
        followerAnchor: Alignment.bottomRight,
        offset: const Offset(0, -8),
        child: ListenableBuilder(
          listenable: Listenable.merge([ui, widget.voice]),
          builder: (context, _) {
            final locked = ui.locked;
            final hint = ui.cancelling ? l.voiceReleaseToCancel : l.voiceReleaseToFinish;
            final dot = AnimatedBuilder(
              animation: _pulse,
              builder: (context, _) => Container(
                width: 14 + 6 * _pulse.value,
                height: 14 + 6 * _pulse.value,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: c.err.withValues(alpha: .35 + .65 * (1 - _pulse.value)),
                ),
              ),
            );
            final time = Text(
              _clock(ui.elapsed),
              key: const Key('talk-time'),
              style: TextStyle(
                color: c.text,
                fontSize: 22,
                fontWeight: FontWeight.w600,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            );
            final bubble = Material(
              key: const Key('talk-bubble'),
              color: c.panel,
              elevation: 6,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(18),
                side: BorderSide(color: locked ? c.accent : c.line),
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 240, maxWidth: 300),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: locked
                      ? Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _RoundAction(
                              key: const Key('talk-locked-cancel'),
                              icon: RgIcons.trash,
                              label: l.voiceDiscard,
                              color: c.dim,
                              onTap: widget.onDiscard,
                            ),
                            const SizedBox(width: 12),
                            SizedBox(width: 24, height: 24, child: Center(child: dot)),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  time,
                                  Text(
                                    l.voiceRecordingLocked,
                                    style: TextStyle(color: c.dim, fontSize: 12.5),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            _RoundAction(
                              key: const Key('talk-locked-stop'),
                              icon: RgIcons.stop,
                              label: l.voiceStopAndWrite,
                              color: c.err,
                              filled: true,
                              onTap: widget.onStop,
                            ),
                          ],
                        )
                      : Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SizedBox(width: 24, height: 24, child: Center(child: dot)),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  time,
                                  Text(
                                    l.voiceSlideToLock,
                                    key: const Key('talk-hint-lock'),
                                    style: TextStyle(color: c.dim, fontSize: 12.5),
                                  ),
                                  Text(
                                    hint,
                                    key: const Key('talk-hint-release'),
                                    style: TextStyle(
                                      color: ui.cancelling ? c.err : c.dim,
                                      fontSize: 12.5,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                ),
              ),
            );
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Semantics(liveRegion: true, container: true, child: bubble),
                if (!locked) ...[
                  const SizedBox(height: 8),
                  Padding(
                    padding: const EdgeInsets.only(right: 2),
                    child: Semantics(
                      label: l.voiceLockTarget,
                      child: Container(
                        key: const Key('talk-lock-target'),
                        width: 44,
                        height: 44 + 16 * ui.lift,
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(22),
                          color: Color.lerp(c.panel, c.accent, ui.lift * .6),
                          border: Border.all(color: ui.lift > .5 ? c.accent : c.line),
                        ),
                        child: Center(
                          child: RgIcon(
                            RgIcons.lock,
                            size: 20,
                            color: ui.lift > .5 ? c.text : c.dim,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

class _RoundAction extends StatelessWidget {
  const _RoundAction({
    super.key,
    required this.icon,
    required this.label,
    required this.color,
    required this.onTap,
    this.filled = false,
  });

  final RgIcons icon;
  final String label;
  final Color color;
  final bool filled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Tooltip(
        message: label,
        child: InkResponse(
          onTap: onTap,
          radius: 28,
          child: Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: filled ? color : Colors.transparent,
              border: Border.all(color: color),
            ),
            child: Center(child: RgIcon(icon, size: 20, color: filled ? Colors.white : color)),
          ),
        ),
      ),
    );
  }
}
