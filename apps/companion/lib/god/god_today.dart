// «Oggi» of God's advice (p3.16.0, the page's components/GodPage.tsx `GodTodayView`): the morning
// summary (finished since yesterday, needs a look, waiting today, what God did by itself) and the
// open advices with their buttons. A button opens the right place: a topic, a request, or only
// the invitation in «Oggi»'s box; a topic is made when the person writes, never by opening an
// advice. What God did at a tap can be undone.
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart' show ApiException;
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../simple/simple_shell.dart' show SimpleRequestsScreen;
import '../theme/colors.dart';
import 'god_api.dart';
import 'god_mail.dart';
import 'god_models.dart';

class GodTodayView extends StatefulWidget {
  /// [showEmpty]: say «nothing to tell» instead of drawing nothing (Settings › God).
  const GodTodayView({super.key, this.showEmpty = false});

  final bool showEmpty;

  @override
  State<GodTodayView> createState() => _GodTodayViewState();
}

class _GodTodayViewState extends State<GodTodayView> {
  GodToday? _today;
  String? _acted;
  GodMail? _mail;
  AppController? _app;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final app = AppScope.read(context);
    if (!identical(app, _app)) {
      _app?.live.godAdvice.removeListener(_reload);
      _app = app;
      app.live.godAdvice.addListener(_reload);
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _app?.live.godAdvice.removeListener(_reload);
    super.dispose();
  }

  void _reload() => unawaited(_load());

  Future<void> _load() async {
    final c = _app?.client;
    if (c == null) return;
    try {
      final t = await c.godToday();
      if (mounted) setState(() => _today = t);
    } on ApiException {
      // A server before p3.16.0 has no advice: nothing to show.
    }
  }

  Future<void> _answer(GodAdvice a, int i) async {
    final app = _app;
    final c = app?.client;
    if (app == null || c == null) return;
    try {
      final r = await c.answerAdvice(a.id, i);
      if (r.open == 'mail' && r.mailId != null) {
        final m = await c.godMail(r.mailId!);
        if (mounted) setState(() => _mail = m);
      } else if (r.open != null) {
        app.openAdvice(r.open!, topicId: r.topicId, text: r.text, adviceId: a.id);
      }
      if (r.open == 'request' && app.simpleUi && mounted) {
        unawaited(
          Navigator.of(context)
              .push(MaterialPageRoute<void>(builder: (_) => const SimpleRequestsScreen())),
        );
      }
      if (mounted) setState(() => _acted = r.actedId);
    } on ApiException {
      // Answered elsewhere, or gone: the list below says how it stands.
    }
    await _load();
  }

  Future<void> _undo() async {
    final id = _acted;
    final c = _app?.client;
    if (id == null || c == null) return;
    try {
      await c.undoGodActed(id);
    } on ApiException {
      // Already undone.
    }
    if (mounted) setState(() => _acted = null);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final t = _today;
    if (t == null) return const SizedBox.shrink();
    final sum = t.summary?.summary;
    final empty = (sum == null || sum.isEmpty) && t.advices.isEmpty && t.reminders.isEmpty;
    if (empty && !widget.showEmpty) return const SizedBox.shrink();
    Widget lines(String title, List<String> items) => items.isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                ),
                for (final x in items)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      '· $x',
                      style: TextStyle(color: c.text, fontSize: 14.5, height: 1.4),
                    ),
                  ),
              ],
            ),
          );
    return Padding(
      key: const Key('god-today'),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            l.godTodayTitle,
            style: TextStyle(color: c.dim, fontSize: 13, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          if (sum != null && !sum.isEmpty)
            Container(
              key: const Key('god-summary'),
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.panel,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: c.line),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  lines(l.godSumDone, sum.done),
                  lines(l.godSumBroken, sum.broken),
                  lines(l.godSumToday, sum.today),
                  lines(l.godSumAlone, sum.alone),
                ],
              ),
            ),
          if (_mail != null) GodMailCard(mail: _mail!, onClose: () => setState(() => _mail = null)),
          for (final a in t.advices)
            Container(
              key: Key('god-advice-${a.id}'),
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.panel,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: c.accent),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    a.title,
                    style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 4),
                  Text(a.text, style: TextStyle(color: c.text, fontSize: 14.5, height: 1.45)),
                  const SizedBox(height: 8),
                  if (a.draft != null && _app?.client != null)
                    GodDraftCard(client: _app!.client!, advice: a, onChanged: _reload),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (var i = 0; i < a.actions.length; i++)
                        _Button(
                          key: Key('god-advice-${a.id}-$i'),
                          label: a.actions[i].label,
                          primary: !const {
                            'dismiss',
                            'snooze',
                            'remind_in',
                            'mail_archive',
                            'mail_open',
                          }.contains(a.actions[i].kind),
                          onTap: () => unawaited(_answer(a, i)),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          if ((widget.showEmpty || t.reminders.isNotEmpty) && _app?.client != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: GodRemindersView(
                client: _app!.client!,
                reminders: t.reminders,
                onChanged: _reload,
              ),
            ),
          if (empty)
            Text(
              l.godNothing,
              style: TextStyle(color: c.dim, fontSize: 14.5),
              key: const Key('god-empty'),
            ),
          if (_acted != null)
            Align(
              alignment: Alignment.centerLeft,
              child: _Button(
                key: const Key('god-undo'),
                label: l.godUndo,
                primary: false,
                onTap: () => unawaited(_undo()),
              ),
            ),
        ],
      ),
    );
  }
}

class _Button extends StatelessWidget {
  const _Button({super.key, required this.label, required this.primary, required this.onTap});

  final String label;
  final bool primary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Material(
      color: primary ? c.accent : Colors.transparent,
      shape: StadiumBorder(side: BorderSide(color: primary ? c.accent : c.line)),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          child: Text(
            label,
            style: TextStyle(color: primary ? Colors.white : c.text, fontSize: 14),
          ),
        ),
      ),
    );
  }
}
