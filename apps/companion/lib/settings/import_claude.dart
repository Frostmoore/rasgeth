// p3.14.2 (I.6): Claude Code from where the person wants, conversation by conversation, native: the
// page's ImportClaude.tsx. The place (this computer, a folder path, an uploaded archive with its bar, another machine paired as a node),
// what was recognised, the projects with their conversations to switch on one by one («All», «None»,
// a filter by words, an order by date, a conversation read as a small chat), then the usual import.
// The words are the page's (`imp…`, wizard_words.g.dart).
import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../api/client.dart';
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../screens/new_agent_screen.dart' show RgSwitch;
import '../setup/wizard/wizard_screen.dart' show wzWord;
import '../theme/colors.dart';
import '../ui/icons.dart';
import '../ui/settings_kit.dart';
import 'api/system_api.dart' show NodeView, NodesState, SystemApi;
import 'automations/automation_kit.dart' show AutoChips;

/// An archive to send: its name, its size and its bytes as they are read.
typedef ArchiveFile = ({String name, int length, Stream<List<int>> bytes});

/// The system's chooser for an archive (a test gives its own).
typedef ArchivePick = Future<ArchiveFile?> Function();

Future<ArchiveFile?> systemArchivePick() async {
  final r = await FilePicker.pickFiles(
    type: FileType.custom,
    allowedExtensions: const ['zip', 'gz', 'tgz'],
  );
  if (r.isEmpty) return null;
  final f = r.first.xFile;
  return (name: r.first.name, length: await f.length(), bytes: f.openRead());
}

extension ClaudeApi on RedGiantClient {
  Future<Map<String, dynamic>> claudeOpen(Map<String, Object?> source) async =>
      objectOf(await callJson('POST', '/api/import/claude/open', {'source': source}));
  Future<List<Map<String, dynamic>>> claudeConversations(
    String id,
    String project,
  ) async => arrayOf(
    await getJson(
      '/api/import/claude/${Uri.encodeComponent(id)}/projects/${Uri.encodeComponent(project)}/conversations',
    ),
  );
  Future<Map<String, dynamic>> claudePreview(
    String id,
    String project,
    String conv,
  ) async => objectOf(
    await getJson(
      '/api/import/claude/${Uri.encodeComponent(id)}/projects/${Uri.encodeComponent(project)}/conversations/${Uri.encodeComponent(conv)}/preview',
      {'limit': '12'},
    ),
  );
  Future<Map<String, dynamic>> claudeScan(String id) async => objectOf(
    await callJson('POST', '/api/import/claude/${Uri.encodeComponent(id)}/scan', const {}),
  );
  Future<void> claudeClose(String id) =>
      callJson('DELETE', '/api/import/claude/${Uri.encodeComponent(id)}');
  Future<void> importDiscard(String previewId) =>
      callJson('DELETE', '/api/import/preview/${Uri.encodeComponent(previewId)}');
  Future<String> claudeArchive(ArchiveFile f, void Function(int sent) onProgress) async {
    final r = objectOf(
      await putStream('/api/import/claude/archive', f.bytes, f.length, onProgress: onProgress),
    );
    return '${r['uploadId']}';
  }
}

/// A paired machine the explorer can read Claude Code's files from, or why it cannot (the page's `claudeNodes`).
class ClaudeNode {
  const ClaudeNode(this.fingerprint, this.name, this.reason);
  final String fingerprint, name;

  /// `offline` or `no-admin` when it cannot be chosen.
  final String? reason;
  bool get ok => reason == null;
}

/// Every node of the tree and the parent: chosen only when online and this machine has `admin` there.
List<ClaudeNode> claudeNodes(NodesState st) {
  final seen = <String>{};
  final out = <ClaudeNode>[];
  void add(NodeView n) {
    if (n.relation != 'self' && seen.add(n.fingerprint)) {
      final admin = n.grants.any(
        (g) =>
            g['controller'] == st.selfFingerprint &&
            ((g['rights'] as List?) ?? const []).contains('admin'),
      );
      out.add(
        ClaudeNode(
          n.fingerprint,
          n.name,
          n.status != 'online' ? 'offline' : (admin ? null : 'no-admin'),
        ),
      );
    }
    n.children.forEach(add);
  }

  if (st.parent != null) add(st.parent!);
  for (final c in st.tree.children) {
    add(c);
  }
  return out;
}

