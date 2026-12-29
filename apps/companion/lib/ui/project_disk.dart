// The disk (p3.20.9, the person: one Rust project grew to 270 GB before anyone noticed). The page's
// `DiskWarning.tsx`: how much a project takes (every agent's worktree included) with its biggest
// folders, and the two thresholds at which the person is told, saved when the finger lets go.
import 'package:flutter/material.dart';

import '../api/conversation.dart';
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import 'dialogs.dart';

/// «73 GB», «2.4 GB», «640 MB».
String sizeWord(int bytes) {
  const gb = 1024 * 1024 * 1024;
  if (bytes >= 10 * gb) return '${(bytes / gb).round()} GB';
  if (bytes >= gb) return '${(bytes / gb).toStringAsFixed(1)} GB';
  return '${(bytes / (1024 * 1024)).round().clamp(1, 1 << 30)} MB';
}

/// The project's size line and its biggest folders; the line that says it is not measured yet.
class ProjectSizeLine extends StatelessWidget {
  const ProjectSizeLine({super.key, required this.project});

  final Project project;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final bytes = project.sizeBytes;
    if (bytes == null) {
      return Text(l.dwNotMeasured, style: TextStyle(color: c.dim, fontSize: 12.5));
    }
    final top = project.sizeTop.map((f) => '${f.path} ${sizeWord(f.bytes)}').join(', ');
    return Text(
      '${l.dwSize(sizeWord(bytes))}${top.isEmpty ? '' : ' · ${l.dwSizeTop(top)}'}',
      key: Key('disk-size-${project.id}'),
      style: TextStyle(color: c.text, fontSize: 13.5),
    );
  }
}

/// The two thresholds, as sliders in steps.
class DiskWarnTile extends StatefulWidget {
  const DiskWarnTile({super.key});

  @override
  State<DiskWarnTile> createState() => _DiskWarnTileState();
}

class _DiskWarnTileState extends State<DiskWarnTile> {
  int? _projectGb;
  int? _diskPct;
  bool _saved = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    try {
      final v = await c.diskWarning();
      if (mounted) {
        setState(() {
          _projectGb = v.projectGb;
          _diskPct = v.diskPct;
        });
      }
    } on Object {
      // The sliders stay away: the server is older than this.
    }
  }

  Future<void> _save() async {
    final c = AppScope.read(context).client;
    final g = _projectGb;
    final d = _diskPct;
    if (c == null || g == null || d == null) return;
    try {
      await c.setDiskWarning(g, d);
      if (mounted) setState(() => _saved = true);
    } on Object {
      if (mounted) await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final g = _projectGb;
    final d = _diskPct;
    if (g == null || d == null) return const SizedBox.shrink();
    Widget slider(
      Key key,
      String title,
      String shown,
      double value,
      double min,
      double max,
      int divisions,
      String help,
      void Function(double) change,
    ) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                title,
                style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
              ),
            ),
            Text(
              shown,
              style: TextStyle(color: c.accent, fontWeight: FontWeight.w700),
            ),
          ],
        ),
        Slider(
          key: key,
          value: value,
          min: min,
          max: max,
          divisions: divisions,
          activeColor: c.accent,
          inactiveColor: c.line,
          label: shown,
          onChanged: (v) => setState(() {
            change(v);
            _saved = false;
          }),
          onChangeEnd: (_) => _save(),
        ),
        Text(help, style: TextStyle(color: c.dim, fontSize: 12.5)),
      ],
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        slider(
          const Key('disk-warn-project'),
          l.dwProject,
          l.dwGb('$g'),
          g.clamp(10, 500).toDouble(),
          10,
          500,
          49,
          l.dwProjectHelp,
          (v) => _projectGb = v.round(),
        ),
        const SizedBox(height: 12),
        slider(
          const Key('disk-warn-disk'),
          l.dwDisk,
          l.dwPct('$d'),
          d.clamp(50, 95).toDouble(),
          50,
          95,
          9,
          l.dwDiskHelp,
          (v) => _diskPct = v.round(),
        ),
        if (_saved)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              l.dwSaved,
              key: const Key('disk-warn-saved'),
              style: TextStyle(color: c.dim, fontSize: 12.5),
            ),
          ),
      ],
    );
  }
}

/// The project menu's «Disk»: its size and the thresholds, in our window.
Future<void> askProjectDisk(BuildContext context, Project p) => showRgWindow<void>(
  context: context,
  builder: (context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      key: const Key('project-disk-window'),
      title: Text(p.name),
      content: SizedBox(
        width: 460,
        child: SingleChildScrollView(
          child: Builder(
            builder: (context) {
              // The project as the app reads it now.
              final now = AppScope.of(context).projects.where((x) => x.id == p.id).firstOrNull ?? p;
              return Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ProjectSizeLine(project: now),
                  const SizedBox(height: 16),
                  const DiskWarnTile(),
                ],
              );
            },
          ),
        ),
      ),
      actions: [
        TextButton(
          key: const Key('project-disk-close'),
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l.close),
        ),
      ],
    );
  },
);
