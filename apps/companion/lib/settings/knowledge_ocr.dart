// Asking the person about the document reader (3.14.0), as the page does (KnowledgeOcrAsk.tsx):
// when documents wait for reading (scans and photos, `needs_ocr`) and no reader is ready, a card
// says what happened and offers the two readers with what each downloads and does; one button
// downloads the chosen one (its bar is the same job view as every download). `KbOcrChoice` is the
// same two choices in Settings > Knowledge.
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart';
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/icons.dart';
import 'api/knowledge_api.dart';
import 'knowledge_kit.dart';

/// The languages the simple reader is given when the person had not chosen any.
List<String> kbSimpleLanguages(List<String> have) =>
    have.length == 1 && have.first == 'eng' ? const ['ita', 'eng'] : have;

String _gb(AppLocalizations l, int mb) => kbNum(l, double.parse((mb / 1000).toStringAsFixed(1)));

/// The two readers as two drawn tiles: the one with a model (recommended) and the simple one.
class KbOcrChoice extends StatelessWidget {
  const KbOcrChoice({
    super.key,
    required this.value,
    required this.onChanged,
    this.keyPrefix = 'kb-ocr-engine',
  });

  /// `model` or `simple`.
  final String? value;
  final ValueChanged<String> onChanged;

  /// The tiles' keys are `<prefix>-model` and `<prefix>-simple`.
  final String keyPrefix;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return KbTiles(
      minWidth: 240,
      children: [
        KbTile(
          key: Key('$keyPrefix-model'),
          icon: RgIcons.cpu,
          title: l.knOcModelTitle,
          badge: l.knOcRecommended,
          text:
              '${l.knOcModelWhat(_gb(l, kbOcrModelMb))}\n'
              '${l.knOcModelDoes}\n${l.knOcModelSlow}',
          on: value == 'model',
          onTap: () => onChanged('model'),
        ),
        KbTile(
          key: Key('$keyPrefix-simple'),
          icon: RgIcons.image,
          title: l.knOcSimpleTitle,
          badge: l.knOcSmall,
          text: '${l.knOcSimpleWhat('$kbOcrSimpleMb')}\n${l.knOcSimpleDoes}',
          on: value == 'simple',
          onTap: () => onChanged('simple'),
        ),
      ],
    );
  }
}

/// The card: shown while documents wait and no reader is ready (or while the one chosen
/// downloads). It follows the server by itself, so it can sit in a collection's window too.
class KbOcrAsk extends StatefulWidget {
  const KbOcrAsk({super.key, this.poll = true, this.onChanged});

  final bool poll;
  final Future<void> Function()? onChanged;

  @override
  State<KbOcrAsk> createState() => _KbOcrAskState();
}

class _KbOcrAskState extends State<KbOcrAsk> {
  KbStatus? _st;
  List<KbJob> _jobs = const [];
  String _engine = 'model';
  bool _busy = false;
  String? _error;
  Timer? _timer;

  RedGiantClient? get _c => AppScope.read(context).client;

  @override
  void initState() {
    super.initState();
    unawaited(_tick());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _tick() async {
    final c = _c;
    if (c == null) return;
    try {
      final st = await c.knowledgeStatus();
      final jobs = await c.knowledgeJobs();
      if (!mounted) return;
      setState(() {
        _st = st;
        _jobs = [
          for (final j in jobs)
            if (kbIsOcrJob(j)) j,
        ];
      });
    } on Exception {
      // The page's own error line says it; the card just waits.
    }
    if (!mounted || !widget.poll) return;
    _timer?.cancel();
    _timer = Timer(
      Duration(seconds: _jobs.any((j) => j.running) ? 1 : 5),
      () => unawaited(_tick()),
    );
  }

  Future<void> _start(KbStatus st) async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.setKnowledgeSettings({
        'ocr': {
          'on': true,
          'engine': _engine,
          'languages': _engine == 'simple' ? kbSimpleLanguages(st.ocrLanguages) : st.ocrLanguages,
        },
      });
      await _tick();
      await widget.onChanged?.call();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final st = _st;
    if (st == null) return const SizedBox.shrink();
    final running = _jobs.any((j) => j.running);
    final ready = st.ocrOn && st.ocrReady;
    if (!running && !st.ocrDownloading && (st.ocrWaiting == 0 || ready)) {
      return const SizedBox.shrink();
    }
    final downloading = running || st.ocrDownloading;
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final n = kbNum(l, st.ocrWaiting);
    return KbBox(
      key: const Key('kb-ocr-ask'),
      tone: c.warn,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            RgIcon(RgIcons.image, size: 22, color: c.warnText),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l.knOcAskTitle(n),
                    style: TextStyle(fontWeight: FontWeight.w800, color: c.text),
                  ),
                  KbLine(l.knOcAskText),
                ],
              ),
            ),
          ],
        ),
        if (!downloading) ...[
          const SizedBox(height: 4),
          KbOcrChoice(
            keyPrefix: 'kb-ocr-ask-engine',
            value: _engine,
            onChanged: (e) => setState(() => _engine = e),
          ),
        ],
        if (_error != null) KbLine(_error!, error: true),
        if (downloading) ...[
          KbLine(l.knOcAskGoing, dim: true),
          for (final j in _jobs.where((j) => j.running)) KbJobView(job: j),
        ] else
          KbActs(
            children: [
              FilledButton(
                key: const Key('kb-ocr-ask-go'),
                onPressed: _busy ? null : () => _start(st),
                child: Text(
                  _engine == 'model' ? l.knOcAskGoModel(_gb(l, kbOcrModelMb)) : l.knOcAskGoSimple,
                ),
              ),
            ],
          ),
      ],
    );
  }
}
