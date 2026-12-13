// Settings › God (p3.16.0, the page's components/GodPage.tsx): «Oggi» at the top, then how God
// follows the day: on or off, contacts a day (0-5), the morning time, the round's model, the
// daily spend cap, what to follow (seven switches), and a small counter. `GodControls` is the
// same list the simple interface's settings show.
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart' show ApiException;
import '../api/settings_types.dart' show ModelChoice;
import '../app_state.dart';
import '../god/god_api.dart';
import '../god/god_models.dart';
import '../god/god_today.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/model_sheet.dart';
import 'knowledge_kit.dart';
import 'memory_screen.dart' show openSharedMemory;
import 'rules_kit.dart';

Future<void> openGodSettings(BuildContext context) =>
    openRulesPage(context, (panel) => GodScreen(panel: panel));

class GodScreen extends StatelessWidget {
  const GodScreen({super.key, this.panel = false});

  final bool panel;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return RulesPage(
      pageKey: const Key('god-settings'),
      title: l.godSection,
      panel: panel,
      question: l.godSection,
      lead: l.godLead,
      children: [
        RulesSub(title: l.godTodayTitle),
        const GodTodayView(showEmpty: true),
        RulesSub(title: l.godSettingsTitle),
        const GodControls(),
      ],
    );
  }
}

String _money(double n) => '\$${n.toStringAsFixed(n < 1 ? 2 : 1)}';

/// The round's settings and counter.
class GodControls extends StatefulWidget {
  const GodControls({super.key});

  @override
  State<GodControls> createState() => _GodControlsState();
}

class _GodControlsState extends State<GodControls> {
  GodSettings? _s;
  GodStats? _st;
  GodHours? _hours;
  bool? _archive;
  List<ModelChoice> _models = const [];

