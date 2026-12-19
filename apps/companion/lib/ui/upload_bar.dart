// The attachment being sent (p3.18.4), as the page's `UploadProgress` (Composer.tsx): a bar above
// the message box with the bytes done and total, the rate and the seconds left; nothing when no
// file is going. [UploadTracker] makes the `Upload` that `packMessage` calls and feeds the bar.
import 'package:flutter/material.dart';

import '../api/attachments.dart';
import '../api/client.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';

/// The state of the file going now.
class UploadState {
  const UploadState(this.done, this.total, {this.rate, this.secondsLeft});

  final int done;
  final int total;

  /// Bytes per second, once a second has passed.
  final double? rate;
  final double? secondsLeft;

  double get fraction => total <= 0 ? 0 : (done / total).clamp(0, 1).toDouble();
}

/// Sends files one at a time and tells [onChange] how the one going is doing (null: none).
class UploadTracker {
  UploadTracker(this.onChange, {DateTime Function()? now}) : _now = now ?? DateTime.now;

  final void Function(UploadState? state) onChange;
  final DateTime Function() _now;

  /// The `Upload` of [client] into [scope]'s workspace.
  Upload into(RedGiantClient client, String scope) =>
      (path, body, size) => run(size, (onProgress) {
        return client.uploadStream(scope, path, body, size, onProgress: onProgress);
      });

  /// Runs one upload, reporting its progress; the bar is cleared when it ends, well or not.
  Future<void> run(
    int size,
    Future<void> Function(void Function(int sent, int total) onProgress) go,
  ) async {
    final start = _now();
    onChange(UploadState(0, size));
    try {
      await go((sent, total) {
        final secs = _now().difference(start).inMilliseconds / 1000;
        final rate = secs > 1 ? sent / secs : null;
        onChange(
          UploadState(
            sent,
            total,
            rate: rate,
            secondsLeft: rate == null ? null : (total - sent).clamp(0, total) / rate,
          ),
        );
      });
    } finally {
      onChange(null);
    }
  }
}

String _bytes(num n) => n < 1024
    ? '${n.round()} B'
    : n < 1048576
    ? '${(n / 1024).round()} KB'
    : n < 1073741824
    ? '${(n / 1048576).toStringAsFixed(1)} MB'
    : '${(n / 1073741824).toStringAsFixed(2)} GB';

/// The bar with its words; nothing while no file goes.
class UploadBar extends StatelessWidget {
  const UploadBar({super.key, required this.state});

  final UploadState? state;

  @override
  Widget build(BuildContext context) {
    final p = state;
    if (p == null) return const SizedBox.shrink();
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final words = [
      '${_bytes(p.done)} / ${_bytes(p.total)}',
      if (p.rate != null) '${_bytes(p.rate!)}/s',
      if (p.secondsLeft != null) l.attachmentSecondsLeft('${p.secondsLeft!.ceil()}'),
    ].join(' · ');
    return Padding(
      key: const Key('upload-bar'),
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 4,
        children: [
          Text(l.attachmentSending, style: TextStyle(color: c.dim, fontSize: 12)),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(
              key: const Key('upload-bar-fill'),
              value: p.fraction,
              minHeight: 6,
              backgroundColor: c.line,
              color: c.accent,
            ),
          ),
          Text(
            words,
            key: const Key('upload-bar-words'),
            style: TextStyle(color: c.dim, fontSize: 11),
          ),
        ],
      ),
    );
  }
}
