// Settings › Notifications (P.1, 3.16), the page's `NoticesPage`: which kinds of notice reach the
// person, the quiet hours and «Send a test notification». The choices live on the server (every
// device of the person follows them, `PUT /api/notices/settings`); this device applies the quiet
// hours again when it shows a notice ([NoticeSettings.allows]).
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/client.dart';
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../push/inbox.dart';
import '../screens/new_agent_screen.dart' show RgSwitch;
import '../theme/colors.dart';
import '../ui/icons.dart';
import '../ui/settings_kit.dart';

/// `Build.MANUFACTURER` of Xiaomi's phones (Xiaomi, Redmi, POCO).
bool isXiaomiFamily(String manufacturer) =>
    const {'xiaomi', 'redmi', 'poco'}.contains(manufacturer.trim().toLowerCase());

class NoticesSettingsCard extends StatefulWidget {
  const NoticesSettingsCard({super.key});

  @override
  State<NoticesSettingsCard> createState() => _NoticesSettingsCardState();
}

class _NoticesSettingsCardState extends State<NoticesSettingsCard> {
  late final AppController app;
  NoticeSettings? _s;
  bool _failed = false;
  String? _said;
  bool _saidError = false;

  /// Xiaomi, Redmi and POCO phones close apps hard: they get their own advice.
  bool _xiaomi = false;

  @override
  void initState() {
    super.initState();
    app = AppScope.read(context);
    unawaited(_load());
    final p = app.nodes.phone;
    if (p != null && app.instantSupported) {
      unawaited(
        p.grants().then((g) {
          if (mounted) setState(() => _xiaomi = isXiaomiFamily(g.manufacturer));
        }),
      );
    }
  }

  Future<void> _load() async {
    final c = app.client;
    if (c == null) return;
    try {
      final s = await c.noticeSettings();
      if (mounted) setState(() => _s = s);
    } on ApiException {
      if (mounted) setState(() => _failed = true);
    }
  }

  Future<void> _save(NoticeSettings next) async {
    final before = _s;
    setState(() => _s = next);
    try {
      final saved = await app.client?.setNoticeSettings(next);
      if (saved != null && mounted) setState(() => _s = saved);
    } on ApiException {
      if (mounted) setState(() => _s = before);
    }
  }

  Future<void> _test() async {
    final l = AppLocalizations.of(context);
    try {
      final ok = await app.sendTestNotice();
      if (!mounted) return;
      setState(() {
        _said = ok ? l.noticesTestSent : l.noticesTestFailed;
        _saidError = !ok;
      });
    } on Object {
      if (mounted) {
        setState(() {
          _said = l.noticesTestFailed;
          _saidError = true;
        });
      }
    }
  }

  Future<void> _pick(bool from) async {
    final s = _s;
    if (s == null) return;
    final now = (from ? s.quietFrom : s.quietTo).split(':');
    final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: int.parse(now[0]), minute: int.parse(now[1])),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (t == null) return;
    final v = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    await _save(from ? s.copyWith(quietFrom: v) : s.copyWith(quietTo: v));
  }

  Widget _switchRow(String key, String title, String help, bool on, void Function(bool) change) {
    final c = RgColors.of(context);
    return InkWell(
      key: Key('notice-row-$key'),
      onTap: () => change(!on),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          spacing: 12,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: 2,
                children: [
                  Text(
                    title,
                    style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
                  ),
                  Text(help, style: TextStyle(color: c.dim, fontSize: 12.5)),
                ],
              ),
            ),
            RgSwitch(key: Key('notice-switch-$key'), on: on),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final s = _s;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHead(l.noticesHead),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Text(l.noticesLead, style: TextStyle(color: c.dim, fontSize: 12.5)),
        ),
        // 3.17.6: this phone's always-open link (a foreground service); only on Android.
        if (app.instantSupported)
          ListenableBuilder(
            listenable: app,
            builder: (context, _) => SettingsCard(
              key: const Key('notices-instant'),
              children: [
                _switchRow(
                  'instant',
                  l.instantSwitch,
                  l.instantSwitchHelp,
                  app.instantNotices,
                  (v) => unawaited(app.setInstantNotices(v)),
                ),
                // 3.17.7: wanted but Android keeps the app's notifications off: said, with the fix.
                // 3.19: keeping the link alive on the phone's own battery rules (Xiaomi is the hard one).
                NoteLine(
                  key: const Key('notices-keepalive'),
                  icon: RgIcons.info,
                  text: _xiaomi ? l.noticesKeepAliveXiaomi : l.noticesKeepAliveGeneric,
                ),
                if (app.instantNotices && app.instantBlocked)
                  InkWell(
                    key: const Key('notices-instant-blocked'),
                    onTap: app.instantRefused ? null : () => unawaited(app.fixInstantPermission()),
                    child: NoteLine(
                      icon: RgIcons.alert,
                      color: c.warn,
                      strong: true,
                      text: app.instantRefused ? l.instantBlockedSystem : l.instantBlocked,
                    ),
                  ),
              ],
            ),
          ),
        if (s == null)
          NoteLine(
            key: const Key('notices-loading'),
            icon: _failed ? RgIcons.alert : RgIcons.spinner,
            text: _failed ? l.noticesLoadFailed : l.loading,
          )
        else ...[
          SettingsCard(
            key: const Key('notices-kinds'),
            children: [
              _switchRow(
                'requests',
                l.noticesRequests,
                l.noticesRequestsHelp,
                s.requests,
                (v) => _save(s.copyWith(requests: v)),
              ),
              _switchRow(
                'tasks',
                l.noticesTasks,
                l.noticesTasksHelp,
                s.tasks,
                (v) => _save(s.copyWith(tasks: v)),
              ),
              _switchRow(
                'messages',
                l.noticesMessages,
                l.noticesMessagesHelp,
                s.messages,
                (v) => _save(s.copyWith(messages: v)),
              ),
              _switchRow(
                'advice',
                l.noticesAdvice,
                l.noticesAdviceHelp,
                s.advice,
                (v) => _save(s.copyWith(advice: v)),
              ),
              _switchRow(
                'personal',
                l.noticesPersonal,
                l.noticesPersonalHelp,
                s.personal,
                (v) => _save(s.copyWith(personal: v)),
              ),
            ],
          ),
          SettingsCard(
            key: const Key('notices-quiet'),
            children: [
              _switchRow(
                'quiet',
                l.noticesQuiet,
                l.noticesQuietHelp,
                s.quietOn,
                (v) => _save(s.copyWith(quietOn: v)),
              ),
              if (s.quietOn)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: Wrap(
                    spacing: 8,
                    children: [
                      OutlinedButton(
                        key: const Key('notice-quiet-from'),
                        onPressed: () => _pick(true),
                        child: Text('${l.noticesFrom} ${s.quietFrom}'),
                      ),
                      OutlinedButton(
                        key: const Key('notice-quiet-to'),
                        onPressed: () => _pick(false),
                        child: Text('${l.noticesTo} ${s.quietTo}'),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ],
        if (_said != null)
          NoticeBanner(key: const Key('notices-said'), text: _said!, error: _saidError),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: Align(
            alignment: Alignment.centerLeft,
            child: FilledButton(
              key: const Key('notice-test'),
              onPressed: _test,
              child: Text(l.noticesTest),
            ),
          ),
        ),
      ],
    );
  }
}