/// What the explorer hands to the import: the ticked conversations and the projects brought empty.
class ClaudePicked {
  ClaudePicked();
  final ids = <String, Set<String>>{};
  final empty = <String, bool>{};
  int get total => ids.values.fold(0, (n, s) => n + s.length);
}

/// The window's place, then the explorer; [onPreview] gets the usual import preview and the choice.
class ClaudeExplorer extends StatefulWidget {
  const ClaudeExplorer({super.key, required this.onPreview, required this.onBack, this.pick});

  final void Function(Map<String, dynamic> preview, ClaudePicked picked) onPreview;
  final VoidCallback onBack;
  final ArchivePick? pick;

  @override
  State<ClaudeExplorer> createState() => _ClaudeExplorerState();
}

class _ClaudeExplorerState extends State<ClaudeExplorer> {
  late final AppController app = AppScope.read(context);
  RedGiantClient get _c => app.client!;
  String w(String k, [Map<String, String> v = const {}]) => wzWord(context, k, v);

  String _place = 'home';
  List<ClaudeNode>? _machines;
  String _node = '';
  final _path = TextEditingController();
  final _words = TextEditingController();
  bool _busy = false;
  String? _error;
  Map<String, dynamic>? _opened;
  final _picked = ClaudePicked();
  bool _newest = true;
  final _open = <String>{};
  final _lists = <String, List<Map<String, dynamic>>>{};
  final _looking = <String, String>{};
  final _previews = <String, Map<String, dynamic>?>{};
  ({String name, int sent, int total, double rate})? _up;
  final _began = Stopwatch();
  String? _keep;

  static const _hints = ['/home/nome/.claude', '/mnt/disco/home/nome', r'C:\Users\nome\.claude'];

  Future<void> _loadMachines() async {
    try {
      final m = claudeNodes(await _c.nodes());
      if (mounted) setState(() => _machines = m);
    } on ApiException {
      if (mounted) setState(() => _machines = const []);
    }
  }

  bool get _canOpen =>
      !_busy &&
      switch (_place) {
        'folder' => _path.text.trim().isNotEmpty,
        'node' => (_machines ?? const []).any((m) => m.fingerprint == _node && m.ok),
        _ => true,
      };

  @override
  void dispose() {
    _path.dispose();
    _words.dispose();
    final k = _keep;
    if (k != null) unawaited(_c.claudeClose(k).catchError((Object _) {}));
    super.dispose();
  }

