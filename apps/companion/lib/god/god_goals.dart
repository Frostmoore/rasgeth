// God's goals, «Fallo tu» and «Sposta in…» in «Oggi» (p3.17.1, P.9-P.11; the page's
// components/GodGoals.tsx): the goals the person set with a bar read from the real work (add in
// words, edit, link, close after a window of ours), God working at the person's tap with a way to
// its topic, and the picker of the mailbox's folders (our own list, never a native select).
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart' show ApiException, RedGiantClient;
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/dialogs.dart' show askConfirm, askText, showRgWindow;
import 'god_api.dart';
import 'god_models.dart';

/// A drawn bar: the share of the linked work that is closed (empty when there is nothing to count).
class GoalBar extends StatelessWidget {
  const GoalBar({super.key, required this.percent, required this.label});

  final int? percent;
  final String label;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Semantics(
      label: label,
      value: percent == null ? null : '$percent%',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(4),
        child: LinearProgressIndicator(
          value: (percent ?? 0) / 100,
          minHeight: 8,
          backgroundColor: c.line,
          color: c.accent,
        ),
      ),
    );
  }
}

String _two(int n) => n.toString().padLeft(2, '0');
String _day(DateTime d) => '${_two(d.day)}/${_two(d.month)}';

String _stateWords(AppLocalizations l, String state) => switch (state) {
  'moving' => l.godGoalStateMoving,
  'still' => l.godGoalStateStill,
  'complete' => l.godGoalStateComplete,
  'no_tasks' => l.godGoalStateNoTasks,
  _ => l.godGoalStateUnlinked,
};

/// The goals in «Oggi», with a line to add one in words.
class GodGoalsView extends StatefulWidget {
  const GodGoalsView({
    super.key,
    required this.client,
    required this.goals,
    required this.onChanged,
    this.choices = const [],
  });

  final RedGiantClient client;
  final List<GodGoal> goals;
  final VoidCallback onChanged;

  /// The topics and projects the person may still link to a goal.
  final List<GoalLink> choices;

  @override
  State<GodGoalsView> createState() => _GodGoalsViewState();
}

class _GodGoalsViewState extends State<GodGoalsView> {
  final _title = TextEditingController();
  final _due = TextEditingController();
  final _checkin = TextEditingController();
  String? _err;
  String? _linking;

  @override
  void dispose() {
    _title.dispose();
    _due.dispose();
    _checkin.dispose();
    super.dispose();
  }

  Future<bool> _run(Future<void> Function() f) async {
    final l = AppLocalizations.of(context);
    try {
      setState(() => _err = null);
      await f();
      widget.onChanged();
      return true;
    } on ApiException catch (e) {
      if (mounted) setState(() => _err = l.godGoalUnclear(e.message));
      return false;
    }
  }

  Future<String?> _ask(String title, String value) => askText(
    context,
    title: title,
    initial: value,
    yes: 'OK',
    fieldKey: const Key('god-goal-dialog'),
  );

  Future<void> _edit(GodGoal g) async {
    final l = AppLocalizations.of(context);
    final words = await _ask(l.godGoalEdit, g.title);
    if (words == null || !mounted) return;
    // Empty keeps the due day and the rhythm: only words the person wrote are read as new ones.
    final due = await _ask(l.godGoalDueHint, '');
    if (!mounted) return;
    final checkin = await _ask(l.godGoalCheckinHint, '');
    await _run(
      () => widget.client.editGodGoal(
        g.id,
        title: words.trim().isEmpty || words.trim() == g.title ? null : words.trim(),
        due: (due ?? '').trim().isEmpty ? null : due!.trim(),
        checkin: (checkin ?? '').trim().isEmpty ? null : checkin!.trim(),
      ),
    );
  }

  Future<void> _close(GodGoal g) async {
    final l = AppLocalizations.of(context);
    final yes = await askConfirm(
      context,
      title: l.godGoalCloseAsk(g.title),
      body: '',
      yes: l.godGoalClose,
    );
    if (yes) await _run(() => widget.client.closeGodGoal(g.id));
  }

