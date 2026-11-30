// The Knowledge one step away (p3.14.4): a row with its one-line explanation and, when cheap to
// read, the number of collections; a tap opens the Knowledge page (the same one as Settings).
import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/icons.dart';
import 'api/knowledge_api.dart' show KnowledgeApi;
import 'knowledge_screen.dart' show openKnowledgeSettings;

class KnowledgeEntry extends StatefulWidget {
  const KnowledgeEntry({super.key});

  @override
  State<KnowledgeEntry> createState() => _KnowledgeEntryState();
}

class _KnowledgeEntryState extends State<KnowledgeEntry> {
  int? _count;
  bool _asked = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_asked) return;
    final c = AppScope.read(context).client;
    if (c == null) return;
    _asked = true;
    unawaited(() async {
      try {
        final n = (await c.knowledgeCollections()).length;
        if (mounted) setState(() => _count = n);
      } catch (_) {
        // No count: the row is the same without it.
      }
    }());
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
      child: Material(
        color: c.accentDim,
        borderRadius: BorderRadius.circular(14),
        child: ListTile(
          key: const Key('knowledge-entry'),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
          leading: RgIcon(RgIcons.database, color: c.accent),
          title: Text(
            _count == null ? l.knKbSection : '${l.knKbSection} · $_count',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
          subtitle: Text(l.knHubKnowledge),
          trailing: RgIcon(RgIcons.chevronRight, color: c.dim),
          onTap: () => unawaited(openKnowledgeSettings(context)),
        ),
      ),
    );
  }
}