  Future<void> _try(Future<void> Function() f) async {
    setState(() => _error = null);
    try {
      await f();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _openSource(Map<String, Object?> source) => _try(() async {
    setState(() => _busy = true);
    try {
      final o = await _c.claudeOpen(source);
      if (!mounted) return;
      _keep = '${o['id']}';
      setState(() => _opened = o);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  });

  Future<void> _sendArchive() => _try(() async {
    final f = await (widget.pick ?? systemArchivePick)();
    if (f == null || !mounted) return;
    _began
      ..reset()
      ..start();
    setState(() => _up = (name: f.name, sent: 0, total: f.length, rate: 0));
    String id;
    try {
      id = await _c.claudeArchive(f, (sent) {
        final s = _began.elapsedMilliseconds / 1000;
        if (mounted) {
          setState(
            () =>
                _up = (name: f.name, sent: sent, total: f.length, rate: sent / (s < 0.5 ? 0.5 : s)),
          );
        }
      });
    } finally {
      if (mounted) setState(() => _up = null);
    }
    await _openSource({'kind': 'archive', 'uploadId': id});
  });

  Future<List<Map<String, dynamic>>> _load(String project) async {
    final have = _lists[project];
    if (have != null) return have;
    final l = await _c.claudeConversations('${_opened!['id']}', project);
    if (mounted) setState(() => _lists[project] = l);
    return l;
  }

  Future<void> _toggleProject(String project) => _try(() async {
    if (_open.contains(project)) {
      setState(() => _open.remove(project));
      return;
    }
    setState(() => _open.add(project));
    await _load(project);
  });

  Future<void> _read(String project, String conv) => _try(() async {
    if (_looking[project] == conv) {
      setState(() => _looking.remove(project));
      return;
    }
    setState(() => _looking[project] = conv);
    if (_previews.containsKey(conv)) return;
    final p = await _c.claudePreview('${_opened!['id']}', project, conv);
    if (mounted) setState(() => _previews[conv] = p);
  });

  void _pick(Map<String, dynamic> project, Set<String> ids) {
    final id = '${project['id']}';
    _picked.ids[id] = ids;
    if (ids.isNotEmpty && project['onThisComputer'] == false) _picked.empty[id] = true;
    setState(() {});
  }

  Future<void> _go() => _try(() async {
    setState(() => _busy = true);
    try {
      final p = await _c.claudeScan('${_opened!['id']}');
      if (!mounted) return;
      _keep = null;
      widget.onPreview(p, _picked);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  });

  String _size(num b) =>
      b < 1e6 ? '${(b / 1e3).round().clamp(1, 1 << 30)} KB' : '${(b / 1e6).toStringAsFixed(1)} MB';

  String _day(Object? iso) {
    final t = DateTime.tryParse('${iso ?? ''}')?.toLocal();
    if (t == null) return '';
    String two(int n) => n.toString().padLeft(2, '0');
    return '${two(t.day)}/${two(t.month)}/${t.year}';
  }

  String _eta(double s) {
    if (s < 60) return '${s.ceil()} s';
    return '${(s / 60).ceil()} min';
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Column(
      key: const Key('imp-claude'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: Text(
            w('impClTitle'),
            style: TextStyle(color: c.text, fontSize: 17, fontWeight: FontWeight.w700),
          ),
        ),
        if (_error != null) NoticeBanner(key: const Key('impcl-error'), text: _error!, error: true),
        if (_opened != null) ..._explorer(c) else ..._source(c),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
          child: Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (_opened != null)
                FilledButton(
                  key: const Key('impcl-next'),
                  onPressed: _busy ? null : () => unawaited(_go()),
                  child: Text(
                    _picked.total > 0
                        ? w('impClNext', {'n': '${_picked.total}'})
                        : w('impClNextNone'),
                  ),
                )
              else if (_place != 'archive')
                FilledButton(
                  key: const Key('impcl-open'),
                  onPressed: !_canOpen
                      ? null
                      : () => unawaited(
                          _openSource(
                            _place == 'home'
                                ? {'kind': 'home'}
                                : _place == 'node'
                                ? {'kind': 'node', 'node': _node}
                                : {'kind': 'folder', 'path': _path.text.trim()},
                          ),
                        ),
                  child: Text(_busy ? w('impLooking') : w('impClOpen')),
                ),
              TextButton(
                key: const Key('impcl-back'),
                onPressed: () {
                  final k = _keep;
                  _keep = null;
                  if (k != null) unawaited(_c.claudeClose(k).catchError((Object _) {}));
                  widget.onBack();
                },
                child: Text(l.cancel),
              ),
            ],
          ),
        ),
      ],
    );
  }

