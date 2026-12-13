// God's reminders and the person's mail in «Oggi» (p3.17.0, P.6 and P.9; the page's
// components/GodContacts.tsx): the reminders list with add, edit and delete, the reply God drafted
// (read, change, send yourself) and the mail «Apri la mail» shows as plain text.
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart' show ApiException, RedGiantClient;
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/dialogs.dart' show askConfirm;
import 'god_api.dart';
import 'god_models.dart';

String _two(int n) => n.toString().padLeft(2, '0');

/// «17/12 10:00», on the person's clock.
String dueWords(DateTime? d) =>
    d == null ? '' : '${_two(d.day)}/${_two(d.month)} ${_two(d.hour)}:${_two(d.minute)}';

/// The reply God drafted: edited and sent only by the person's own tap, after a window of ours.
class GodDraftCard extends StatefulWidget {
  const GodDraftCard({
    super.key,
    required this.client,
    required this.advice,
    required this.onChanged,
  });

  final RedGiantClient client;
  final GodAdvice advice;
  final VoidCallback onChanged;

  @override
  State<GodDraftCard> createState() => _GodDraftCardState();
}

class _GodDraftCardState extends State<GodDraftCard> {
  late final TextEditingController _body = TextEditingController(text: widget.advice.draft?.body);
  String? _err;

  @override
  void dispose() {
    _body.dispose();
    super.dispose();
  }

  RedGiantClient get _c => widget.client;

  Future<void> _run(Future<void> Function() f) async {
    try {
      setState(() => _err = null);
      await f();
      widget.onChanged();
    } on ApiException catch (e) {
      if (mounted) setState(() => _err = e.message);
    }
  }

  Future<void> _send() async {
    final d = widget.advice.draft;
    if (d == null) return;
    final l = AppLocalizations.of(context);
    if (_body.text != d.body) await _run(() => _c.updateGodDraft(widget.advice.id, _body.text));
    if (!mounted) return;
    final yes = await askConfirm(
      context,
      title: l.godDraftSendAsk(d.to),
      body: d.subject,
      yes: l.godDraftSend,
    );
    if (yes) await _run(() => _c.sendGodDraft(widget.advice.id));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final d = widget.advice.draft;
    if (d == null) return const SizedBox.shrink();
    return Container(
      key: Key('god-draft-${widget.advice.id}'),
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        border: Border.all(color: c.line),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 4,
        children: [
          Text(l.godDraftTitle, style: TextStyle(color: c.dim, fontSize: 12.5)),
          Text('${l.godDraftTo} ${d.to}', style: TextStyle(color: c.text)),
          Text('${l.godDraftSubject} ${d.subject}', style: TextStyle(color: c.text)),
          TextField(
            key: const Key('god-draft-body'),
            controller: _body,
            minLines: 4,
            maxLines: 12,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(border: OutlineInputBorder()),
          ),
          Wrap(
            spacing: 8,
            children: [
              OutlinedButton(
                key: const Key('god-draft-save'),
                onPressed: _body.text.trim().isEmpty || _body.text == d.body
                    ? null
                    : () => unawaited(_run(() => _c.updateGodDraft(widget.advice.id, _body.text))),
                child: Text(l.godDraftSave),
              ),
              FilledButton(
                key: const Key('god-draft-send'),
                onPressed: _body.text.trim().isEmpty ? null : () => unawaited(_send()),
                child: Text(l.godDraftSend),
              ),
            ],
          ),
          if (_err != null) Text(_err!, style: TextStyle(color: c.critical)),
        ],
      ),
    );
  }
}

/// «Apri la mail»: the mail as it is, plain text; what it says is data written by someone else.
class GodMailCard extends StatelessWidget {
  const GodMailCard({super.key, required this.mail, required this.onClose});

  final GodMail mail;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Container(
      key: const Key('god-mail'),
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
            mail.subject.isEmpty ? l.godMailNoSubject : mail.subject,
            style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
          ),
          Text('${mail.from} · ${mail.date}', style: TextStyle(color: c.dim, fontSize: 12.5)),
          SelectableText(mail.text, style: TextStyle(color: c.text, fontSize: 14.5, height: 1.4)),
          TextButton(
            key: const Key('god-mail-close'),
            onPressed: onClose,
            child: Text(l.godMailClose),
          ),
        ],
      ),
    );
  }
}

/// The person's reminders in «Oggi»: done, edit, delete, and a line to add one in words.
class GodRemindersView extends StatefulWidget {
  const GodRemindersView({
    super.key,
    required this.client,
    required this.reminders,
    required this.onChanged,
  });

