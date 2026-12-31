// G42.11: Settings › Extensions, native, as the page's Extensions.tsx (G24.9, drawn as the wizard
// on 2026-11-06): the magic integration and extension right under the question (God writes them,
// magic_extension.dart), what waits for the person (the agents' proposals, tested in a throwaway
// sandbox), the services connected (signing in opens the service's page in the system's browser,
// then the state is read again until it works), the generation of pictures, video and sound, the
// catalog of services (the protocol's MCP_CATALOG, ext_catalog.dart), the skills and tools
// installed, and the hand-made ones (a skill's .zip imported, a skill written, an MCP server by
// address or command). Every square opens a window (a sheet from below on a phone). Routes in
// api/extensions_api.dart.
import 'dart:async';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../../api/client.dart';
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../screens/canvas_screen.dart' show openCanvas;
import '../../screens/new_agent_screen.dart' show RgSwitch;
import '../../theme/colors.dart';
import '../../ui/dialogs.dart';
import '../../ui/icons.dart';
import '../../ui/markdown.dart';
import '../api/extensions_api.dart';
import '../api/skills_api.dart' show InstalledSkill;
import '../automations/automation_kit.dart';
import '../channels/calendars.dart' show CalendarsSection;
import '../channels/mailboxes.dart' show MailboxesSection;
import '../prompt_refiner.dart' show WordDiffView;
import '../rules_kit.dart';
import 'skill_history.dart' show SkillHistoryView;
import 'ext_catalog.dart';
import 'ext_kit.dart';
import 'magic_extension.dart';
import 'godot_view.dart';
import 'pixel_view.dart';
import 'program_view.dart';
import 'media_kind.dart';

/// The old Extensions page became three of the four pages of «What your agents can do»
/// (2026-12-02; the fourth, Tools, is `tools_screen.dart`): they share this screen's reading of the
/// server and its windows.
enum ExtPage { skills, connections, generation }

/// Opens one of the pages: a panel over the window on a computer, a whole screen on a phone. The
/// old way in (the bell, the magic automation's missing parts) lands on Connections.
Future<void> openExtensionsSettings(BuildContext context, [ExtPage page = ExtPage.connections]) =>
    openRulesPage(context, (panel) => ExtensionsScreen(panel: panel, page: page));

/// A .zip from this device: its name and bytes (the system's chooser; a test gives its own).
typedef PickZip = Future<(String, List<int>)?> Function();

/// Where the bytes of a download go: the system's «Save as» (a test gives its own).
typedef SaveBytes = Future<bool> Function(String name, Uint8List bytes);

Future<(String, List<int>)?> _systemZip() async {
  final f = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['zip']);
  final one = f.firstOrNull;
  return one == null ? null : (one.name, await one.readAsBytes());
}

Future<bool> _systemSave(String name, Uint8List bytes) async =>
    await FilePicker.saveFile(fileName: name, bytes: bytes) != null;

/// A drawn icon by kind of service (the page's CATEGORY_ICON).
RgIcons categoryIcon(String c) => switch (c) {
  'code' => RgIcons.terminal,
  'docs' => RgIcons.file,
  'web' => RgIcons.compass,
  'data' => RgIcons.layers,
  'work' => RgIcons.board,
  'design' => RgIcons.pencil,
  'cloud' => RgIcons.cpu,
  _ => RgIcons.monitor,
};

String categoryLabel(AppLocalizations l, String c) => switch (c) {
  'code' => l.xtExtCat_code,
  'docs' => l.xtExtCat_docs,
  'web' => l.xtExtCat_web,
  'data' => l.xtExtCat_data,
  'work' => l.xtExtCat_work,
  'design' => l.xtExtCat_design,
  'cloud' => l.xtExtCat_cloud,
  'home' => l.xtExtCat_home,
  _ => l.xtExtCatAll,
};

String _authLabel(AppLocalizations l, String type) => switch (type) {
  'app' => l.xtExtAuth_app,
  'oauth' => l.xtExtAuth_oauth,
  'none' => l.xtExtAuth_none,
  _ => l.xtExtAuth_header,
};

/// A server's state in words, for its square and its window.
String serviceState(AppLocalizations l, McpState? s) {
  if (s == null) return l.xtExtChecking;
  if (s.state == 'connected') return l.xtExtWorks('${s.tools}');
  if (s.state == 'login') return l.xtExtNeedsLogin;
  return l.xtExtBroken;
}

String kindLabel(AppLocalizations l, String kind) =>
    kind == 'tool' ? l.xtExtKindTool : l.xtExtKindSkill;

/// The project's name, or «platform».
String scopeLabel(AppLocalizations l, AppController app, String? projectId) => projectId == null
    ? l.xtScopePlatform
    : app.projects.where((p) => p.id == projectId).firstOrNull?.name ?? projectId;

/// `platform` or `project:<id>`, in words.
String installedScope(AppLocalizations l, AppController app, String scope) =>
    scope == 'platform' ? l.xtScopePlatform : scopeLabel(l, app, scope.substring(8));

/// Who an id is: «You», an agent's name, or the id.
String whoOf(AppLocalizations l, AppController app, String id) =>
    id == 'human' ? l.xtYou : app.agents.where((a) => a.id == id).firstOrNull?.name ?? id;

class ExtensionsScreen extends StatefulWidget {
  const ExtensionsScreen({
    super.key,
    this.panel = false,
    this.page = ExtPage.connections,
    this.pickZip,
    this.saveBytes,
  });

  final bool panel;
  final ExtPage page;
  final PickZip? pickZip;
  final SaveBytes? saveBytes;

  @override
  State<ExtensionsScreen> createState() => _ExtensionsScreenState();
}

class _ExtensionsScreenState extends State<ExtensionsScreen> {
  List<ExtProposal>? _proposals;
  List<MagicExt> _magic = const [];
  List<Installed> _installed = const [];
  List<SkillPack> _packs = const [];
  List<String> _skillsOff = const [];
  List<McpServer> _mcp = const [];
  List<McpState>? _status;
  MediaSetup? _media;
  GodotState? _godot;
  PixelState? _pixel;
  List<ProgramInfo> _programs = const [];
  String? _error;
  String? _note;

  /// Connections: the search and the filter (all, linked, online, computer, mcp).
  String _q = '';
  String _filter = 'all';

  /// Until when to look again for a sign-in finished in the browser.
  DateTime _watchUntil = DateTime(0);
  Timer? _watch;
  late final ValueNotifier<int> _changed = AppScope.read(context).live.automationsChanged;

  @override
  void initState() {
    super.initState();
    _changed.addListener(_reloadQuiet);
    unawaited(_load());
  }

  @override
  void dispose() {
    _watch?.cancel();
    _changed.removeListener(_reloadQuiet);
    super.dispose();
  }

  void _reloadQuiet() => unawaited(_load());

  RedGiantClient? get _client => AppScope.read(context).client;

  Future<void> _load() async {
    final c = _client;
    if (c == null) return;
    try {
      final r = await Future.wait<Object>([
        c.extProposals(),
        c.installedExtensions(),
        c.mcpServers(),
      ]);
      if (!mounted) return;
      setState(() {
        _proposals = r[0] as List<ExtProposal>;
        _installed = r[1] as List<Installed>;
        _mcp = r[2] as List<McpServer>;
        _error = null;
      });
    } on Exception catch (e) {
      if (mounted) setState(() => _error = rulesWhy(e));
    }
    unawaited(_loadStatus());
    unawaited(
      c.skillsOff().then(
        (l) => mounted ? setState(() => _skillsOff = l) : null,
        onError: (_) => mounted ? setState(() => _skillsOff = const []) : null,
      ),
    );
    unawaited(
      c.skillPacks().then(
        (l) => mounted ? setState(() => _packs = l) : null,
        onError: (_) => mounted ? setState(() => _packs = const []) : null,
      ),
    );
    unawaited(
      c.magicExts().then(
        (l) => mounted ? setState(() => _magic = l) : null,
        onError: (_) => mounted ? setState(() => _magic = const []) : null,
      ),
    );
    unawaited(
      c.mediaSetup().then((m) => mounted ? setState(() => _media = m) : null, onError: (_) {}),
    );
    unawaited(
      c.godotStatus().then((g) => mounted ? setState(() => _godot = g) : null, onError: (_) {}),
    );
    unawaited(
      c.pixelStatus().then((g) => mounted ? setState(() => _pixel = g) : null, onError: (_) {}),
    );
    unawaited(
      c.programs().then(
        (g) => mounted ? setState(() => _programs = g) : null,
        onError: (_) => mounted ? setState(() => _programs = const []) : null,
      ),
    );
  }