  Map<String, List<String>> _links(GodGoal g, {GoalLink? without, GoalLink? add}) => {
    for (final k in const ['topics', 'projects', 'tasks'])
      k: [
        for (final id in g.ids(k))
          if (!(without != null && without.kind == k && without.id == id)) id,
        if (add != null && add.kind == k) add.id,
      ],
  };

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Column(
      key: const Key('god-goals'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 6,
      children: [
        Text(
          l.godGoalsTitle,
          style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
        ),
        if (widget.goals.isEmpty)
          Text(l.godGoalsNone, style: TextStyle(color: c.dim, fontSize: 13.5)),
        for (final g in widget.goals)
          Container(
            key: Key('god-goal-${g.id}'),
            padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
            decoration: BoxDecoration(
              border: Border.all(color: c.line),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 4,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        g.title,
                        style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                      ),
                    ),
                    IconButton(
                      key: Key('god-goal-edit-${g.id}'),
                      tooltip: l.godGoalEdit,
                      icon: const Icon(Icons.edit_outlined),
                      onPressed: () => unawaited(_edit(g)),
                    ),
                    IconButton(
                      key: Key('god-goal-close-${g.id}'),
                      tooltip: l.godGoalClose,
                      icon: const Icon(Icons.delete_outline),
                      onPressed: () => unawaited(_close(g)),
                    ),
                  ],
                ),
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: GoalBar(percent: g.progress.percent, label: l.godGoalBar(g.title)),
                ),
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Text(
                    [
                      if (g.progress.percent != null) '${g.progress.percent}%',
                      _stateWords(l, g.progress.state),
                      if (g.dueAt != null)
                        g.progress.overdue
                            ? l.godGoalOverdue(_day(g.dueAt!))
                            : l.godGoalDue(_day(g.dueAt!)),
                      if (g.rhythmLabel != null) g.rhythmLabel!,
                    ].join(' · '),
                    key: Key('god-goal-line-${g.id}'),
                    style: TextStyle(color: c.dim, fontSize: 12.5),
                  ),
                ),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    for (final x in g.links)
                      InputChip(
                        key: Key('god-goal-link-${g.id}-${x.id}'),
                        label: Text(x.label),
                        onDeleted: () => unawaited(
                          _run(() => widget.client.editGodGoal(g.id, links: _links(g, without: x))),
                        ),
                        deleteButtonTooltipMessage: l.godGoalUnlink(x.label),
                      ),
                    ActionChip(
                      key: Key('god-goal-linkpick-${g.id}'),
                      avatar: const Icon(Icons.add, size: 16),
                      label: Text(l.godGoalLink),
                      onPressed: () => setState(() => _linking = _linking == g.id ? null : g.id),
                    ),
                  ],
                ),
                if (_linking == g.id)
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      if (widget.choices.isEmpty)
                        Text(l.godGoalNoChoices, style: TextStyle(color: c.dim, fontSize: 12.5)),
                      for (final x in widget.choices)
                        if (!g.links.any((e) => e.id == x.id))
                          ActionChip(
                            key: Key('god-goal-pick-${g.id}-${x.id}'),
                            label: Text(x.label),
                            onPressed: () => unawaited(
                              _run(() => widget.client.editGodGoal(g.id, links: _links(g, add: x)))
                                  .then((ok) {
                                    if (ok && mounted) setState(() => _linking = null);
                                  }),
                            ),
                          ),
                    ],
                  ),
              ],
            ),
          ),
        TextField(
          key: const Key('god-goal-title'),
          controller: _title,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            labelText: l.godGoalTitle,
            border: const OutlineInputBorder(),
          ),
        ),
        TextField(
          key: const Key('god-goal-due'),
          controller: _due,
          decoration: InputDecoration(
            labelText: l.godGoalDueHint,
            border: const OutlineInputBorder(),
          ),
        ),
        TextField(
          key: const Key('god-goal-checkin'),
          controller: _checkin,
          decoration: InputDecoration(
            labelText: l.godGoalCheckinHint,
            border: const OutlineInputBorder(),
          ),
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: FilledButton(
            key: const Key('god-goal-add'),
            onPressed: _title.text.trim().isEmpty
                ? null
                : () => unawaited(
                    _run(() async {
                      await widget.client.addGodGoal(
                        _title.text.trim(),
                        due: _due.text.trim().isEmpty ? null : _due.text.trim(),
                        checkin: _checkin.text.trim().isEmpty ? null : _checkin.text.trim(),
                      );
                      _title.clear();
                      _due.clear();
                      _checkin.clear();
                    }),
                  ),
            child: Text(l.godGoalAdd),
          ),
        ),
        if (_err != null)
          Text(
            _err!,
            key: const Key('god-goal-err'),
            style: TextStyle(color: c.critical),
          ),
      ],
    );
  }
}

/// «God ci sta lavorando»: what God does at the person's «Fallo tu», and how it ended.
class GodDoingCards extends StatelessWidget {
  const GodDoingCards({super.key, required this.doing, required this.onOpen});

  final List<GodDoing> doing;
  final void Function(String topicId) onOpen;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final d in doing)
          Container(
            key: Key('god-doing-${d.adviceId}'),
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: c.panel,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.accent),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 4,
              children: [
                Text(
                  d.title,
                  style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
                ),
                Text(
                  switch (d.state) {
                    'done' => l.godDoingDone,
                    'failed' => l.godDoingFailed,
                    'interrupted' => l.godDoingInterrupted,
                    _ => l.godDoingRunning,
                  },
                  key: Key('god-doing-state-${d.adviceId}'),
                  style: TextStyle(
                    color: d.state == 'failed' || d.state == 'interrupted' ? c.critical : c.text,
                    fontSize: 13.5,
                  ),
                ),
                if (d.outcome != null)
                  Text(d.outcome!, style: TextStyle(color: c.dim, fontSize: 12.5)),
                TextButton(
                  key: Key('god-doing-open-${d.adviceId}'),
                  onPressed: () => onOpen(d.topicId),
                  child: Text(l.godDoingOpen),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/// «Sposta in…»: the mailbox's folders in a window of ours, as drawn buttons. The pick, or null.
Future<String?> pickMailFolder(BuildContext context, RedGiantClient client, String mailId) async {
  final l = AppLocalizations.of(context);
  List<GodFolder> folders;
  try {
    folders = await client.godMailFolders(mailId);
  } on ApiException {
    return null;
  }
  if (!context.mounted) return null;
  return showRgWindow<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(l.godMoveTo),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (folders.isEmpty) Text(l.godMoveNone),
            for (final f in folders)
              TextButton(
                key: Key('god-folder-${f.path}'),
                onPressed: () => Navigator.of(context).pop(f.path),
                child: Align(alignment: Alignment.centerLeft, child: Text(f.name)),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          key: const Key('god-folder-cancel'),
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l.cancel),
        ),
      ],
    ),
  );
}
