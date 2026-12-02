// A program on the server's computer in Settings › Connections (Blender, LibreOffice, ffmpeg,
// Scribus), as the page's `ProgramTile` window: what it is for, where it is, its download with the
// bar the job reports (bytes, speed). Godot and Pixelorama have their own windows.
import 'dart:async';

import 'package:flutter/material.dart';

import '../../api/client.dart';
import '../../api/code.dart' show JobStepView, JobView;
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import '../../ui/chat/file_download.dart' show byteWords;
import '../../ui/icons.dart';
import '../api/extensions_api.dart';
import '../automations/automation_kit.dart';
import 'ext_kit.dart';

/// The drawn icon of each program (never its brand logo).
RgIcons programIcon(String id) => switch (id) {
  'blender' => RgIcons.box,
  'libreoffice' => RgIcons.file,
  'ffmpeg' => RgIcons.wave,
  _ => RgIcons.book,
};

/// What each program is for, in the page's words.
String programText(AppLocalizations l, String id) => switch (id) {
  'blender' => l.xtCapProgramBlender,
  'libreoffice' => l.xtCapProgramLibreoffice,
  'ffmpeg' => l.xtCapProgramFfmpeg,
  _ => l.xtCapProgramScribus,
};

/// The card's state line: «Collegato · 5.2.3», «Collegato», or «Non disponibile su questo computer».
String? programState(AppLocalizations l, ProgramInfo p) {
  if (p.found) {
    final v = p.version;
    return v == null || v.isEmpty ? l.xtCapLinkedPlain : l.xtCapLinkedProgram(v);
  }
  return p.canDownload ? null : l.xtCapNotAvailable;
}

class ProgramView extends StatefulWidget {
  const ProgramView({
    super.key,
    required this.id,
    required this.close,
    required this.onChanged,
    this.autoInstall = false,
  });

  final String id;

  /// The card's «Download and connect»: starts the download as the window opens.
  final bool autoInstall;

  final VoidCallback close;
  final Future<void> Function() onChanged;

  @override
  State<ProgramView> createState() => _ProgramViewState();
}

class _ProgramViewState extends State<ProgramView> {
  ProgramInfo? _p;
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

  Future<void> _load() async {
    final c = _client;
    if (c == null) return;
    try {
      final p = (await c.programs()).where((x) => x.id == widget.id).firstOrNull;
      if (!mounted) return;
      setState(() => _p = p);
      if (p != null && widget.autoInstall && _job == null && !p.found && p.canDownload) {
        await _install();
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _install() async {
    final c = _client;
    if (c == null) return;
    setState(() => _error = null);
    try {
      final job = await c.installProgram(widget.id);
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
            key: const Key('xt-program-bar'),
            value: pct == null ? null : pct / 100,
            minHeight: 7,
            color: c.accent,
            backgroundColor: c.line,
          ),
        ),
        const SizedBox(height: 5),
        Text(
          '${pct == null ? '' : '$pct% · '}$words',
          key: const Key('xt-program-bar-words'),
          style: TextStyle(color: c.dim, fontSize: 12.5),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final p = _p;
    if (p == null) {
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
        Text(programText(l, p.id), style: TextStyle(color: c.dim, height: 1.45)),
        if (p.found && p.where != null) ...[
          const SizedBox(height: 10),
          Text(
            l.xtCapProgramWhere(p.where!),
            key: const Key('xt-program-where'),
            style: TextStyle(color: c.text),
          ),
        ],
        if (!p.canDownload && !p.found) AutoNotice(l.xtCapNotAvailable, error: true),
        if (running && step != null) ...[const SizedBox(height: 10), _bar(l, c, step)],
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            if (!p.found && p.canDownload)
              FilledButton(
                key: const Key('xt-program-install'),
                onPressed: running ? null : _install,
                child: Text(running ? l.xtCapDownloading : l.xtCapDownloadLink(p.size)),
              ),
            OutlinedButton(onPressed: widget.close, child: Text(l.xtWzDoneBtn)),
          ],
        ),
      ],
    );
  }
}