  Future<void> _loadStatus() async {
    final c = _client;
    if (c == null) return;
    try {
      final s = await c.mcpStatus();
      if (!mounted) return;
      setState(() => _status = s);
      // A sign-in in the browser: read again every three seconds until it works (five minutes).
      _watch?.cancel();
      if (DateTime.now().isBefore(_watchUntil) && s.any((x) => x.state == 'login')) {
        _watch = Timer(const Duration(seconds: 3), _loadStatus);
      }
    } on Exception {
      if (mounted) setState(() => _status = const []);
    }
  }

  /// Signs in to [name]: the service's page in the system's browser, or done already.
  Future<void> _signIn(String name) async {
    final c = _client;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    final r = await c.mcpLogin(name, c.base.origin);
    final url = r.url;
    if (url == null) {
      await _load();
      return;
    }
    _watchUntil = DateTime.now().add(const Duration(minutes: 5));
    if (mounted) setState(() => _note = l.g4211SignInOpened);
    await openOutside(url);
    if (r.manual && mounted) {
      // The service sends the browser to a localhost page that does not load: paste it here.
      await openAutoWindow<void>(
        context,
        title: l.xtPasteTitle,
        key: Key('xt-paste-$name'),
        child: (ctx, close) => _PasteBack(
          name: name,
          close: close,
          onDone: () async {
            close();
            await _load();
          },
        ),
      );
    }
    await _loadStatus();
  }

  Future<void> _openPack(SkillPack p) async {
    await openAutoWindow<void>(
      context,
      title: AppLocalizations.of(context).xtPackDesignTitle,
      wide: true,
      key: Key('xt-pack-${p.id}'),
      child: (ctx, close) => _PackView(
        pack: p,
        close: close,
        onChanged: () async {
          final c = _client;
          if (c == null) return null;
          final fresh = await c.skillPacks();
          if (mounted) setState(() => _packs = fresh);
          unawaited(_load());
          return fresh.where((x) => x.id == p.id).firstOrNull;
        },
      ),
    );
  }

  Future<void> _openProposal(ExtProposal p) async {
    await openAutoWindow<void>(
      context,
      title: p.name,
      wide: true,
      key: Key('xt-proposal-${p.id}'),
      child: (ctx, close) => _ProposalView(p: p, onDone: _load, close: close),
    );
  }

  Future<void> _openCatalog(CatalogEntry e) async {
    final added = _mcp.any((m) => m.name == e.id);
    await openAutoWindow<void>(
      context,
      title: e.name,
      key: Key('xt-entry-${e.id}'),
      child: (ctx, close) => _CatalogWindow(
        entry: e,
        added: added,
        close: close,
        onAdded: (signsIn) async {
          close();
          await _load();
          if (signsIn) {
            try {
              await _signIn(e.id);
            } on ApiException catch (err) {
              if (mounted) setState(() => _error = err.message);
            }
          }
        },
      ),
    );
  }

  Future<void> _openServer(McpServer m) async {
    final l = AppLocalizations.of(context);
    final app = AppScope.read(context);
    final e = catalogEntry(m.name);
    final s = _status?.where((x) => x.name == m.name).firstOrNull;
    await openAutoWindow<void>(
      context,
      title: e?.name ?? m.name,
      key: Key('xt-server-${m.name}'),
      child: (ctx, close) => _ServerWindow(
        server: m,
        state: s,
        scope: scopeLabel(l, app, m.projectId),
        onRemove: () async {
          await _client?.removeMcp(m.name);
          close();
          await _load();
        },
        onConnect: () async {
          close();
          await _signIn(m.name);
        },
        close: close,
      ),
    );
  }

  /// A skill's switch: off leaves it out of new conversations (an open one keeps its set).
  Future<void> _setSkillOn(String name, bool on) async {
    final c = _client;
    if (c == null) return;
    final before = _skillsOff;
    final next = on ? [...before.where((n) => n != name)] : {...before, name}.toList();
    setState(() => _skillsOff = next);
    try {
      final kept = await c.setSkillsOff(next);
      if (mounted) setState(() => _skillsOff = kept);
    } on Exception {
      if (mounted) setState(() => _skillsOff = before);
    }
  }

