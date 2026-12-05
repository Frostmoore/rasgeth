// The local 3D engine in Settings › Extensions › Generation (3.15.8, G41.14), as the page's
// `LocalEngine` (Media.tsx): what TripoSR is, its size, why it is not offered where it cannot run, and
// its download with the bar the job reports (bytes, speed) and the name of the step it is on.
import 'dart:async';

import 'package:flutter/material.dart';

import '../../api/client.dart';
import '../../api/code.dart' show JobStepView, JobView;
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import '../../ui/chat/file_download.dart' show byteWords;
import '../api/extensions_api.dart';
import '../automations/automation_kit.dart';
import '../system/system_words.g.dart';

/// The page's «why not» words for the reason the server gave.
String triposrWhy(AppLocalizations l, TriposrState s) => switch (s.why) {
  'os' => l.xtTriposrWhy_os,
  'arch' => l.xtTriposrWhy_arch,
  'vram' => l.xtTriposrWhy_vram('${s.minVramGb}', '${s.vramGb}'),
  _ => l.xtTriposrWhy_no_nvidia,
};

class TriposrPanel extends StatefulWidget {
  const TriposrPanel({super.key, required this.status, required this.onDone});

  final TriposrState status;

  /// The download ended well: the setup is read again.
  final Future<void> Function() onDone;

  @override
  State<TriposrPanel> createState() => _TriposrPanelState();
}

class _TriposrPanelState extends State<TriposrPanel> {
  JobView? _job;
  String? _error;
  Timer? _poll;

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  RedGiantClient? get _client => AppScope.read(context).client;

  Future<void> _install() async {
    final c = _client;
    if (c == null) return;
    setState(() => _error = null);
    try {
      final job = await c.triposrInstall();
      if (!mounted) return;
      setState(() => _job = job);
      _watch(job.id);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  /// The job again every second, until it ends.
  void _watch(String id) {
    _poll?.cancel();
    _poll = Timer(const Duration(seconds: 1), () async {
      final c = _client;
      if (c == null) return;
      try {
        final job = await c.job(id);
        if (!mounted) return;
        setState(() => _job = job);
        if (job.running) return _watch(id);
        if (job.state == 'failed') setState(() => _error = job.errorMessage);
        await widget.onDone();
      } on ApiException catch (e) {
        if (mounted) setState(() => _error = e.message);
      }
    });
  }

  Widget _bar(AppLocalizations l, RgColors c, JobStepView step) {
    final total = step.total;
    final done = step.done ?? 0;
    final pct = total != null && total > 0 ? ((done / total) * 100).round().clamp(0, 100) : null;
    final lang = Localizations.localeOf(context).languageCode;
    final words = [
      if (done > 0 || total != null)
        total != null
            ? l.knUiOf(byteWords(done, lang), byteWords(total, lang))
            : byteWords(done, lang),
      if (step.rate != null) '${byteWords(step.rate!.round(), lang)}/s',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          syWord(l, 'job_step_${step.id}') ?? step.id,
          key: const Key('xt-triposr-step'),
          style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 4),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(
            key: const Key('xt-triposr-bar'),
            value: pct == null ? null : pct / 100,
            minHeight: 7,
            color: c.accent,
            backgroundColor: c.line,
          ),
        ),
        const SizedBox(height: 5),
        Text(
          '${pct == null ? '' : '$pct% · '}$words',
          key: const Key('xt-triposr-bar-words'),
          style: TextStyle(color: c.dim, fontSize: 12.5),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final s = widget.status;
    final running = _job?.running ?? false;
    final step = _job?.steps.where((x) => x.state == 'running').firstOrNull;
    final help = TextStyle(color: c.dim, fontSize: 12.5, height: 1.4);
    return Column(
      key: const Key('xt-triposr-engine'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l.xtTriposrIntro('${s.minVramGb}'), style: help),
        const SizedBox(height: 4),
        Text(l.xtTriposrSizeLine('${s.diskGb}', '${s.downloadGb}'), style: help),
        const SizedBox(height: 4),
        Text(l.xtTriposrRemoteNote, style: help),
        if (!s.offered) ...[
          const SizedBox(height: 8),
          AutoNotice(l.xtTriposrNotOffered(triposrWhy(l, s)), error: true),
        ],
        if (running && step != null) ...[const SizedBox(height: 10), _bar(l, c, step)],
        if (_error != null) AutoNotice(_error!, error: true),
        if (s.offered) ...[
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton(
              key: const Key('xt-triposr-install'),
              onPressed: running ? null : _install,
              child: Text(
                running ? l.xtTriposrDownloading : l.xtTriposrDownload('${s.downloadGb}'),
              ),
            ),
          ),
        ],
      ],
    );
  }
}
