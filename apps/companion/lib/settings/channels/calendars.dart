// 3.12.3: the calendars, native, as the page's CalendarSettings.tsx: in Settings › Connections
// (p3.18.0, before on Automations) one square per calendar and «Add a calendar»; each opens its
// window: the kind (Google, CalDAV, or a read-only iCal address), the name, the address, the user and
// password (CalDAV), «Agents may use it». A new calendar is tried before it is kept; the secret goes
// to the keychain and never comes back (an iCal address is shown only by its host). Google
// (p3.18.0): the person's own Google app from a guide, then «Sign in with Google» in the browser and
// the address Google lands on pasted back.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../api/client.dart';
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import '../../ui/icons.dart';
import '../automations/automation_kit.dart' show AutoChips;
import '../knowledge_kit.dart';
import '../rules_kit.dart';

/// One calendar as the server shows it (never its secret).
class CalendarInfo {
  const CalendarInfo({
    required this.id,
    required this.name,
    required this.kind,
    required this.url,
    this.user,
    required this.writable,
    required this.agents,
  });

  factory CalendarInfo.fromJson(Map<String, dynamic> j) => CalendarInfo(
    id: '${j['id']}',
    name: '${j['name'] ?? ''}',
    kind: switch (j['kind']) {
      'ics' => 'ics',
      'google' => 'google',
      _ => 'caldav',
    },
    url: '${j['url'] ?? ''}',
    user: j['user'] as String?,
    writable: j['writable'] == true,
    agents: j['agents'] == true,
  );

  final String id;
  final String name;

  /// `caldav`, `ics` or `google`.
  final String kind;
  final String url;
  final String? user;
  final bool writable;
  final bool agents;
}

extension CalendarsApi on RedGiantClient {
  /// `GET /api/settings/calendars`.
  Future<List<CalendarInfo>> calendarList() async {
    final j = objectOf(await getJson('/api/settings/calendars'));
    return [
      for (final o in j['calendars'] is List ? j['calendars'] as List : const [])
        if (o is Map<String, dynamic>) CalendarInfo.fromJson(o),
    ];
  }

  /// `POST /api/settings/calendars`: a new calendar, tried before it is kept.
  Future<void> addCalendar(Map<String, Object?> b) =>
      callJson('POST', '/api/settings/calendars', b);

  /// `PUT /api/settings/calendars/:id`: the name and «Agents may use it».
  Future<void> updateCalendar(String id, Map<String, Object?> b) =>
      callJson('PUT', '/api/settings/calendars/${Uri.encodeComponent(id)}', b);

  /// `DELETE /api/settings/calendars/:id`.
  Future<void> removeCalendar(String id) =>
      callJson('DELETE', '/api/settings/calendars/${Uri.encodeComponent(id)}');

  /// `GET /api/settings/calendars/google/app`: whether the person's Google app is there, and its ID.
  Future<String?> googleCalendarApp() async {
    final j = objectOf(await getJson('/api/settings/calendars/google/app'));
    return j['configured'] == true ? '${j['clientId'] ?? ''}' : null;
  }

  /// `PUT /api/settings/calendars/google/app`: the client ID and secret (the secret never comes back).
  Future<void> setGoogleCalendarApp(String clientId, String clientSecret) => callJson(
    'PUT',
    '/api/settings/calendars/google/app',
    {'clientId': clientId, 'clientSecret': clientSecret},
  );

  /// `POST /api/settings/calendars/google/start`: Google's page to open (the app always pastes back).
  Future<String> startGoogleCalendar({required bool agents}) async {
    final j = objectOf(
      await callJson('POST', '/api/settings/calendars/google/start', {'agents': agents}),
    );
    return '${j['url'] ?? ''}';
  }

  /// `POST /api/settings/calendars/google/finish`: the account and how many calendars it brought.
  Future<(String, int)> finishGoogleCalendar(String address) async {
    final j = objectOf(
      await callJson('POST', '/api/settings/calendars/google/finish', {'address': address}),
    );
    final added = j['added'] is List ? (j['added'] as List).length : 0;
    final renewed = j['renewed'] is num ? (j['renewed'] as num).toInt() : 0;
    return ('${j['account'] ?? ''}', added + renewed);
  }
}

String calendarState(AppLocalizations l, String kind, {bool writable = true}) => switch (kind) {
  'ics' => l.sxCalState_ics,
  'google' => writable ? l.sxCalState_google : l.sxCalState_google_ro,
  _ => l.sxCalState_caldav,
};

