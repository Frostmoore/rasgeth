// Godot in Settings › Extensions (3.15.0, G41.10), as the page's `GodotTile`: what the engine is,
// whether it is on the server's computer, its download with the bar the job reports (bytes,
// speed, time left), and whether its export templates (1.3 GB, only at the first export, after a
// yes) are there. «Prova il gioco» itself is the page's, inside the Canvas.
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
import 'ext_kit.dart';

/// The tile's state line: «Godot 4.7.2 pronto», or «Non ancora scaricato».
String godotState(AppLocalizations l, GodotState? s) {
  if (s == null) return '';
  return s.found ? l.xtGodotOn(s.version ?? s.wanted) : l.xtGodotOff;
}

class GodotView extends StatefulWidget {
  const GodotView({
    super.key,
    required this.close,
    required this.onChanged,
    this.autoInstall = false,
  });

  /// The card's «Download and connect»: starts the download as the window opens.
  final bool autoInstall;

  final VoidCallback close;
  final Future<void> Function() onChanged;

  @override
  State<GodotView> createState() => _GodotViewState();
}

class _GodotViewState extends State<GodotView> {
  GodotState? _s;
  JobView? _job;
  String? _error;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  RedGiantClient? get _client => AppScope.read(context).client;

  /// «1.3 GB» as Italians write it («1,3 GB»).
  String _num(String size) =>
      Localizations.localeOf(context).languageCode == 'it' ? size.replaceAll('.', ',') : size;

  Future<void> _load() async {
    final c = _client;
    if (c == null) return;
    try {
      final s = await c.godotStatus();
      if (mounted) setState(() => _s = s);
      if (mounted && widget.autoInstall && _job == null && !s.found && s.canDownload)
        await _install();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _install() async {
    final c = _client;
    if (c == null) return;
    setState(() => _error = null);
    try {
      final job = await c.godotInstall();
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
        if (job.state == 'failed') {
          setState(() => _error = job.errorMessage);
        }
        await _load();
        await widget.onChanged();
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
      total != null
          ? l.knUiOf(byteWords(done, lang), byteWords(total, lang))
          : byteWords(done, lang),
      if (step.rate != null) '${byteWords(step.rate!.round(), lang)}/s',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(
            key: const Key('xt-godot-bar'),
            value: pct == null ? null : pct / 100,
            minHeight: 7,
            color: c.accent,
            backgroundColor: c.line,
          ),
        ),
        const SizedBox(height: 5),
        Text(
          '${pct == null ? '' : '$pct% · '}$words',
          key: const Key('xt-godot-bar-words'),
          style: TextStyle(color: c.dim, fontSize: 12.5),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final s = _s;
    if (s == null) {
      return Column(
        children: [
          if (_error != null) AutoNotice(_error!, error: true) else const LinearProgressIndicator(),
        ],
      );
    }
    final running = _job?.running ?? false;
    final step = _job?.steps.where((x) => x.state == 'running').firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          l.xtGodotHelp(_num(s.templatesSize)),
          key: const Key('xt-godot-help'),
          style: TextStyle(color: c.dim, height: 1.45),
        ),
        const SizedBox(height: 10),
        Text(l.xtGodotVersionUsed(s.version ?? s.wanted), style: TextStyle(color: c.text)),
        const SizedBox(height: 4),
        Text(
          s.templates ? l.xtGodotTemplatesOk : l.xtGodotTemplatesNo(_num(s.templatesSize)),
          key: const Key('xt-godot-templates'),
          style: TextStyle(color: c.dim),
        ),
        if (!s.canDownload && !s.found) AutoNotice(l.xtGodotCannot, error: true),
        if (running && step != null) ...[const SizedBox(height: 10), _bar(l, c, step)],
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            if (!s.found && s.canDownload)
              FilledButton(
                key: const Key('xt-godot-install'),
                onPressed: running ? null : _install,
                child: Text(running ? l.xtGodotInstalling : l.xtGodotInstall(s.size)),
              ),
            OutlinedButton(onPressed: widget.close, child: Text(l.xtWzDoneBtn)),
          ],
        ),
      ],
    );
  }
}