  /// «Prova adesso»: asking now, and what it came to.
  bool _trying = false;
  GodTryResult? _tried;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    try {
      final s = await c.godRound();
      final st = await c.godStats();
      final m = await c.models().catchError((_) => <ModelChoice>[]);
      final hours = await c.godHours().then<GodHours?>((h) => h).catchError((_) => null);
      final archive = await c.godMailArchive().then<bool?>((v) => v).catchError((_) => null);
      if (mounted) {
        setState(() {
          _s = s;
          _st = st;
          _models = m;
          _hours = hours;
          _archive = archive;
        });
      }
    } on ApiException {
      // A server before p3.16.0: nothing to show.
    }
  }

  Future<void> _save(GodSettings s) async {
    final before = _s;
    setState(() => _s = s);
    final c = AppScope.read(context).client;
    try {
      await c?.setGodRound(s);
      final st = await c?.godStats();
      if (mounted && st != null) setState(() => _st = st);
    } on ApiException {
      if (mounted) setState(() => _s = before);
    }
  }

  Future<void> _try(String kind) async {
    final c = AppScope.read(context).client;
    if (c == null || _trying) return;
    setState(() {
      _trying = true;
      _tried = null;
    });
    GodTryResult? r;
    try {
      r = await c.tryGod(kind);
    } on ApiException {
      r = null;
    }
    if (mounted) {
      setState(() {
        _trying = false;
        _tried = r;
      });
    }
  }

  String _whyWords(AppLocalizations l, String reason) => switch (reason) {
    'nothing_to_say' => l.godTryWhy_nothing_to_say,
    'model_said_nothing' => l.godTryWhy_model_said_nothing,
    'invalid_reply' => l.godTryWhy_invalid_reply,
    'model_error' => l.godTryWhy_model_error,
    'cap' => l.godTryWhy_cap,
    'no_model' => l.godTryWhy_no_model,
    'margin_rule' => l.godTryWhy_margin_rule,
    'suppressed' => l.godTryWhy_suppressed,
    'limit' => l.godTryWhy_limit,
    _ => l.godTryWhy_other,
  };

  Future<void> _setHours(bool follow) async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    try {
      await c.setGodHours(follow);
      final h = await c.godHours();
      if (mounted) setState(() => _hours = h);
    } on ApiException {
      // Not saved: the switch stays as it was.
    }
  }

  Future<void> _setArchive(bool on) async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() => _archive = on);
    try {
      await c.setGodMailArchive(on);
    } on ApiException {
      if (mounted) setState(() => _archive = !on);
    }
  }

  Future<void> _pickMorning(GodSettings s) async {
    final parts = s.morningAt.split(':');
    final at = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(
        hour: int.tryParse(parts.first) ?? 9,
        minute: int.tryParse(parts.last) ?? 0,
      ),
    );
    if (at == null || !mounted) return;
    String two(int n) => n.toString().padLeft(2, '0');
    await _save(s.copyWith(morningAt: '${two(at.hour)}:${two(at.minute)}'));
  }

  Future<void> _pickModel(GodSettings s) async {
    final l = AppLocalizations.of(context);
    final p = await showModelPicker(
      context,
      title: l.godModel,
      models: _models,
      current: s.model,
      inheritLabel: l.godModelAuto,
    );
    if (p == null || !mounted) return;
    await _save(p.model == null ? s.copyWith(clearModel: true) : s.copyWith(model: p.model));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final s = _s;
    final st = _st;
    if (s == null) return const SizedBox.shrink();
    final follow = <String, String>{
      'topics': l.godFollowTopics,
      'agents': l.godFollowAgents,
      'requests': l.godFollowRequests,
      'automations': l.godFollowAutomations,
      'calendar': l.godFollowCalendar,
      'mail': l.godFollowMail,
      'updates': l.godFollowUpdates,
    };
    Widget heading(String t, [String? help]) => Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            t,
            style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
          ),
          if (help != null) Text(help, style: TextStyle(color: c.dim, fontSize: 12.5)),
        ],
      ),
    );
    return Column(
      key: const Key('god-controls'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KbSwitchRow(
          key: const Key('god-on'),
          title: l.godOn,
          help: l.godOnHelp,
          on: s.on,
          onChanged: (on) => unawaited(_save(s.copyWith(on: on))),
        ),
        if (s.on) ...[
          heading(l.godMax, l.godMaxHelp),
          ChoiceRow(
            keyPrefix: 'god-max',
            values: const ['0', '1', '2', '3', '4', '5'],
            selected: '${s.maxPerDay}',
            label: (v) => v,
            onChanged: (v) => unawaited(_save(s.copyWith(maxPerDay: int.parse(v)))),
          ),
          heading(l.godMorning, l.godMorningHelp),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(
              key: const Key('god-morning'),
              onPressed: () => unawaited(_pickMorning(s)),
              child: Text(s.morningAt),
            ),
          ),
          if (_hours?.moved ?? false)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                l.godHoursText(_hours!.effective),
                key: const Key('god-hours-note'),
                style: TextStyle(color: c.dim, fontSize: 13),
              ),
            ),
          if (_hours != null)
            KbSwitchRow(
              key: const Key('god-hours-keep'),
              title: l.godHoursKeep,
              help: _hours!.median == null
                  ? l.godHoursFew('${_hours!.answers}')
                  : l.godHoursKeepHelp,
              on: !_hours!.follow,
              onChanged: (keep) => unawaited(_setHours(!keep)),
            ),
          if (_archive != null)
            KbSwitchRow(
              key: const Key('god-mail-archive'),
              title: l.godMailArchive,
              help: l.godMailArchiveHelp,
              on: _archive!,
              onChanged: (on) => unawaited(_setArchive(on)),
            ),
          heading(l.godModel, l.godModelHelp),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(
              key: const Key('god-model'),
              onPressed: _models.isEmpty ? null : () => unawaited(_pickModel(s)),
              child: Text(s.model == null ? l.godModelAuto : modelWords(l, _models, s.model!)),
            ),
          ),
          heading(l.godCap, l.godCapHelp),
          ChoiceRow(
            keyPrefix: 'god-cap',
            values: const ['0.05', '0.1', '0.2', '0.5', '1'],
            selected: [
              '0.05',
              '0.1',
              '0.2',
              '0.5',
              '1',
            ].where((v) => double.parse(v) == s.dailyCapUsd).firstOrNull,
            label: (v) => _money(double.parse(v)),
            onChanged: (v) => unawaited(_save(s.copyWith(dailyCapUsd: double.parse(v)))),
          ),
          KbSwitchRow(
            key: const Key('god-personal'),
            title: l.godPersonal,
            help: l.godPersonalHelp,
            on: s.personal,
            onChanged: (on) => unawaited(_save(s.copyWith(personal: on))),
          ),
          heading(l.godFollowTitle),
          for (final e in follow.entries)
            KbSwitchRow(
              key: Key('god-follow-${e.key}'),
              title: e.value,
              on: s.follow[e.key] ?? true,
              onChanged: (on) => unawaited(_save(s.copyWith(follow: {...s.follow, e.key: on}))),
            ),
        ],
        // «Prova adesso» (13 December): one round now, to see how it feels.
        heading(l.godTryTitle, l.godTryHelp),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            OutlinedButton(
              key: const Key('god-try-work'),
              onPressed: _trying ? null : () => unawaited(_try('work')),
              child: Text(l.godTryWork),
            ),
            OutlinedButton(
              key: const Key('god-try-personal'),
              onPressed: _trying ? null : () => unawaited(_try('personal')),
              child: Text(l.godTryPersonal),
            ),
          ],
        ),
        if (_trying || _tried != null)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              _trying
                  ? l.godTrySending
                  : (_tried!.sent
                        ? (_tried!.from == 'satellite' ? l.godTrySentSatellite : l.godTrySentGod)
                        : l.godTrySilent(_whyWords(l, _tried!.reason))),
              key: const Key('god-try-line'),
              style: TextStyle(color: c.dim, fontSize: 13.5),
            ),
          ),
        // The one place where the person sees, changes and forgets what God knows about them.
        heading(l.godKnows, l.godKnowsHelp),
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton(
            key: const Key('god-knows'),
            onPressed: () => unawaited(openSharedMemory(context)),
            child: Text(l.godKnowsOpen),
          ),
        ),
        if (st != null)
          Container(
            key: const Key('god-stats'),
            margin: const EdgeInsets.only(top: 10),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: c.panel,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.line),
            ),
            child: DefaultTextStyle.merge(
              style: TextStyle(color: c.dim, fontSize: 13),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: 2,
                children: [
                  Text(
                    l.godStatsTitle,
                    style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                  ),
                  Text(l.godStatsContacts('${st.contactsToday}', '${st.maxPerDay}')),
                  Text(l.godStatsAnswers('${st.accepted}', '${st.dismissed}', '${st.ignored}')),
                  Text(l.godStatsSpend(_money(st.spendTodayUsd), _money(st.spendMonthUsd))),
                  Text(st.model == null ? l.godStatsNoModel : l.godStatsModel(st.model!)),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