class CalendarsSection extends StatefulWidget {
  const CalendarsSection({super.key});

  @override
  State<CalendarsSection> createState() => _CalendarsSectionState();
}

class _CalendarsSectionState extends State<CalendarsSection> {
  List<CalendarInfo>? _list;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    List<CalendarInfo> list = const [];
    try {
      list = await c.calendarList();
    } on Object {
      // None to show.
    }
    if (mounted) setState(() => _list = list);
  }

  Future<void> _open(CalendarInfo? cal) async {
    final l = AppLocalizations.of(context);
    await kbWindow<void>(
      context,
      key: Key('calendar-window-${cal?.id ?? 'new'}'),
      title: cal?.name ?? l.sxCalNew,
      wide: true,
      body: (ctx, close) => CalendarEditor(cal: cal, onDone: close),
    );
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final list = _list;
    if (list == null) return const RulesLoading(key: Key('au-calendars'));
    return KbTiles(
      key: const Key('au-calendars'),
      children: [
        for (final cal in list)
          KbTile(
            key: Key('calendar-${cal.id}'),
            icon: RgIcons.clock,
            title: cal.name,
            text: cal.kind == 'google' ? (cal.user ?? cal.url) : cal.url,
            on: true,
            state: calendarState(l, cal.kind, writable: cal.writable),
            onTap: () => _open(cal),
          ),
        KbTile(
          key: const Key('calendar-add'),
          icon: RgIcons.plus,
          title: l.sxCalAdd,
          text: l.sxCalAddText,
          on: false,
          onTap: () => _open(null),
        ),
      ],
    );
  }
}

class CalendarEditor extends StatefulWidget {
  const CalendarEditor({super.key, required this.cal, required this.onDone});

  final CalendarInfo? cal;
  final void Function([void]) onDone;

  @override
  State<CalendarEditor> createState() => _CalendarEditorState();
}