  Future<void> _openInstalled(Installed x) async {
    final l = AppLocalizations.of(context);
    final app = AppScope.read(context);
    await openAutoWindow<void>(
      context,
      title: x.name,
      wide: x.kind == 'skill',
      key: Key('xt-installed-${x.name}'),
      child: (ctx, close) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (x.description.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(x.description, style: TextStyle(color: RgColors.of(ctx).dim)),
            ),
          Facts(
            rows: [
              (l.xtXwKind, factText(kindLabel(l, x.kind))),
              (l.xtScope, factText(installedScope(l, app, x.scope))),
              (l.xtXwFile, MonoText(x.path)),
            ],
          ),
          if (x.kind == 'skill') ...[
            AutoHelp(l.xtSkillDownloadHelp),
            SkillHistoryView(
              skill: InstalledSkill(name: x.name, description: x.description, scope: x.scope),
              who: (id) => id == null ? l.xtSvUnknown : whoOf(l, app, id),
            ),
          ],
          WindowActs(
            children: [
              if (x.kind == 'skill')
                OutlinedButton.icon(
                  key: const Key('xt-skill-download'),
                  onPressed: () async {
                    final c = _client;
                    if (c == null) return;
                    try {
                      final bytes = await c.exportSkill(x.name, x.scope);
                      await (widget.saveBytes ?? _systemSave)('${x.name}.zip', bytes);
                    } on ApiException catch (e) {
                      if (mounted) setState(() => _error = e.message);
                    }
                  },
                  icon: const RgIcon(RgIcons.download, size: 17),
                  label: Text(l.xtSkillDownload),
                ),
              FilledButton.icon(
                key: const Key('xt-open-file'),
                onPressed: () {
                  close();
                  unawaited(openCanvas(context, scope: x.scope, path: x.path, title: x.name));
                },
                icon: const RgIcon(RgIcons.pencil, size: 17, color: Colors.white),
                label: Text(l.xtXwOpenFile),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> _openMedia(String kind) async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: mediaKindLabel(l, kind),
      key: Key('xt-media-window-$kind'),
      child: (ctx, close) => MediaKindView(kind: kind, onChanged: _load, close: close),
    );
  }

  Future<void> _openGodot({bool download = false}) async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: l.xtGodotTitle,
      key: const Key('xt-godot'),
      child: (ctx, close) => GodotView(close: close, onChanged: _load, autoInstall: download),
    );
    await _load();
  }

  Future<void> _openProgram(ProgramInfo p, {bool download = false}) async {
    await openAutoWindow<void>(
      context,
      title: p.name,
      key: Key('xt-program-window-${p.id}'),
      child: (ctx, close) =>
          ProgramView(id: p.id, close: close, onChanged: _load, autoInstall: download),
    );
    await _load();
  }

  Future<void> _openPixel({bool download = false}) async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: l.xtPixelTitle,
      key: const Key('xt-pixel'),
      child: (ctx, close) => PixelView(close: close, onChanged: _load, autoInstall: download),
    );
    await _load();
  }

  Future<void> _startMagic(String kind) async {
    final m = await openMagicExtStart(context, kind);
    if (m == null || !mounted) return;
    setState(() => _magic = [m, ..._magic.where((x) => x.id != m.id)]);
    await _openMagic(m);
  }

  Future<void> _openMagic(MagicExt m) async {
    await openMagicExtChat(context, m, onChange: _load);
    await _load();
  }

  Future<void> _newSkill() async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: l.xtNewSkill,
      wide: true,
      key: const Key('xt-new-skill'),
      child: (ctx, close) => _NewSkill(
        onDone: () {
          close();
          unawaited(_load());
        },
        close: close,
      ),
    );
  }

  Future<void> _addServer() async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: l.xtAddServer,
      key: const Key('xt-add-server'),
      child: (ctx, close) => _McpForm(
        onDone: () {
          close();
          unawaited(_load());
        },
        close: close,
      ),
    );
  }

  Future<void> _importSkill() async {
    final l = AppLocalizations.of(context);
    await openAutoWindow<void>(
      context,
      title: l.xtSkillImport,
      key: const Key('xt-import'),
      child: (ctx, close) =>
          _ImportSkill(pick: widget.pickZip ?? _systemZip, onDone: _load, close: close),
    );
  }

  Future<void> _openFailed(List<ExtProposal> failed) async {
    final l = AppLocalizations.of(context);
    final app = AppScope.read(context);
    await openAutoWindow<void>(
      context,
      title: l.xtFailedTests,
      wide: true,
      key: const Key('xt-failed'),
      child: (ctx, close) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AutoHelp(l.xtXwFailedLead),
          AutoGrid(
            children: [
              for (final p in failed)
                _proposalTile(
                  l,
                  app,
                  p,
                  waiting: false,
                  onTap: () {
                    close();
                    unawaited(_openProposal(p));
                  },
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _proposalTile(
    AppLocalizations l,
    AppController app,
    ExtProposal p, {
    required bool waiting,
    required VoidCallback onTap,
  }) => AutoTile(
    key: Key('xt-prop-${p.id}'),
    icon: p.isTool ? RgIcons.tool : RgIcons.book,
    title: p.name,
    badge: kindLabel(l, p.kind),
    text: p.updateLine ?? p.description,
    state: '${waiting ? l.xtXwWaitsYou : l.xtXwTestsFailed} · ${l.xtBy} ${whoOf(l, app, p.author)}',
    onTap: onTap,
  );

  /// «Waits for you»: a proposal's line in the strip on top of the page it concerns.
  List<(String, String)> _stripItems(AppLocalizations l, AppController app, String kind) => [
    for (final p in _proposals ?? const <ExtProposal>[])
      if (p.status == 'pending' &&
          p.kind == kind &&
          !{
            for (final m in _magic)
              for (final x in m.parts) x.proposalId,
          }.contains(p.id))
        (p.id, l.xtCapWaitLine(whoOf(l, app, p.author), p.name)),
  ];

  /// The magic packages of one kind, being built or installed (the page's `MagicList`).
  List<Widget> _magicList(AppLocalizations l, String kind) {
    final list = [
      for (final m in _magic)
        if (m.kind == kind && m.status != 'dismissed') m,
    ];
    if (list.isEmpty) return const [];
    return [
      RulesSub(title: l.xtMxListTitle, lead: l.xtMxListLead, icon: RgIcons.spark),
      AutoGrid(
        children: [
          for (final m in list)
            AutoTile(
              key: Key('xt-magic-${m.id}'),
              icon: RgIcons.spark,
              gold: true,
              on: m.status == 'ready' || m.status == 'done',
              title: m.title,
              badge: m.status == 'ready'
                  ? (m.canApprove ? l.xtMxBadgeApprove : l.xtMxBadgeMissing)
                  : m.status == 'done'
                  ? l.xtMxBadgeInstalled
                  : null,
              text: m.request,
              state: magicExtState(l, m.status),
              onTap: () => _openMagic(m),
            ),
        ],
      ),
    ];
  }

  Widget _failedLink(AppLocalizations l, RgColors c, List<ExtProposal> failed) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Align(
      alignment: Alignment.centerLeft,
      child: TextButton.icon(
        key: const Key('xt-failed-open'),
        onPressed: () => _openFailed(failed),
        icon: RgIcon(RgIcons.shield, size: 16, color: c.accent),
        label: Text('${l.xtFailedTests} (${failed.length})'),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final app = AppScope.of(context);
    final proposals = _proposals;
    final failed = [
      for (final p in proposals ?? const <ExtProposal>[])
        if (p.status == 'failed') p,
    ].take(5).toList();
    final page = widget.page;
    return RulesPage(
      pageKey: Key('extensions-${page.name}'),
      title: switch (page) {
        ExtPage.skills => l.xtCapSkills,
        ExtPage.connections => l.xtCapConnections,
        ExtPage.generation => l.xtCapGeneration,
      },
      panel: widget.panel,
      question: switch (page) {
        ExtPage.skills => l.xtCapSkillsQ,
        ExtPage.connections => l.xtCapConnQ,
        ExtPage.generation => l.xtCapGenQ,
      },
      lead: switch (page) {
        ExtPage.skills => l.xtCapSkillsLead,
        ExtPage.connections => l.xtCapConnLead,
        ExtPage.generation => l.xtCapGenLead,
      },
      children: [
        if (_error != null) RulesLoading(error: _error),
        if (_note != null) AutoNotice(_note!, key: const Key('xt-note')),
        if (proposals == null && _error == null) const RulesLoading(),
        ...switch (page) {
          ExtPage.skills => _skills(l, c, app, failed),
          ExtPage.connections => _connections(l, c, app, failed),
          ExtPage.generation => _generation(l),
        },
      ],
    );
  }

  // ---- Skills: the packs, the skills installed, the magic card and the hand-made ones ----
  List<Widget> _skills(
    AppLocalizations l,
    RgColors c,
    AppController app,
    List<ExtProposal> failed,
  ) {
    final inPack = {
      for (final p in _packs)
        for (final n in p.skills) n: l.xtPackDesignTitle,
    };
    final mine = [
      for (final x in _installed)
        if (x.kind == 'skill') x,
    ];
    return [
      ExtStrip(
        items: _stripItems(l, app, 'skill'),
        onOpen: (id) {
          final p = _proposals?.where((x) => x.id == id).firstOrNull;
          if (p != null) unawaited(_openProposal(p));
        },
      ),
      MagicCtaCard(
        cardKey: const Key('xt-magic-extension'),
        title: l.xtCapSkillNewTitle,
        tile: l.xtCapSkillNewText,
        onTap: () => _startMagic('extension'),
      ),
      ..._magicList(l, 'extension'),
      if (_packs.isNotEmpty) ...[
        RulesSub(title: l.xtPacksTitle, lead: l.xtPacksLead),
        AutoGrid(
          key: const Key('xt-packs'),
          children: [
            for (final p in _packs)
              AutoTile(
                key: Key('xt-pack-tile-${p.id}'),
                on: p.all,
                icon: RgIcons.book,
                title: l.xtPackDesignTitle,
                badge: l.xtPackSkillsCount('${p.skills.length}'),
                text: l.xtPackDesignText,
                state: p.installed.isEmpty
                    ? l.xtCapPackNone
                    : l.xtCapPackState('${p.installed.length}', '${p.skills.length}'),
                onTap: () => _openPack(p),
              ),
          ],
        ),
      ],
      RulesSub(title: l.xtCapSkillMine, lead: l.xtCapSkillMineLead),
      if (mine.isEmpty && _proposals != null) AutoHelp(l.xtCapSkillNone),
      AutoGrid(
        key: const Key('xt-installed'),
        children: [
          for (final x in mine)
            AutoTile(
              key: Key('xt-inst-${x.scope}-${x.kind}-${x.name}'),
              on: !_skillsOff.contains(x.name),
              icon: RgIcons.book,
              title: x.name,
              badge:
                  inPack[x.name] ??
                  (x.scope == 'platform' ? null : installedScope(l, app, x.scope)),
              text: x.description,
              state: _skillsOff.contains(x.name) ? l.xtCapSkillOff : l.xtCapSkillOn,
              trailing: Semantics(
                label: '${l.xtCapSkillSwitch}: ${x.name}',
                child: InkWell(
                  key: Key('xt-skill-sw-${x.name}'),
                  borderRadius: BorderRadius.circular(13),
                  onTap: () => unawaited(_setSkillOn(x.name, _skillsOff.contains(x.name))),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 4, 0, 4),
                    child: RgSwitch(on: !_skillsOff.contains(x.name)),
                  ),
                ),
              ),
              onTap: () => _openInstalled(x),
            ),
        ],
      ),
      const SizedBox(height: 12),
      AutoGrid(
        children: [
          AutoTile(
            key: const Key('xt-own-skill'),
            icon: RgIcons.pencil,
            title: l.xtNewSkill,
            text: l.xtXwNewSkillText,
            onTap: _newSkill,
          ),
          AutoTile(
            key: const Key('xt-own-import'),
            icon: RgIcons.upload,
            title: l.xtSkillImport,
            text: l.xtXwImportText,
            onTap: _importSkill,
          ),
        ],
      ),
      if (failed.isNotEmpty) _failedLink(l, c, failed),
    ];
  }

  // ---- Connections: services, programs on the computer and MCP servers are one thing ----
  List<Widget> _connections(
    AppLocalizations l,
    RgColors c,
    AppController app,
    List<ExtProposal> failed,
  ) {
    final lang = l.localeName.startsWith('it') ? 'it' : 'en';
    final words = _q.trim().toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty);
    bool match(String text) => words.every((w) => text.toLowerCase().contains(w));
    final added = {for (final m in _mcp) m.name};
    McpState? stateOf(String name) => _status?.where((x) => x.name == name).firstOrNull;
    final services =
        [
          for (final e in mcpCatalog)
            if (match('${e.name} ${e.description(lang)} ${e.id}') &&
                (_filter == 'all' ||
                    _filter == 'online' ||
                    (_filter == 'linked' && added.contains(e.id))))
              e,
        ]..sort((x, y) {
          final byLinked = (added.contains(y.id) ? 1 : 0) - (added.contains(x.id) ? 1 : 0);
          return byLinked != 0 ? byLinked : (y.official ? 1 : 0) - (x.official ? 1 : 0);
        });
    final own = [
      for (final m in _mcp)
        if (catalogEntry(m.name) == null &&
            match(m.name) &&
            (_filter == 'all' || _filter == 'mcp' || _filter == 'linked'))
          m,
    ];
    bool program(String name, bool linked) =>
        match(name) &&
        (_filter == 'all' || _filter == 'computer' || (_filter == 'linked' && linked));
    final godot = _godot;
    final pixel = _pixel;
    Widget godotTile(GodotState godot) => AutoTile(
      key: const Key('xt-godot-tile'),
      on: godot.found,
      icon: RgIcons.play,
      logo: 'assets/logos/godot.svg',
      title: 'Godot',
      badge: l.xtCapFilterComputer,
      text: l.xtCapProgramGodot,
      state: godot.found
          ? l.xtCapLinkedProgram(godot.version ?? godot.wanted)
          : (godot.canDownload ? null : l.xtCapNotAvailable),
      action: !godot.found && godot.canDownload
          ? FilledButton.icon(
              key: const Key('xt-godot-download'),
              onPressed: () => _openGodot(download: true),
              icon: const RgIcon(RgIcons.download, size: 16, color: Colors.white),
              label: Text(l.xtCapDownloadLink(godot.size)),
            )
          : null,
      onTap: _openGodot,
    );
    Widget pixelTile(PixelState pixel) => AutoTile(
      key: const Key('xt-pixel-tile'),
      on: pixel.found,
      icon: RgIcons.image,
      title: 'Pixelorama',
      badge: l.xtCapFilterComputer,
      text: l.xtCapProgramPixel,
      state: pixel.found
          ? l.xtCapLinkedProgram(pixel.version ?? pixel.wanted)
          : (pixel.canDownload ? null : l.xtCapNotAvailable),
      action: !pixel.found && pixel.canDownload
          ? FilledButton.icon(
              key: const Key('xt-pixel-download'),
              onPressed: () => _openPixel(download: true),
              icon: const RgIcon(RgIcons.download, size: 16, color: Colors.white),
              label: Text(l.xtCapDownloadLink(pixel.size)),
            )
          : null,
      onTap: _openPixel,
    );
    Widget programTile(ProgramInfo p) => AutoTile(
      key: Key('xt-program-${p.id}'),
      on: p.found,
      icon: programIcon(p.id),
      title: p.name,
      badge: l.xtCapFilterComputer,
      text: programText(l, p.id),
      state: programState(l, p),
      action: !p.found && p.canDownload
          ? FilledButton.icon(
              key: Key('xt-program-download-${p.id}'),
              onPressed: () => _openProgram(p, download: true),
              icon: const RgIcon(RgIcons.download, size: 16, color: Colors.white),
              label: Text(l.xtCapDownloadLink(p.size)),
            )
          : null,
      onTap: () => _openProgram(p),
    );
    Widget serviceTile(CatalogEntry e) => Builder(
      builder: (context) {
        final linked = added.contains(e.id);
        final st = stateOf(e.id);
        return AutoTile(
          key: Key('xt-cat-entry-${e.id}'),
          on: linked,
          icon: categoryIcon(e.category),
          title: e.name,
          badge: e.official ? l.xtExtOfficial : null,
          text: e.description(lang),
          state: linked
              ? (st == null
                    ? l.xtCapLinkedNoCount
                    : st.state == 'connected'
                    ? l.xtCapLinkedTools('${st.tools}')
                    : serviceState(l, st))
              : e.signsIn
              ? l.xtCapNeedsSignIn
              : e.needsKey
              ? l.xtCapNeedsKey
              : l.xtCapToLink,
          onTap: () {
            final m = _mcp.where((x) => x.name == e.id).firstOrNull;
            if (m != null) {
              unawaited(_openServer(m));
            } else {
              unawaited(_openCatalog(e));
            }
          },
        );
      },
    );
    Widget ownTile(McpServer m) => AutoTile(
      key: Key('xt-own-mcp-${m.name}'),
      on: true,
      icon: RgIcons.server,
      title: m.name,
      badge: l.xtCapFilterMcp,
      text: scopeLabel(l, app, m.projectId),
      state: serviceState(l, stateOf(m.name)),
      onTap: () => _openServer(m),
    );
    final ready = [
      for (final m in _magic)
        if (m.kind == 'integration' && m.status == 'ready')
          (m.id, l.xtCapWaitLine(whoOf(l, app, m.agentId), m.title)),
    ];
    return [
      ExtStrip(
        items: ready,
        onOpen: (id) {
          final m = _magic.where((x) => x.id == id).firstOrNull;
          if (m != null) unawaited(_openMagic(m));
        },
      ),
      MagicCtaCard(
        cardKey: const Key('xt-magic-integration'),
        title: l.xtCapConnMagicTitle,
        tile: l.xtCapConnMagicText,
        onTap: () => _startMagic('integration'),
      ),
      ..._magicList(l, 'integration'),
      // p3.18.0: the person's mailboxes and calendars (before on the Automations screen).
      RulesSub(title: l.xtMailTitle, lead: l.xtMailLead, icon: RgIcons.mail),
      const MailboxesSection(),
      RulesSub(title: l.sxCalTitle, lead: l.sxCalPurpose, icon: RgIcons.clock),
      const CalendarsSection(),
      const SizedBox(height: 4),
      SearchField(
        hint: l.xtCapConnSearch,
        value: _q,
        fieldKey: const Key('xt-search'),
        onChanged: (v) => setState(() => _q = v),
      ),
      const SizedBox(height: 8),
      AutoChips<String>(
        options: [
          ('all', l.xtCapFilterAll),
          ('linked', l.xtCapFilterLinked),
          ('online', l.xtCapFilterOnline),
          ('computer', l.xtCapFilterComputer),
          ('mcp', l.xtCapFilterMcp),
        ],
        value: [_filter],
        keyOf: (f) => 'xt-filter-$f',
        onChanged: (v) => setState(() => _filter = v.firstOrNull ?? 'all'),
      ),
      const SizedBox(height: 12),
      RulesSub(title: l.xtCapFilterLinked),
      AutoGrid(
        key: const Key('xt-catalog'),
        children: [
          if (godot != null && godot.found && program('Godot', true)) godotTile(godot),
          if (pixel != null && pixel.found && program('Pixelorama', true)) pixelTile(pixel),
          for (final p in _programs)
            if (p.found && program(p.name, true)) programTile(p),
          for (final e in services)
            if (added.contains(e.id)) serviceTile(e),
          for (final m in own) ownTile(m),
        ],
      ),
      if (_filter != 'linked' && _filter != 'mcp') ...[
        RulesSub(title: l.xtCapToLink),
        AutoGrid(
          key: const Key('xt-to-link'),
          children: [
            if (godot != null && !godot.found && program('Godot', false)) godotTile(godot),
            if (pixel != null && !pixel.found && program('Pixelorama', false)) pixelTile(pixel),
            for (final p in _programs)
              if (!p.found && program(p.name, false)) programTile(p),
            for (final e in services)
              if (!added.contains(e.id)) serviceTile(e),
          ],
        ),
      ],
      RulesSub(title: l.xtCapMcpTitle, lead: l.xtCapMcpLead),
      if (_mcp.isEmpty) AutoHelp(l.xtCapNothing),
      AutoGrid(
        key: const Key('xt-connected'),
        children: [
          for (final m in _mcp)
            Builder(
              builder: (context) {
                final st = stateOf(m.name);
                return AutoTile(
                  key: Key('xt-mcp-${m.name}'),
                  on: st?.state == 'connected',
                  icon: RgIcons.server,
                  title: m.name,
                  text: m.address,
                  state: st?.state == 'connected' ? l.xtCapMcpOn : serviceState(l, st),
                  onTap: () => _openServer(m),
                );
              },
            ),
          AutoTile(
            key: const Key('xt-own-server'),
            icon: RgIcons.plus,
            title: l.xtCapMcpAdd,
            text: l.xtXwServerText,
            onTap: _addServer,
          ),
        ],
      ),
      if (_status?.any((x) => x.state == 'error') ?? false) AutoHelp(l.xtExtBrokenHelp),
      Padding(
        padding: const EdgeInsets.only(top: 16),
        child: Text(
          l.xtCapGodotCredit,
          key: const Key('xt-godot-credit'),
          style: TextStyle(color: c.dim, fontSize: 12),
        ),
      ),
      if (failed.isNotEmpty) _failedLink(l, c, failed),
    ];
  }

  // ---- Generation: the media as big tiles ----
  List<Widget> _generation(AppLocalizations l) {
    final media = _media;
    if (media == null) return const [];
    return [
      SwitchLine(
        key: const Key('xt-media-native'),
        title: l.xtMediaNativeTitle,
        help: l.xtMediaNativeHelp,
        on: media.native,
        onChanged: (on) async {
          try {
            await _client?.setMediaNative(on);
          } on ApiException catch (e) {
            if (mounted) setState(() => _error = e.message);
          }
          await _load();
        },
      ),
      const SizedBox(height: 8),
      AutoGrid(
        key: const Key('xt-media'),
        children: [
          for (final k in mediaKinds)
            if (mediaProviders.any((p) => p.models(k).isNotEmpty))
              AutoTile(
                key: Key('xt-media-tile-$k'),
                on: mediaReady(media, k),
                icon: mediaKindIcon(k),
                title: mediaKindLabel(l, k),
                text: mediaKindHelp(l, k),
                state: mediaKindState(l, media, k) ?? l.xtCapGenNone,
                onTap: () => _openMedia(k),
              ),
        ],
      ),
      AutoHelp(l.xtCapGenHint),
    ];
  }
}

/// What waits for the person on a page: a gold strip with one line per proposal.
class ExtStrip extends StatelessWidget {
  const ExtStrip({super.key, required this.items, required this.onOpen});

  final List<(String, String)> items;
  final ValueChanged<String> onOpen;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final gold = godColor(context);
    return Container(
      key: const Key('xt-strip'),
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
      decoration: BoxDecoration(
        color: Color.alphaBlend(gold.withValues(alpha: .12), c.panel),
        border: Border.all(color: godLine(context)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            l.xtCapWaitTitle,
            style: TextStyle(color: c.warnText, fontWeight: FontWeight.w800),
          ),
          for (final (id, line) in items)
            Row(
              children: [
                Expanded(
                  child: Text(line, style: TextStyle(color: c.text)),
                ),
                TextButton(
                  key: Key('xt-strip-$id'),
                  onPressed: () => onOpen(id),
                  child: Text(l.xtCapRead),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

/// An agent's proposal read in a window (from the strip on top of the Tools page too).
Future<void> openExtProposal(BuildContext context, ExtProposal p, Future<void> Function() onDone) =>
    openAutoWindow<void>(
      context,
      title: p.name,
      wide: true,
      key: Key('xt-proposal-${p.id}'),
      child: (ctx, close) => _ProposalView(p: p, onDone: onDone, close: close),
    );

/// An agent's proposal, read in full: what it does, its files, how its tests went.
class _ProposalView extends StatefulWidget {
  const _ProposalView({required this.p, required this.onDone, required this.close});

  final ExtProposal p;
  final Future<void> Function() onDone;
  final void Function([void]) close;

  @override
  State<_ProposalView> createState() => _ProposalViewState();
}

class _ProposalViewState extends State<_ProposalView> {
  bool _comparing = false;
  bool _busy = false;
  String? _error;

  Future<void> _decide(bool approve) async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.decideExtension(widget.p.id, approve: approve);
      await widget.onDone();
      widget.close();
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final app = AppScope.of(context);
    final p = widget.p;
    final update = p.isUpdate;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Facts(
          rows: [
            (l.xtXwKind, factText(update ? l.xtXwUpdates : kindLabel(l, p.kind))),
            (l.xtScope, factText(scopeLabel(l, app, p.projectId))),
            (l.xtXwAuthor, factText(whoOf(l, app, p.author))),
          ],
        ),
        if (p.description.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(p.description, style: TextStyle(color: c.text, height: 1.45)),
          ),
        if (p.summary != null && !(update && p.updateLine != null))
          _Card(title: l.xtXwSummary, text: p.summary!),
        if (p.scripts.isNotEmpty && p.status == 'pending' && p.author != 'human')
          WarnLine(l.xtXwScripts(p.scripts.join(', '))),
        if (update && p.updateLine != null)
          _Card(title: l.xtSvLineTitle, text: p.updateLine!, key: const Key('xt-update-line')),
        if (update && p.previousSkillMd != null && p.proposedSkillMd != null) ...[
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              key: const Key('xt-proposal-compare'),
              onPressed: () => setState(() => _comparing = !_comparing),
              child: Text(_comparing ? l.xtSvHideCompare : l.xtSvCompareFull),
            ),
          ),
          if (_comparing) WordDiffView(before: p.previousSkillMd!, after: p.proposedSkillMd!),
          if (p.status == 'pending') AutoHelp(l.xtSvNextSession),
        ],
        if (update && p.previousSkillMd != null) ...[
          Details(title: l.xtXwPrevious, child: CodeBox(p.previousSkillMd!)),
          if (p.kept.isNotEmpty) AutoHelp(l.xtXwKeptFiles(p.kept.join(', '))),
        ],
        if (p.command != null) CodeBox(p.command!),
        if (p.body != null && p.body!.isNotEmpty)
          Padding(padding: const EdgeInsets.only(bottom: 8), child: SafeMarkdown(p.body!)),
        for (final f in p.files.entries) Details(title: f.key, mono: true, child: CodeBox(f.value)),
        if (p.report.isNotEmpty) AutoLb(l.xtXwTests),
        for (final r in p.report)
          AutoNotice(
            '${r.name}: ${r.detail.split('\n').first}',
            error: !r.passed,
            key: Key('xt-test-${r.name}'),
          ),
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: p.status == 'pending'
              ? [
                  TextButton(
                    key: const Key('xt-reject'),
                    style: TextButton.styleFrom(foregroundColor: c.err),
                    onPressed: _busy ? null : () => _decide(false),
                    child: Text(l.xtReject),
                  ),
                  FilledButton(
                    key: const Key('xt-approve'),
                    onPressed: _busy ? null : () => _decide(true),
                    child: Text(l.xtApprove),
                  ),
                ]
              : [FilledButton(onPressed: () => widget.close(), child: Text(l.xtWzDoneBtn))],
        ),
      ],
    );
  }
}

/// A card with a title and its text (the page's `wz-card wz-left`).
class _Card extends StatelessWidget {
  const _Card({super.key, required this.title, required this.text});

  final String title;
  final String text;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Container(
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
          Text(
            title,
            style: TextStyle(color: c.text, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(text, style: TextStyle(color: c.text, height: 1.45)),
        ],
      ),
    );
  }
}

/// The catalog: a search, the kinds as chips, one square per service. On a phone one kind at a
/// time (the first at the start), or what the search finds among all of them.
/// A catalog entry's window: what it is, how it signs in, and adding it.
class _CatalogWindow extends StatelessWidget {
  const _CatalogWindow({
    required this.entry,
    required this.added,
    required this.close,
    required this.onAdded,
  });

  final CatalogEntry entry;
  final bool added;
  final void Function([void]) close;
  final Future<void> Function(bool signsIn) onAdded;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final lang = l.localeName.startsWith('it') ? 'it' : 'en';
    final e = entry;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text(e.description(lang), style: TextStyle(color: c.text, height: 1.45)),
        ),
        Facts(
          rows: [
            (l.xtXwSource, factText(e.official ? l.xtExtOfficial : l.xtExtCommunity)),
            (
              l.xtXwSignIn,
              factText(
                '${_authLabel(l, e.authType)}${e.unverified ? ' · ${l.xtExtUnverifiedShort}' : ''}',
              ),
            ),
          ],
        ),
        if (e.homepage.isNotEmpty) OutsideLink(label: l.xtExtMore, url: e.homepage),
        if (added) ...[
          AutoNotice(l.xtExtAdded),
          WindowActs(
            children: [FilledButton(onPressed: () => close(), child: Text(l.xtWzDoneBtn))],
          ),
        ] else
          _AddForm(entry: e, onDone: onAdded, onCancel: () => close()),
      ],
    );
  }
}

