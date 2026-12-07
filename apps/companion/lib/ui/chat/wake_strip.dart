// The agent's wakes waiting in a conversation (2026-12-07), as the page's WakeStrip.tsx: its
// timers and the commands it watches, with «Ferma i risvegli» (`wakes.cancel`). Nothing shows when
// none is waiting.
import 'package:flutter/material.dart';

import '../../api/live_model.dart';
import '../../api/parallel.dart';
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import 'command_strip.dart' show hms;

class WakeStrip extends StatelessWidget {
  const WakeStrip({super.key, required this.sessionId, required this.view});

  final String sessionId;
  final SessionView view;

  @override
  Widget build(BuildContext context) {
    final rows = wakeRows(view.events);
    if (rows.isEmpty) return const SizedBox.shrink();
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final what = rows
        .map(
          (r) => r.kind == 'timer'
              ? l.cvWakeTimerAt(hms(r.dueAt ?? ''), r.why ?? '')
              : l.cvWakeWatchOn(r.commandId ?? ''),
        )
        .join(' · ');
    return Container(
      key: const Key('wake-strip'),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: c.panel2,
        border: Border(bottom: BorderSide(color: c.line)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              '${l.cvWakesWaiting('${rows.length}')}: $what',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: c.dim, fontSize: 12),
            ),
          ),
          const SizedBox(width: 8),
          TextButton(
            key: const Key('wake-stop'),
            onPressed: () => AppScope.of(context).cancelWakes(sessionId),
            child: Text(l.cvWakesStop, style: TextStyle(color: c.err, fontSize: 12)),
          ),
        ],
      ),
    );
  }
}
