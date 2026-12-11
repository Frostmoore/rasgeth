// «Mostra tutto» (p3.15.15, the page's `ShowAll.tsx`): a text or a tool's data was cut for the
// conversation's view to keep it light; the whole event is read on demand and takes its place.
import 'package:flutter/material.dart';

import '../../api/conversation.dart';
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';

class ShowWhole extends StatefulWidget {
  const ShowWhole({super.key, required this.sessionId, required this.seqs, this.read});

  final String sessionId;
  final List<int> seqs;

  /// Where the whole event comes from; default the server (tests pass their own).
  final Future<List<RgEvent>> Function(List<int> seqs)? read;

  @override
  State<ShowWhole> createState() => _ShowWholeState();
}

class _ShowWholeState extends State<ShowWhole> {
  bool _busy = false;
  bool _bad = false;

  Future<void> _go() async {
    final app = AppScope.maybeRead(context);
    setState(() {
      _busy = true;
      _bad = false;
    });
    try {
      final whole = widget.read != null
          ? await widget.read!(widget.seqs)
          : [
              for (final seq in widget.seqs)
                RgEvent.fromJson(await app!.client!.sessionEvent(widget.sessionId, seq)),
            ];
      app?.live.replaceEvents(widget.sessionId, whole);
    } on Object {
      if (mounted) setState(() => _bad = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 2, bottom: 4),
      child: Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 6,
        children: [
          Text(l.cvShowAllCut, style: TextStyle(color: c.dim, fontSize: 12)),
          TextButton(
            key: const Key('show-whole'),
            onPressed: _busy ? null : _go,
            child: Text(_bad ? '${l.cvShowWhole} !' : l.cvShowWhole),
          ),
        ],
      ),
    );
  }
}