/// Adding one entry: where it works and what it needs from the person (a key, their app…).
class _AddForm extends StatefulWidget {
  const _AddForm({required this.entry, required this.onDone, required this.onCancel});

  final CatalogEntry entry;
  final Future<void> Function(bool signsIn) onDone;
  final VoidCallback onCancel;

  @override
  State<_AddForm> createState() => _AddFormState();
}

class _AddFormState extends State<_AddForm> {
  String _scope = '';
  String _key = '';
  String _url = '';
  String _clientId = '';
  String _clientSecret = '';
  final _fields = <String, String>{};
  bool _busy = false;
  String? _error;

  CatalogEntry get e => widget.entry;

  bool get _ready =>
      (!e.needsKey || _key.trim().isNotEmpty) &&
      (e.userUrl == null || _url.trim().isNotEmpty) &&
      (e.authType != 'app' ||
          (_clientId.trim().isNotEmpty &&
              (e.auth['secret'] != true || _clientSecret.trim().isNotEmpty))) &&
      (e.authType != 'fields' ||
          e.fields.every((f) => f.optional || (_fields[f.env] ?? '').trim().isNotEmpty));

  Future<void> _add() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final config = catalogConfig(
        e,
        CatalogInput(
          key: _key,
          url: _url,
          fields: Map.of(_fields),
          clientId: _clientId,
          clientSecret: _clientSecret,
        ),
      );
      await c.setMcp({'name': e.id, 'projectId': _scope.isEmpty ? null : _scope, ...config});
      await widget.onDone(e.signsIn);
    } on FormatException catch (err) {
      if (mounted) setState(() => _error = err.message);
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final app = AppScope.of(context);
    final lang = l.localeName.startsWith('it') ? 'it' : 'en';
    final a = e.auth;
    final origin = app.client?.base.origin ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (e.note(lang) case final n?) WarnLine(n),
        if (e.unverified) AutoHelp(l.xtExtUnverified),
        if (e.guide != null)
          Details(
            key: const Key('xt-guide'),
            open: e.authType == 'app' || e.authType == 'fields',
            title: e.authType == 'app' ? l.xtExtAppGuide(e.name) : l.xtExtGuide(e.name),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _GuideSteps(
                  steps: guideSteps(e.guide, lang),
                  redirect: '$origin/api/extensions/oauth/callback',
                ),
                if (e.authType == 'app' && a['consoleUrl'] is String)
                  OutsideLink(label: l.xtExtAppConsole(e.name), url: a['consoleUrl'] as String),
              ],
            ),
          ),
        PickBox<String>(
          label: l.xtExtWhere,
          help: l.xtExtWhereHelp,
          boxKey: const Key('xt-where'),
          options: [
            ('', l.xtExtEverywhere),
            for (final p in app.projects) (p.id, l.xtExtOnlyProject(p.name)),
          ],
          value: _scope,
          onChanged: (v) => setState(() => _scope = v),
        ),
        const SizedBox(height: 10),
        if (e.userUrl case final u?)
          AutoField(
            label: l.xtExtServerUrl(e.name),
            help: l.xtExtServerUrlHelp,
            hint: '${u['example'] ?? ''}',
            value: _url,
            fieldKey: const Key('xt-user-url'),
            onChanged: (v) => setState(() => _url = v),
          ),
        if (e.authType == 'app') ...[
          AutoField(
            label: l.xtExtClientId,
            value: _clientId,
            fieldKey: const Key('xt-client-id'),
            onChanged: (v) => setState(() => _clientId = v),
          ),
          const SizedBox(height: 10),
          SecretField(
            label: a['secret'] == true ? l.xtExtClientSecret : l.xtExtClientSecretOptional,
            help: l.xtExtKeyHelp,
            fieldKey: const Key('xt-client-secret'),
            onChanged: (v) => setState(() => _clientSecret = v),
          ),
        ],
        if (e.authType == 'fields')
          for (final f in e.fields)
            f.secret
                ? SecretField(
                    label: f.label(lang),
                    hint: f.example,
                    fieldKey: Key('xt-field-${f.env}'),
                    onChanged: (v) => setState(() => _fields[f.env] = v),
                  )
                : Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: AutoField(
                      label: f.label(lang),
                      hint: f.example,
                      value: _fields[f.env] ?? '',
                      fieldKey: Key('xt-field-${f.env}'),
                      onChanged: (v) => setState(() => _fields[f.env] = v),
                    ),
                  ),
        if (e.needsKey) ...[
          SecretField(
            label: l.xtExtKey(e.name),
            help: l.xtExtKeyHelp,
            hint: a['keyExample'] as String?,
            fieldKey: const Key('xt-key'),
            onChanged: (v) => setState(() => _key = v),
          ),
          if (a['keyUrl'] is String)
            OutsideLink(label: l.xtExtKeyWhere(e.name), url: a['keyUrl'] as String),
        ],
        if (e.signsIn) AutoHelp(l.xtExtOauthHelp(e.name)),
        if (_error != null) AutoNotice(_error!, error: true, key: const Key('xt-add-error')),
        WindowActs(
          children: [
            TextButton(onPressed: widget.onCancel, child: Text(l.xtCancel)),
            FilledButton(
              key: const Key('xt-add'),
              onPressed: _busy || !_ready ? null : _add,
              child: Text(e.signsIn ? l.xtExtAddAndConnect : l.xtExtAdd),
            ),
          ],
        ),
      ],
    );
  }
}

