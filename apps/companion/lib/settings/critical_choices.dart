// The dangerous things the person chooses (2026-12-03; the page's RequestsPage and AgentTools):
// three switches in Settings > Requests to you (real payments, keys and passwords going out,
// switching off the protections: on means ask) and, in an agent's Tools tab, what that one agent
// may do without asking, with an optional cap for one payment and for a day. Both live in the
// person's request settings (`criticalAsk`, `agentExceptions`), saved by `PUT /api/settings/requests`.
import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../screens/new_agent_screen.dart' show RgSwitch;
import '../theme/colors.dart';
import '../ui/settings_kit.dart';
import 'api/rules_api.dart';

/// One title, a line under it, and our own switch; the whole row is the tap.
class ChoiceRow extends StatelessWidget {
  const ChoiceRow({
    super.key,
    required this.title,
    this.help,
    required this.on,
    required this.onChanged,
  });

  final String title;
  final String? help;
  final bool on;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return InkWell(
      onTap: () => onChanged(!on),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
                  ),
                  if (help != null)
                    Text(help!, style: TextStyle(color: c.dim, fontSize: 12.5, height: 1.35)),
                ],
              ),
            ),
            const SizedBox(width: 12),
            RgSwitch(on: on),
          ],
        ),
      ),
    );
  }
}

/// The three switches, as a list of rows for a card: `settings` is the request settings' map.
List<Widget> criticalChoiceRows(
  AppLocalizations l,
  Map<String, dynamic> settings,
  void Function(Map<String, dynamic> next) set,
) {
  final ask = {
    'payments': true,
    'secrets': true,
    'protections': true,
    ...((settings['criticalAsk'] as Map?)?.cast<String, dynamic>() ?? const {}),
  };
  Widget row(String k, String title, String help) => ChoiceRow(
    key: Key('rq-choice-$k'),
    title: title,
    help: help,
    on: ask[k] != false,
    onChanged: (on) => set({
      ...settings,
      'criticalAsk': {...ask, k: on},
    }),
  );
  return [
    row('payments', l.g5RqChoicePay, l.g5RqChoicePayHelp),
    row('secrets', l.g5RqChoiceKeys, l.g5RqChoiceKeysHelp),
    row('protections', l.g5RqChoiceProt, l.g5RqChoiceProtHelp),
  ];
}

/// What this one agent may do without asking (its Tools tab).
class AgentPermissionRule extends StatefulWidget {
  const AgentPermissionRule({super.key, required this.agentId});

  final String agentId;

  @override
  State<AgentPermissionRule> createState() => _AgentPermissionRuleState();
}

class _AgentPermissionRuleState extends State<AgentPermissionRule> {
  Map<String, dynamic>? _s;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    try {
      final r = await c.requestSettings();
      if (mounted) setState(() => _s = {...(r['settings'] as Map<String, dynamic>? ?? const {})});
    } on Exception {
      // Without the settings the card stays away.
    }
  }

  Map<String, dynamic> get _mine =>
      ((_s?['agentExceptions'] as Map?)?[widget.agentId] as Map?)?.cast<String, dynamic>() ??
      const {};

  Future<void> _save(Map<String, dynamic> mine) async {
    final s = _s;
    final c = AppScope.read(context).client;
    if (s == null || c == null) return;
    final agents = {...((s['agentExceptions'] as Map?)?.cast<String, dynamic>() ?? const {})};
    final pay = mine['payments'] as Map?;
    if (pay?['allow'] != true && mine['secrets'] != true && mine['protections'] != true) {
      agents.remove(widget.agentId);
    } else {
      agents[widget.agentId] = mine;
    }
    final next = {...s, 'agentExceptions': agents};
    setState(() => _s = next);
    try {
      await c.setRequestSettings(next);
    } on Exception {
      await _load();
    }
  }

  void _cap(String key, String text) {
    final n = double.tryParse(text.trim().replaceAll(',', '.'));
    final pay = {...((_mine['payments'] as Map?)?.cast<String, dynamic>() ?? const {})}
      ..['allow'] = true
      ..remove(key);
    if (n != null && n > 0) pay[key] = n;
    unawaited(_save({..._mine, 'payments': pay}));
  }

  @override
  Widget build(BuildContext context) {
    if (_s == null) return const SizedBox.shrink();
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final mine = _mine;
    final pay = (mine['payments'] as Map?)?.cast<String, dynamic>();
    final paying = pay?['allow'] == true;
    String capText(String k) {
      final v = pay?[k];
      return v is num ? '$v' : '';
    }

    return Column(
      key: const Key('agent-permission-rule'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHead(l.g5AgPermTitle),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Text(l.g5AgPermLead, style: TextStyle(color: c.dim, fontSize: 13, height: 1.4)),
        ),
        SettingsCard(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: ChoiceRow(
                key: const Key('ag-perm-pay'),
                title: l.g5AgPermPay,
                on: paying,
                onChanged: (on) => _save({
                  ...mine,
                  'payments': on ? {...?pay, 'allow': true} : {'allow': false},
                }),
              ),
            ),
            if (paying)
              for (final (k, label) in [
                ('perOperation', l.g5AgPermPerOp),
                ('perDay', l.g5AgPermPerDay),
              ])
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
                  child: TextFormField(
                    key: Key('ag-perm-$k'),
                    initialValue: capText(k),
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(labelText: label, hintText: l.g5AgPermNoCap),
                    onFieldSubmitted: (v) => _cap(k, v),
                    onTapOutside: (_) => FocusScope.of(context).unfocus(),
                  ),
                ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: ChoiceRow(
                key: const Key('ag-perm-secrets'),
                title: l.g5AgPermKeys,
                on: mine['secrets'] == true,
                onChanged: (on) => _save({...mine, 'secrets': on}),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: ChoiceRow(
                key: const Key('ag-perm-protections'),
                title: l.g5AgPermProt,
                on: mine['protections'] == true,
                onChanged: (on) => _save({...mine, 'protections': on}),
              ),
            ),
          ],
        ),
      ],
    );
  }
}