  final RedGiantClient client;
  final List<GodReminder> reminders;
  final VoidCallback onChanged;

  @override
  State<GodRemindersView> createState() => _GodRemindersViewState();
}

class _GodRemindersViewState extends State<GodRemindersView> {
  final _text = TextEditingController();
  final _when = TextEditingController();
  String? _err;

  @override
  void dispose() {
    _text.dispose();
    _when.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f) async {
    final l = AppLocalizations.of(context);
    try {
      setState(() => _err = null);
      await f();
      widget.onChanged();
    } on ApiException catch (e) {
      if (mounted) setState(() => _err = l.godRemUnclear(e.message));
    }
  }

  Future<String?> _ask(String title, String value) => showDialog<String>(
    context: context,
    builder: (context) {
      final ctl = TextEditingController(text: value);
      return AlertDialog(
        title: Text(title),
        content: TextField(key: const Key('god-rem-dialog'), controller: ctl, autofocus: true),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(AppLocalizations.of(context).cancel),
          ),
          FilledButton(
            key: const Key('god-rem-dialog-ok'),
            onPressed: () => Navigator.pop(context, ctl.text),
            child: const Text('OK'),
          ),
        ],
      );
    },
  );

  Future<void> _edit(GodReminder r) async {
    final l = AppLocalizations.of(context);
    final words = await _ask(l.godRemEdit, r.text);
    if (words == null || !mounted) return;
    final when = await _ask(l.godRemWhen, '');
    await _run(
      () => widget.client.editGodReminder(
        r.id,
        text: words,
        when: (when ?? '').trim().isEmpty ? null : when!.trim(),
      ),
    );
  }

  Future<void> _delete(GodReminder r) async {
    final l = AppLocalizations.of(context);
    final yes = await askConfirm(
      context,
      title: l.godRemDeleteAsk,
      body: r.text,
      yes: l.godRemDelete,
      danger: true,
    );
    if (yes) await _run(() => widget.client.deleteGodReminder(r.id));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Column(
      key: const Key('god-reminders'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 6,
      children: [
        Text(
          l.godRemTitle,
          style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
        ),
        if (widget.reminders.isEmpty)
          Text(l.godRemNone, style: TextStyle(color: c.dim, fontSize: 13.5)),
        for (final r in widget.reminders)
          Container(
            key: Key('god-rem-${r.id}'),
            padding: const EdgeInsets.fromLTRB(12, 6, 4, 6),
            decoration: BoxDecoration(
              border: Border.all(color: c.line),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(r.text, style: TextStyle(color: c.text)),
                      Text(
                        r.fired ? l.godRemCame : dueWords(r.dueAt),
                        style: TextStyle(color: c.dim, fontSize: 12.5),
                      ),
                    ],
                  ),
                ),
                if (r.fired)
                  IconButton(
                    key: Key('god-rem-done-${r.id}'),
                    tooltip: l.godRemDone,
                    icon: const Icon(Icons.check),
                    onPressed: () => unawaited(_run(() => widget.client.doneGodReminder(r.id))),
                  ),
                IconButton(
                  key: Key('god-rem-edit-${r.id}'),
                  tooltip: l.godRemEdit,
                  icon: const Icon(Icons.edit_outlined),
                  onPressed: () => unawaited(_edit(r)),
                ),
                IconButton(
                  key: Key('god-rem-delete-${r.id}'),
                  tooltip: l.godRemDelete,
                  icon: const Icon(Icons.delete_outline),
                  onPressed: () => unawaited(_delete(r)),
                ),
              ],
            ),
          ),
        TextField(
          key: const Key('god-rem-text'),
          controller: _text,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(labelText: l.godRemText, border: const OutlineInputBorder()),
        ),
        TextField(
          key: const Key('god-rem-when'),
          controller: _when,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(labelText: l.godRemWhen, border: const OutlineInputBorder()),
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: FilledButton(
            key: const Key('god-rem-add'),
            onPressed: _text.text.trim().isEmpty || _when.text.trim().isEmpty
                ? null
                : () => unawaited(
                    _run(() async {
                      await widget.client.addGodReminder(_text.text.trim(), _when.text.trim());
                      _text.clear();
                      _when.clear();
                    }),
                  ),
            child: Text(l.godRemAdd),
          ),
        ),
        if (_err != null)
          Text(
            _err!,
            key: const Key('god-rem-err'),
            style: TextStyle(color: c.critical),
          ),
      ],
    );
  }
}