/// A guide in steps, with the server's return address ready to copy where it is needed.
class _GuideSteps extends StatelessWidget {
  const _GuideSteps({required this.steps, required this.redirect});

  final List<String> steps;
  final String redirect;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, step) in steps.indexed)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 22,
                  child: Text('${i + 1}.', style: TextStyle(color: c.dim)),
                ),
                Expanded(
                  child: Builder(
                    builder: (context) {
                      final parts = step.split('{redirect}');
                      if (parts.length < 2) {
                        return Text(step, style: TextStyle(color: c.text, height: 1.4));
                      }
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(parts.first, style: TextStyle(color: c.text, height: 1.4)),
                          Row(
                            children: [
                              Expanded(child: MonoText(redirect)),
                              CopyButton(text: redirect, buttonKey: const Key('xt-copy-redirect')),
                            ],
                          ),
                          if (parts.last.isNotEmpty)
                            Text(parts.last, style: TextStyle(color: c.text, height: 1.4)),
                        ],
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/// A server added: its state and address; sign in again or remove it.
class _ServerWindow extends StatefulWidget {
  const _ServerWindow({
    required this.server,
    required this.state,
    required this.scope,
    required this.onRemove,
    required this.onConnect,
    required this.close,
  });

  final McpServer server;
  final McpState? state;
  final String scope;
  final Future<void> Function() onRemove;
  final Future<void> Function() onConnect;
  final void Function([void]) close;

  @override
  State<_ServerWindow> createState() => _ServerWindowState();
}

class _ServerWindowState extends State<_ServerWindow> {
  String? _error;

  Future<void> _run(Future<void> Function() f) async {
    setState(() => _error = null);
    try {
      await f();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final s = widget.state;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Facts(
          rows: [
            (l.xtScope, factText(widget.scope)),
            (l.xtXwState, factText(serviceState(l, s))),
            (l.xtXwAddress, MonoText(widget.server.address)),
          ],
        ),
        if (s?.state == 'error' && s?.error != null) AutoNotice(s!.error!, error: true),
        if (s?.state == 'error') AutoHelp(l.xtExtBrokenHelp),
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            TextButton(
              key: const Key('xt-server-remove'),
              style: TextButton.styleFrom(foregroundColor: c.err),
              onPressed: () => _run(widget.onRemove),
              child: Text(l.xtRemove),
            ),
            if (s?.state == 'login')
              FilledButton(
                key: const Key('xt-server-connect'),
                onPressed: () => _run(widget.onConnect),
                child: Text(l.xtExtConnect),
              )
            else
              FilledButton(onPressed: () => widget.close(), child: Text(l.xtWzDoneBtn)),
          ],
        ),
      ],
    );
  }
}