  List<Widget> _source(RgColors c) => [
    Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      child: Text(w('impClSub'), style: TextStyle(color: c.dim)),
    ),
    Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: AutoChips<String>(
        key: const Key('impcl-place'),
        options: [
          ('home', w('impClSrcHome')),
          ('folder', w('impClSrcFolder')),
          ('archive', w('impClSrcArchive')),
          ('node', w('impClSrcNode')),
        ],
        value: [_place],
        keyOf: (p) => 'impcl-place-$p',
        onChanged: (v) {
          if (v.isEmpty) return;
          setState(() => _place = v.first);
          if (v.first == 'node' && _machines == null) unawaited(_loadMachines());
        },
      ),
    ),
    SettingsCard(
      children: [
        if (_place == 'home')
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(w('impClHomeHelp'), style: TextStyle(color: c.dim)),
          ),
        if (_place == 'folder')
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 8,
              children: [
                TextField(
                  key: const Key('impcl-path'),
                  controller: _path,
                  decoration: InputDecoration(
                    labelText: w('impClFolderLabel'),
                    helperText: w('impClFolderHelp'),
                    helperMaxLines: 5,
                    hintText: '/home/nome/.claude',
                  ),
                  onChanged: (_) => setState(() {}),
                ),
                Text(w('impClHints'), style: TextStyle(color: c.dim, fontSize: 12.5)),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final h in _hints)
                      ActionChip(
                        label: Text(h, style: const TextStyle(fontSize: 12.5)),
                        onPressed: () => setState(() => _path.text = h),
                      ),
                  ],
                ),
              ],
            ),
          ),
        if (_place == 'node')
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 8,
              children: [
                Text(w('impClNodeHelp'), style: TextStyle(color: c.dim)),
                if (_machines == null) Text(w('impClNodeLoading'), style: TextStyle(color: c.dim)),
                if (_machines?.isEmpty ?? false)
                  Text(w('impClNodeNone'), style: TextStyle(color: c.dim)),
                for (final m in _machines ?? const <ClaudeNode>[])
                  ListTile(
                    key: Key('impcl-node-${m.fingerprint}'),
                    enabled: m.ok,
                    selected: _node == m.fingerprint,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                      side: BorderSide(color: _node == m.fingerprint ? c.accent : c.line),
                    ),
                    title: Text(m.name),
                    subtitle: m.reason == null
                        ? null
                        : Text(w(m.reason == 'offline' ? 'impClNodeOffline' : 'impClNodeNoAdmin')),
                    onTap: () => setState(() => _node = m.fingerprint),
                  ),
              ],
            ),
          ),
        if (_place == 'archive')
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 10,
              children: [
                Text(w('impClArchiveHelp'), style: TextStyle(color: c.dim)),
                if (_up != null)
                  Column(
                    key: const Key('impcl-sending'),
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 6,
                    children: [
                      Text(
                        w('impClSending', {'name': _up!.name}),
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      LinearProgressIndicator(
                        key: const Key('impcl-bar'),
                        minHeight: 6,
                        value: _up!.total > 0 ? (_up!.sent / _up!.total).clamp(0, 1) : null,
                      ),
                      Text(
                        key: const Key('impcl-bar-text'),
                        [
                          '${_up!.total > 0 ? (100 * _up!.sent / _up!.total).floor() : 0}%',
                          '${_size(_up!.sent)} / ${_size(_up!.total)}',
                          if (_up!.rate > 0) '${_size(_up!.rate)}/s',
                          if (_up!.rate > 0 && _up!.sent < _up!.total)
                            _eta((_up!.total - _up!.sent) / _up!.rate),
                        ].join(' · '),
                        style: TextStyle(color: c.dim, fontSize: 12.5),
                      ),
                    ],
                  )
                else
                  OutlinedButton.icon(
                    key: const Key('impcl-archive'),
                    onPressed: _busy ? null : () => unawaited(_sendArchive()),
                    icon: RgIcon(RgIcons.upload, color: c.accent),
                    label: Text(w('impClDrop')),
                  ),
                if (_up == null)
                  Text(w('impClDropTypes'), style: TextStyle(color: c.dim, fontSize: 12.5)),
              ],
            ),
          ),
      ],
    ),
  ];

  List<Widget> _explorer(RgColors c) {
    final o = _opened!;
    final projects = (o['projects'] as List? ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
    final refused = (o['refused'] as List? ?? const []).map((x) => '$x').toList();
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
        child: Text(
          key: const Key('impcl-found'),
          w('impClFound', {'what': w('impClShape_${o['shape']}'), 'label': '${o['label']}'}),
        ),
      ),
      if (refused.isNotEmpty)
        SettingsCard(
          key: const Key('impcl-refused'),
          children: [
            NoteLine(
              icon: RgIcons.alert,
              strong: true,
              text: w('impClRefused', {'n': '${refused.length}'}),
            ),
            for (final r in refused) NoteLine(icon: RgIcons.minus, text: r),
            NoteLine(icon: RgIcons.info, text: w('impClRefusedHelp')),
          ],
        ),
      if (projects.isEmpty)
        NoteLine(icon: RgIcons.info, text: w('impClNoProjects'))
      else ...[
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Text(w('impClExploreLead'), style: TextStyle(color: c.dim, fontSize: 12.5)),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: 8,
            children: [
              TextField(
                key: const Key('impcl-search'),
                controller: _words,
                decoration: InputDecoration(
                  hintText: w('impClSearch'),
                  prefixIcon: Padding(
                    padding: const EdgeInsets.all(12),
                    child: RgIcon(RgIcons.search, color: c.dim),
                  ),
                ),
                onChanged: (_) {
                  setState(() {});
                  if (_words.text.trim().isNotEmpty) {
                    for (final p in projects) {
                      if ((p['conversations'] as num? ?? 0) > 0 && !_open.contains('${p['id']}')) {
                        unawaited(_toggleProject('${p['id']}'));
                      }
                    }
                  }
                },
              ),
              Row(
                spacing: 8,
                children: [
                  Expanded(
                    child: AutoChips<bool>(
                      key: const Key('impcl-sort'),
                      options: [(true, w('impClSortNew')), (false, w('impClSortOld'))],
                      value: [_newest],
                      keyOf: (v) => 'impcl-sort-${v ? 'new' : 'old'}',
                      onChanged: (v) {
                        if (v.isNotEmpty) setState(() => _newest = v.first);
                      },
                    ),
                  ),
                  TextButton(
                    key: const Key('impcl-none-all'),
                    onPressed: () => setState(() {
                      _picked.ids.clear();
                      _picked.empty.clear();
                    }),
                    child: Text(w('impClNone')),
                  ),
                ],
              ),
            ],
          ),
        ),
        for (final p in projects) _project(c, p),
      ],
    ];
  }

  Widget _project(RgColors c, Map<String, dynamic> p) {
    final id = '${p['id']}';
    final ids = _picked.ids[id] ?? <String>{};
    final empty = _picked.empty[id] ?? false;
    final open = _open.contains(id);
    final away = p['onThisComputer'] == false;
    final n = (p['conversations'] as num? ?? 0).toInt();
    final dim = TextStyle(color: c.dim, fontSize: 12);
    return SettingsCard(
      key: Key('impcl-project-$id'),
      children: [
        InkWell(
          key: Key('impcl-open-$id'),
          onTap: n == 0 ? null : () => unawaited(_toggleProject(id)),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            child: Row(
              spacing: 10,
              children: [
                RgIcon(open ? RgIcons.chevronDown : RgIcons.chevronRight, color: c.dim),
                RgIcon(RgIcons.folder, color: c.accent),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${p['name']}',
                        style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                      ),
                      Text('${p['path'] ?? id}', style: dim),
                      Text(
                        [
                          w('impClProjFacts', {
                            'n': '$n',
                            'size': _size(p['conversationBytes'] as num? ?? 0),
                          }),
                          if ((p['memory'] as num? ?? 0) > 0)
                            w('impClProjMemory', {'n': '${p['memory']}'}),
                          if (ids.isNotEmpty) w('impClPicked', {'n': '${ids.length}'}),
                        ].join(' · '),
                        style: dim,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        if (away)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 8,
              children: [
                Text(w('impClAway'), style: TextStyle(color: c.warnText, fontSize: 12.5)),
                AutoChips<bool>(
                  key: Key('impcl-away-$id'),
                  options: [(true, w('impClBringEmpty')), (false, w('impClSkip'))],
                  value: [empty],
                  keyOf: (v) => 'impcl-away-$id-${v ? 'empty' : 'skip'}',
                  onChanged: (v) {
                    if (v.isEmpty) return;
                    setState(() {
                      _picked.empty[id] = v.first;
                      if (!v.first) _picked.ids[id] = <String>{};
                    });
                  },
                ),
              ],
            ),
          ),
        if (open) ..._conversations(c, p, ids),
      ],
    );
  }

  List<Widget> _conversations(RgColors c, Map<String, dynamic> p, Set<String> ids) {
    final id = '${p['id']}';
    final list = _lists[id];
    if (list == null) {
      return [
        Padding(
          padding: const EdgeInsets.all(16),
          child: Text(w('impLooking'), style: TextStyle(color: c.dim)),
        ),
      ];
    }
    final q = _words.text.trim().toLowerCase();
    final rows =
        [
          for (final x in list)
            if (q.isEmpty || '${x['title']}'.toLowerCase().contains(q)) x,
        ]..sort((a, b) {
          final d = '${b['lastAt'] ?? ''}'.compareTo('${a['lastAt'] ?? ''}');
          return _newest ? d : -d;
        });
    final selectable = [
      for (final x in rows)
        if (x['tooBig'] != true && x['imported'] != true) '${x['id']}',
    ];
    return [
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            TextButton(
              key: Key('impcl-all-$id'),
              onPressed: () => _pick(p, {...ids, ...selectable}),
              child: Text(w('impClAll')),
            ),
            TextButton(
              key: Key('impcl-none-$id'),
              onPressed: () => _pick(p, <String>{}),
              child: Text(w('impClNone')),
            ),
          ],
        ),
      ),
      if (rows.isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text(w('impClNoMatch'))),
      for (final x in rows) _conversation(c, id, p, x, ids),
    ];
  }

  Widget _conversation(
    RgColors c,
    String project,
    Map<String, dynamic> p,
    Map<String, dynamic> x,
    Set<String> ids,
  ) {
    final cid = '${x['id']}';
    final big = x['tooBig'] == true;
    final on = ids.contains(cid);
    final msgs = (x['userMessages'] as num? ?? 0) + (x['assistantMessages'] as num? ?? 0);
    final from = _day(x['firstAt']);
    final to = _day(x['lastAt']);
    final dim = TextStyle(color: c.dim, fontSize: 12);
    final reading = _looking[project] == cid;
    final pv = _previews[cid];
    return Opacity(
      opacity: big ? 0.6 : 1,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              spacing: 8,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 2,
                    children: [
                      Text(
                        '${x['title']}',
                        style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
                      ),
                      Text(
                        [
                          if (from.isNotEmpty && to.isNotEmpty && from != to)
                            w('impClDates', {'from': from, 'to': to})
                          else
                            from + to,
                          w(x['approximate'] == true ? 'impClMsgsApprox' : 'impClMsgs', {
                            'n': '${msgs.toInt()}',
                          }),
                          _size(x['size'] as num? ?? 0),
                          if (x['imported'] == true) w('impClImported'),
                          if (big) w('impClTooBig'),
                        ].join(' · '),
                        style: dim,
                      ),
                    ],
                  ),
                ),
                TextButton(
                  key: Key('impcl-read-$cid'),
                  onPressed: () => unawaited(_read(project, cid)),
                  child: Text(reading ? w('impClHide') : w('impClRead')),
                ),
                InkWell(
                  key: Key('impcl-conv-$cid'),
                  onTap: big ? null : () => _pick(p, on ? ({...ids}..remove(cid)) : {...ids, cid}),
                  child: Padding(
                    padding: const EdgeInsets.all(6),
                    child: RgSwitch(on: on),
                  ),
                ),
              ],
            ),
            if (reading)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: pv == null ? Text(w('impLooking'), style: dim) : _chat(c, pv),
              ),
          ],
        ),
      ),
    );
  }

  Widget _chat(RgColors c, Map<String, dynamic> pv) {
    final msgs = (pv['messages'] as List? ?? const []).whereType<Map<dynamic, dynamic>>().toList();
    return Column(
      key: const Key('impcl-chat'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 6,
      children: [
        if (msgs.isEmpty) Text(w('impClPreviewEmpty'), style: TextStyle(color: c.dim)),
        for (final m in msgs)
          Align(
            alignment: m['role'] == 'user' ? Alignment.centerRight : Alignment.centerLeft,
            child: ConstrainedBox(
              constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(
                  color: m['role'] == 'user' ? c.accentSoft : c.panel2,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: m['role'] == 'user' ? c.accent : c.line),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      m['role'] == 'user' ? w('impClYou') : w('impClClaude'),
                      style: TextStyle(color: c.dim, fontSize: 11, fontWeight: FontWeight.w600),
                    ),
                    Text('${m['text']}', style: const TextStyle(fontSize: 13.5)),
                  ],
                ),
              ),
            ),
          ),
        if (pv['truncated'] == true)
          Text(w('impClPreviewMore'), style: TextStyle(color: c.dim, fontSize: 12)),
      ],
    );
  }
}