class _CalendarEditorState extends State<CalendarEditor> {
  late final _name = TextEditingController(text: widget.cal?.name ?? '');
  late String _kind = widget.cal?.kind ?? 'google';
  final _url = TextEditingController();
  final _user = TextEditingController();
  final _password = TextEditingController();
  late bool _agents = widget.cal?.agents ?? false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_name, _url, _user, _password]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final cal = widget.cal;
      if (cal != null) {
        await c.updateCalendar(cal.id, {'name': _name.text.trim(), 'agents': _agents});
      } else {
        await c.addCalendar({
          'name': _name.text.trim(),
          'kind': _kind,
          'url': _url.text.trim(),
          if (_kind == 'caldav') ...{'user': _user.text.trim(), 'password': _password.text},
          'agents': _agents,
        });
      }
      _password.clear();
      widget.onDone();
    } on Object catch (e) {
      if (mounted) setState(() => _error = rulesWhy(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _remove() async {
    final c = AppScope.read(context).client;
    final cal = widget.cal;
    if (c == null || cal == null) return;
    try {
      await c.removeCalendar(cal.id);
      widget.onDone();
    } on Object catch (e) {
      if (mounted) setState(() => _error = rulesWhy(e));
    }
  }

  Widget _field(
    String k,
    String label,
    TextEditingController c, {
    String? help,
    String? hint,
    bool secret = false,
  }) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: TextField(
      key: Key(k),
      controller: c,
      obscureText: secret,
      autocorrect: false,
      enableSuggestions: !secret,
      onChanged: (_) => setState(() {}),
      decoration: InputDecoration(
        labelText: label,
        helperText: help,
        hintText: hint,
        helperMaxLines: 3,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final cal = widget.cal;
    final ready =
        cal != null ||
        (_url.text.trim().length > 8 &&
            (_kind == 'ics' || (_user.text.trim().isNotEmpty && _password.text.isNotEmpty)));
    return Column(
      key: const Key('calendar-editor'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KbLine(l.sxCalPurpose),
        if (cal == null) ...[
          Padding(
            padding: const EdgeInsets.only(top: 14, bottom: 6),
            child: Text(
              l.sxCalKind,
              style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
            ),
          ),
          AutoChips<String>(
            options: [
              ('google', l.sxCalKind_google),
              ('caldav', l.sxCalKind_caldav),
              ('ics', l.sxCalKind_ics),
            ],
            value: [_kind],
            keyOf: (x) => 'cal-kind-$x',
            onChanged: (v) => setState(() {
              if (v.isNotEmpty) _kind = v.first;
            }),
          ),
        ],
        if (cal == null && _kind == 'google') ...[
          const SizedBox(height: 8),
          KbSwitchRow(
            key: const Key('cal-agents'),
            title: l.sxCalAgents,
            help: l.sxCalAgentsHelp,
            on: _agents,
            onChanged: (v) => setState(() => _agents = v),
          ),
          GoogleCalendarSetup(agents: _agents, onDone: () => widget.onDone()),
        ],
        if (cal != null || _kind != 'google')
          _field('cal-name', l.sxCalName, _name, help: l.sxCalNameHelp),
        if (cal == null && _kind == 'caldav') ...[
          _field(
            'cal-url',
            l.sxCalUrlCaldav,
            _url,
            help: l.sxCalUrlCaldavHelp,
            hint: 'https://caldav.example.com/calendars/me/home/',
          ),
          _field('cal-user', l.sxCalUser, _user),
          _field(
            'cal-password',
            l.sxCalPassword,
            _password,
            help: l.sxCalPasswordHelp,
            secret: true,
          ),
        ],
        if (cal == null && _kind == 'ics') ...[
          _field('cal-url', l.sxCalUrlIcs, _url, help: l.sxCalUrlIcsHelp),
          KbLine(l.sxCalGoogleNote),
        ],
        if (cal != null)
          KbLine(
            calendarState(l, cal.kind, writable: cal.writable) +
                (cal.kind == 'google' && cal.user != null ? ' · ${cal.user}' : ''),
          ),
        if (cal != null || _kind != 'google') ...[
          const SizedBox(height: 8),
          KbSwitchRow(
            key: const Key('cal-agents'),
            title: l.sxCalAgents,
            help: l.sxCalAgentsHelp,
            on: _agents,
            onChanged: (v) => setState(() => _agents = v),
          ),
        ],
        if (_error != null) KbLine(_error!, error: true),
        if (cal != null || _kind != 'google')
          KbActs(
            children: [
              if (cal != null)
                TextButton(
                  key: const Key('cal-remove'),
                  onPressed: _busy ? null : _remove,
                  child: Text(l.sxCalRemove, style: TextStyle(color: c.err)),
                ),
              FilledButton(
                key: const Key('cal-save'),
                onPressed: _busy || !ready ? null : _save,
                child: Text(_busy ? l.sxCalTesting : (cal != null ? l.save : l.sxCalSave)),
              ),
            ],
          ),
      ],
    );
  }
}

/// How the app opens Google's page (a test gives its own).
typedef OpenGoogle = Future<void> Function(Uri url);

Future<void> _openInBrowser(Uri url) async {
  await launchUrl(url, mode: LaunchMode.externalApplication);
}

/// p3.18.0: Google, as the page's `GoogleCalendar`: the person's own app first (a guide, the client
/// ID and secret), then «Sign in with Google» in the browser; Google lands on an address that does
/// not open, and the person pastes it here.
class GoogleCalendarSetup extends StatefulWidget {
  const GoogleCalendarSetup({
    super.key,
    required this.agents,
    required this.onDone,
    this.open = _openInBrowser,
  });

  final bool agents;
  final VoidCallback onDone;
  final OpenGoogle open;

  @override
  State<GoogleCalendarSetup> createState() => _GoogleCalendarSetupState();
}

class _GoogleCalendarSetupState extends State<GoogleCalendarSetup> {
  bool _loaded = false;
  String? _clientId;
  bool _changing = false;
  bool _started = false;
  bool _busy = false;
  String? _error;
  String? _done;
  final _id = TextEditingController();
  final _secret = TextEditingController();
  final _address = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    for (final c in [_id, _secret, _address]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final c = AppScope.read(context).client;
    String? id;
    try {
      id = await c?.googleCalendarApp();
    } on Object {
      // Not there: the guide.
    }
    if (mounted) {
      setState(() {
        _clientId = id;
        _loaded = true;
      });
    }
  }

  Future<void> _run(Future<void> Function(RedGiantClient c) f) async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await f(c);
    } on Object catch (e) {
      if (mounted) setState(() => _error = rulesWhy(e));
    }
    if (mounted) setState(() => _busy = false);
  }

  Widget _input(
    String k,
    String label,
    TextEditingController c, {
    String? help,
    bool secret = false,
    String? hint,
  }) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: TextField(
      key: Key(k),
      controller: c,
      obscureText: secret,
      autocorrect: false,
      enableSuggestions: false,
      onChanged: (_) => setState(() {}),
      decoration: InputDecoration(
        labelText: label,
        helperText: help,
        hintText: hint,
        helperMaxLines: 3,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    if (!_loaded) return const SizedBox.shrink();
    final id = _clientId;
    if (id == null || _changing) {
      final steps = [
        l.sxCalGoogleStep1,
        l.sxCalGoogleStep2,
        l.sxCalGoogleStep3,
        l.sxCalGoogleStep4,
        l.sxCalGoogleStep5,
      ];
      return Column(
        key: const Key('cal-google-setup'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          KbLine(l.sxCalGoogleLead),
          Padding(
            padding: const EdgeInsets.only(top: 12, bottom: 4),
            child: Text(
              l.sxCalGoogleSetup,
              style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
            ),
          ),
          for (final (i, s) in steps.indexed) KbLine('${i + 1}. $s'),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              key: const Key('cal-google-console'),
              onPressed: () => unawaited(
                widget.open(Uri.parse('https://console.cloud.google.com/apis/credentials')),
              ),
              child: Text(l.sxCalGoogleOpenConsole),
            ),
          ),
          _input(
            'cal-google-id',
            l.sxCalGoogleClientId,
            _id,
            hint: '1234-abc.apps.googleusercontent.com',
          ),
          _input(
            'cal-google-secret',
            l.sxCalGoogleClientSecret,
            _secret,
            help: l.sxCalGoogleSecretHelp,
            secret: true,
          ),
          if (_error != null) KbLine(_error!, error: true),
          KbActs(
            children: [
              FilledButton(
                key: const Key('cal-google-save-app'),
                onPressed: _busy || _id.text.trim().length < 10 || _secret.text.trim().length < 8
                    ? null
                    : () => _run((api) async {
                        await api.setGoogleCalendarApp(_id.text.trim(), _secret.text.trim());
                        _secret.clear();
                        if (mounted) {
                          setState(() {
                            _clientId = _id.text.trim();
                            _changing = false;
                          });
                        }
                      }),
                child: Text(l.sxCalGoogleSaveApp),
              ),
            ],
          ),
        ],
      );
    }
    return Column(
      key: const Key('cal-google-signin'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KbLine(l.sxCalGoogleLead),
        Row(
          children: [
            Expanded(child: KbLine(l.sxCalGoogleApp(id))),
            TextButton(
              key: const Key('cal-google-change'),
              onPressed: () => setState(() => _changing = true),
              child: Text(l.sxCalGoogleChangeApp),
            ),
          ],
        ),
        if (_done != null)
          KbLine(_done!)
        else ...[
          KbActs(
            children: [
              FilledButton(
                key: const Key('cal-google-start'),
                onPressed: _busy
                    ? null
                    : () => _run((api) async {
                        final url = await api.startGoogleCalendar(agents: widget.agents);
                        await widget.open(Uri.parse(url));
                        if (mounted) setState(() => _started = true);
                      }),
                child: Text(_started ? l.sxCalGoogleAgain : l.sxCalGoogleSignIn),
              ),
            ],
          ),
          KbLine(l.sxCalGoogleUnverified),
          if (_started) ...[
            KbLine(l.sxCalGooglePasteLead),
            _input(
              'cal-google-address',
              l.sxCalGooglePaste,
              _address,
              hint: 'http://127.0.0.1:53682/?state=…&code=…',
            ),
            KbActs(
              children: [
                FilledButton(
                  key: const Key('cal-google-finish'),
                  onPressed: _busy || !_address.text.contains('code=')
                      ? null
                      : () => _run((api) async {
                          final (account, n) = await api.finishGoogleCalendar(_address.text.trim());
                          if (!mounted) return;
                          setState(
                            () =>
                                _done = AppLocalizations.of(context).sxCalGoogleDone(account, '$n'),
                          );
                          await Future<void>.delayed(const Duration(milliseconds: 1500));
                          widget.onDone();
                        }),
                  child: Text(l.sxCalGoogleFinish),
                ),
              ],
            ),
          ],
        ],
        if (_error != null) KbLine(_error!, error: true),
      ],
    );
  }
}