/// Where a hand-made thing works: every project, or one.
List<(String, String)> _scopes(AppLocalizations l, AppController app) => [
  ('', l.xtScopePlatform),
  for (final p in app.projects) (p.id, p.name),
];

/// A skill written by hand: its name, what it is for, where it works, its instructions.
class _NewSkill extends StatefulWidget {
  const _NewSkill({required this.onDone, required this.close});

  final VoidCallback onDone;
  final void Function([void]) close;

  @override
  State<_NewSkill> createState() => _NewSkillState();
}

class _NewSkillState extends State<_NewSkill> {
  String _name = '';
  String _description = '';
  String _body = '';
  String _scope = '';
  bool _busy = false;
  String? _error;

  static final _nameRe = RegExp(r'^[a-z0-9][a-z0-9-]{1,48}$');

  bool get _ok =>
      _nameRe.hasMatch(_name) && _description.trim().length >= 10 && _body.trim().length >= 20;

  Future<void> _create() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.createSkill(
        projectId: _scope.isEmpty ? null : _scope,
        name: _name,
        description: _description,
        body: _body,
      );
      widget.onDone();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final app = AppScope.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutoField(
          label: l.xtName,
          help: l.xtXwSkillNameHelp,
          value: _name,
          mono: true,
          fieldKey: const Key('xt-skill-name'),
          onChanged: (v) => setState(() => _name = v),
        ),
        const SizedBox(height: 10),
        AutoField(
          label: l.xtDescription,
          value: _description,
          fieldKey: const Key('xt-skill-description'),
          onChanged: (v) => setState(() => _description = v),
        ),
        const SizedBox(height: 10),
        PickBox<String>(
          label: l.xtScope,
          boxKey: const Key('xt-skill-scope'),
          options: _scopes(l, app),
          value: _scope,
          onChanged: (v) => setState(() => _scope = v),
        ),
        const SizedBox(height: 10),
        AutoField(
          label: l.xtInstructions,
          value: _body,
          lines: 7,
          fieldKey: const Key('xt-skill-body'),
          onChanged: (v) => setState(() => _body = v),
        ),
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            TextButton(onPressed: () => widget.close(), child: Text(l.xtCancel)),
            FilledButton(
              key: const Key('xt-skill-create'),
              onPressed: _busy || !_ok ? null : _create,
              child: Text(l.xtCreate),
            ),
          ],
        ),
      ],
    );
  }
}

/// A server not in the catalog: its address (or command), and how it signs in.
class _McpForm extends StatefulWidget {
  const _McpForm({required this.onDone, required this.close});

  final VoidCallback onDone;
  final void Function([void]) close;

  @override
  State<_McpForm> createState() => _McpFormState();
}

class _McpFormState extends State<_McpForm> {
  String _name = '';
  String _type = 'http';
  String _command = '';
  String _args = '';
  String _url = '';
  bool _oauth = false;
  bool _loopback = false;
  String _token = '';
  String _scope = '';
  bool _busy = false;
  String? _error;

  static final _nameRe = RegExp(r'^[a-z0-9][a-z0-9-]{0,30}$');

  bool get _ok =>
      _nameRe.hasMatch(_name) &&
      (_type == 'http' ? Uri.tryParse(_url)?.hasScheme == true : _command.trim().isNotEmpty);

  Future<void> _add() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final transport = _type == 'http'
        ? {
            'type': 'http',
            'url': _url.trim(),
            if (_oauth) 'oauth': true,
            if (_oauth && _loopback) 'loopback': true,
          }
        : {
            'type': 'stdio',
            'command': _command.trim(),
            'args': [
              for (final a in _args.split(' '))
                if (a.isNotEmpty) a,
            ],
          };
    try {
      await c.setMcp({
        'name': _name,
        'projectId': _scope.isEmpty ? null : _scope,
        'transport': transport,
        if (_type == 'http' && !_oauth && _token.trim().isNotEmpty)
          'secrets': {
            'headers': {'Authorization': 'Bearer ${_token.trim()}'},
          },
      });
      widget.onDone();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final app = AppScope.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutoField(
          label: l.xtName,
          value: _name,
          mono: true,
          fieldKey: const Key('xt-server-name'),
          onChanged: (v) => setState(() => _name = v),
        ),
        const SizedBox(height: 10),
        PickBox<String>(
          label: l.xtScope,
          boxKey: const Key('xt-server-scope'),
          options: _scopes(l, app),
          value: _scope,
          onChanged: (v) => setState(() => _scope = v),
        ),
        AutoLb(l.xtExtTransport),
        RgChoice<String>(
          options: [('http', l.xtExtTransportHttp), ('stdio', l.xtExtTransportStdio)],
          value: _type,
          keyOf: (v) => 'xt-transport-$v',
          onChanged: (v) => setState(() => _type = v),
        ),
        const SizedBox(height: 10),
        if (_type == 'http') ...[
          AutoField(
            label: l.xtUrl,
            value: _url,
            fieldKey: const Key('xt-server-url'),
            onChanged: (v) => setState(() => _url = v),
          ),
          SwitchLine(
            key: const Key('xt-server-oauth'),
            title: l.xtExtManualOauth,
            on: _oauth,
            onChanged: (v) => setState(() => _oauth = v),
          ),
          if (_oauth)
            SwitchLine(
              key: const Key('xt-server-loopback'),
              title: l.xtExtManualLoopback,
              on: _loopback,
              onChanged: (v) => setState(() => _loopback = v),
            ),
          if (!_oauth)
            SecretField(
              label: l.xtExtManualToken,
              fieldKey: const Key('xt-server-token'),
              onChanged: (v) => setState(() => _token = v),
            ),
        ] else ...[
          AutoField(
            label: l.xtCommand,
            value: _command,
            mono: true,
            fieldKey: const Key('xt-server-command'),
            onChanged: (v) => setState(() => _command = v),
          ),
          const SizedBox(height: 10),
          AutoField(
            label: l.xtArgs,
            value: _args,
            mono: true,
            fieldKey: const Key('xt-server-args'),
            onChanged: (v) => setState(() => _args = v),
          ),
        ],
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            TextButton(onPressed: () => widget.close(), child: Text(l.xtCancel)),
            FilledButton(
              key: const Key('xt-server-add'),
              onPressed: _busy || !_ok ? null : _add,
              child: Text(l.xtAddServer),
            ),
          ],
        ),
      ],
    );
  }
}

/// The step after a loopback sign-in (3.20.10): the browser landed on a localhost page that does
/// not load; the person pastes its address and the server checks it against its own sign-in.
class _PasteBack extends StatefulWidget {
  const _PasteBack({required this.name, required this.onDone, required this.close});

  final String name;
  final Future<void> Function() onDone;
  final void Function([void]) close;

  @override
  State<_PasteBack> createState() => _PasteBackState();
}

class _PasteBackState extends State<_PasteBack> {
  String _text = '';
  String? _error;
  bool _busy = false;

  Future<void> _finish() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.mcpFinish(widget.name, _text.trim());
      await widget.onDone();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutoHelp(l.xtPasteLead),
        AutoField(
          label: l.xtPasteField,
          value: _text,
          mono: true,
          fieldKey: const Key('xt-paste-url'),
          onChanged: (v) => setState(() => _text = v),
        ),
        if (_error != null) AutoNotice(_error!, error: true, key: const Key('xt-paste-error')),
        WindowActs(
          children: [
            TextButton(onPressed: () => widget.close(), child: Text(l.xtCancel)),
            FilledButton(
              key: const Key('xt-paste-go'),
              onPressed: _busy || _text.trim().isEmpty ? null : _finish,
              child: Text(l.xtPasteBtn),
            ),
          ],
        ),
      ],
    );
  }
}

/// A shared skill (.zip) into the platform or a project; asks before replacing one.
class _ImportSkill extends StatefulWidget {
  const _ImportSkill({required this.pick, required this.onDone, required this.close});

  final PickZip pick;
  final Future<void> Function() onDone;
  final void Function([void]) close;

  @override
  State<_ImportSkill> createState() => _ImportSkillState();
}

class _ImportSkillState extends State<_ImportSkill> {
  String _scope = 'platform';
  String? _done;
  String? _error;
  bool _busy = false;

  Future<void> _go() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    final file = await widget.pick();
    if (file == null || !mounted) return;
    setState(() {
      _busy = true;
      _done = null;
      _error = null;
    });
    try {
      String name;
      try {
        name = await c.importSkill(file.$2, _scope);
      } on ApiException catch (e) {
        if (e.status != 409 || !mounted) rethrow;
        final yes = await askConfirm(
          context,
          title: l.xtSkillImport,
          body: l.xtSkillReplaceConfirm,
          yes: l.xtSkillImport,
        );
        if (!yes) return;
        name = await c.importSkill(file.$2, _scope, replace: true);
      }
      if (mounted) setState(() => _done = name);
      await widget.onDone();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final app = AppScope.of(context);
    final c = RgColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Text(l.xtSkillImportHelp, style: TextStyle(color: c.dim, height: 1.45)),
        ),
        PickBox<String>(
          label: l.xtSkillImportWhere,
          boxKey: const Key('xt-import-where'),
          options: [
            ('platform', l.xtScopePlatform),
            for (final p in app.projects) ('project:${p.id}', p.name),
          ],
          value: _scope,
          onChanged: (v) => setState(() => _scope = v),
        ),
        if (_done != null) AutoNotice(l.xtSkillImported(_done!), key: const Key('xt-imported')),
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            TextButton(
              onPressed: () => widget.close(),
              child: Text(_done != null ? l.xtWzDoneBtn : l.xtCancel),
            ),
            FilledButton.icon(
              key: const Key('xt-import-pick'),
              onPressed: _busy ? null : _go,
              icon: const RgIcon(RgIcons.upload, size: 17, color: Colors.white),
              label: Text(l.xtSkillImportFile),
            ),
          ],
        ),
      ],
    );
  }
}

/// The Design pack's window (3.15.0): what is inside, install with one click, remove after asking.
class _PackView extends StatefulWidget {
  const _PackView({required this.pack, required this.close, required this.onChanged});
  final SkillPack pack;
  final VoidCallback close;

  /// Reads the packs again; gives back this one as it is now.
  final Future<SkillPack?> Function() onChanged;

  @override
  State<_PackView> createState() => _PackViewState();
}

class _PackViewState extends State<_PackView> {
  late SkillPack _pack = widget.pack;
  bool _busy = false;
  String? _said;
  String? _error;

  Future<void> _run(Future<String> Function(RedGiantClient c, AppLocalizations l) job) async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final said = await job(c, l);
      final fresh = await widget.onChanged();
      if (mounted) {
        setState(() {
          _said = said;
          if (fresh != null) _pack = fresh;
        });
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _install() => _run((c, l) async {
    final n = await c.installSkillPack(_pack.id);
    return l.xtPackInstalledNow('$n');
  });

  Future<void> _remove() async {
    final l = AppLocalizations.of(context);
    final yes = await askConfirm(
      context,
      title: l.xtPackRemove,
      body: l.xtPackRemoveConfirm(l.xtPackDesignTitle),
      yes: l.xtPackRemove,
    );
    if (!yes) return;
    await _run((c, l) async {
      await c.removeSkillPack(_pack.id);
      return l.xtPackRemovedNow;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l.xtPackDesignText, style: TextStyle(height: 1.45, color: c.dim)),
        RulesSub(title: l.xtPackWhat, lead: l.xtPackFromNew),
        for (final n in _pack.skills)
          Container(
            key: Key('xt-pack-skill-$n'),
            margin: const EdgeInsets.only(bottom: 8),
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              border: Border.all(color: c.line),
              borderRadius: BorderRadius.circular(8),
            ),
            child: IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(width: 3, color: _pack.installed.contains(n) ? c.ok : c.line),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            n,
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            _pack.describe(n),
                            style: TextStyle(color: c.dim, fontSize: 13, height: 1.4),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        if (_said != null) AutoNotice(_said!, key: const Key('xt-pack-said')),
        if (_error != null) AutoNotice(_error!, error: true),
        WindowActs(
          children: [
            TextButton(onPressed: widget.close, child: Text(l.xtWzDoneBtn)),
            if (_pack.installed.isNotEmpty)
              OutlinedButton(
                key: const Key('xt-pack-remove'),
                onPressed: _busy ? null : _remove,
                child: Text(l.xtPackRemove),
              ),
            if (!_pack.all)
              FilledButton.icon(
                key: const Key('xt-pack-install'),
                onPressed: _busy ? null : _install,
                icon: const RgIcon(RgIcons.download, size: 17, color: Colors.white),
                label: Text(l.xtPackInstall),
              ),
          ],
        ),
      ],
    );
  }
}
