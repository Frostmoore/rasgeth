// 2026-12-22: the keychain as a tree, as the page's KeychainTree.tsx: service > group > sub-group >
// credentials, each level collapsible with its count, and the actions of a whole service or group
// (move or rename, who may use it, delete after our confirmation). The pure part (the tree, the
// suggestions, the derived names) is tested apart from the widgets.
import 'dart:async';

import 'package:flutter/material.dart';

import '../../api/client.dart';
import '../../app_state.dart';
import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import '../../ui/icons.dart';
import '../api/automations_api.dart';
import '../api/extensions_api.dart';
import '../api/keychain_api.dart';
import '../automations/automation_kit.dart';
import '../extensions/ext_kit.dart';
import 'keychain_screen.dart' show askVaultConfirm;

/// A group in the tree: its whole path under the service, the credentials directly in it and the
/// groups below it.
class GroupNode {
  GroupNode(this.path, this.name);
  final String path;
  final String name;
  final entries = <VaultEntry>[];
  final children = <GroupNode>[];
  int count = 0;
}

/// A service and everything under it.
class ServiceNode {
  ServiceNode(this.service);
  final String service;
  final entries = <VaultEntry>[];
  final children = <GroupNode>[];
  int count = 0;
}

int _byText(String a, String b) => a.toLowerCase().compareTo(b.toLowerCase());
String _titleOf(VaultEntry e) => e.label.isNotEmpty ? e.label : e.name;

/// Services (sorted), their groups and sub-groups, with counts.
List<ServiceNode> buildVaultTree(Iterable<VaultEntry> entries) {
  final services = <String, ServiceNode>{};
  for (final e in entries) {
    final s = services.putIfAbsent(e.service, () => ServiceNode(e.service));
    s.count++;
    final parts = [
      for (final p in e.group.split('/'))
        if (p.isNotEmpty) p,
    ];
    if (parts.isEmpty) {
      s.entries.add(e);
      continue;
    }
    var level = s.children;
    var path = '';
    GroupNode? node;
    for (final part in parts) {
      path = path.isEmpty ? part : '$path/$part';
      final here = path;
      node = level.where((g) => g.path == here).firstOrNull;
      if (node == null) {
        node = GroupNode(here, part);
        level.add(node);
      }
      node.count++;
      level = node.children;
    }
    node!.entries.add(e);
  }
  void sortGroups(List<GroupNode> nodes) {
    nodes.sort((a, b) => _byText(a.name, b.name));
    for (final n in nodes) {
      n.entries.sort((a, b) => _byText(_titleOf(a), _titleOf(b)));
      sortGroups(n.children);
    }
  }

  final out = services.values.toList()..sort((a, b) => _byText(a.service, b.service));
  for (final s in out) {
    s.entries.sort((a, b) => _byText(_titleOf(a), _titleOf(b)));
    sortGroups(s.children);
  }
  return out;
}

/// Every group path under a service, parents included (the suggestions).
List<String> vaultGroupPaths(Iterable<VaultEntry> entries, String service) {
  final paths = <String>{};
  for (final e in entries) {
    if (e.service.trim().toLowerCase() != service.trim().toLowerCase()) continue;
    final parts = [
      for (final p in e.group.split('/'))
        if (p.isNotEmpty) p,
    ];
    for (var i = 1; i <= parts.length; i++) {
      paths.add(parts.take(i).join('/'));
    }
  }
  return paths.toList()..sort(_byText);
}

String _slug(String s) => s
    .toLowerCase()
    .replaceAll(RegExp('[àáâãäå]'), 'a')
    .replaceAll(RegExp('[èéêë]'), 'e')
    .replaceAll(RegExp('[ìíîï]'), 'i')
    .replaceAll(RegExp('[òóôõö]'), 'o')
    .replaceAll(RegExp('[ùúûü]'), 'u')
    .replaceAll(RegExp('[^a-z0-9]+'), '-')
    .replaceAll(RegExp(r'^-+|-+$'), '');

/// A name from service, group and label (`cliente-rossi-pc-ufficio-pc03`), `-2`, `-3`… when taken
/// (the protocol's `vaultNameFor`).
String vaultNameFor(String service, String group, String label, bool Function(String) taken) {
  final parts = [
    for (final p in [service, ...group.split('/'), label])
      if (_slug(p).isNotEmpty) _slug(p),
  ];
  var base = parts.join('-');
  if (base.length > 40) base = base.substring(0, 40).replaceAll(RegExp(r'-+$'), '');
  if (base.length < 2) base = base.isEmpty ? 'key' : 'key-$base';
  if (!taken(base)) return base;
  for (var n = 2; ; n++) {
    final name = '$base-$n';
    if (!taken(name)) return name;
  }
}

String _scopeName(String service, String group) =>
    group.isEmpty ? service : '$service / ${group.split('/').join(' / ')}';

/// The tree of the list. [row] draws one credential; [onChanged] reloads after a group action.
class KeychainTree extends StatefulWidget {
  const KeychainTree({
    super.key,
    required this.entries,
    required this.all,
    required this.search,
    required this.row,
    required this.onChanged,
  });

  final List<VaultEntry> entries;
  final List<VaultEntry> all;
  final bool search;
  final Widget Function(VaultEntry) row;
  final VoidCallback onChanged;

  @override
  State<KeychainTree> createState() => _KeychainTreeState();
}

class _KeychainTreeState extends State<KeychainTree> {
  final _flipped = <String>{};
  String? _error;

  // A long list starts closed at its services; a short one opens.
  bool get _startClosed => widget.entries.length > 30;
  bool _isOpen(String key) =>
      widget.search || (_startClosed ? _flipped.contains(key) : !_flipped.contains(key));
  void _flip(String key) => setState(() {
    if (!_flipped.remove(key)) _flipped.add(key);
  });

  Future<void> _move(String service, String group, int count) async {
    final l = AppLocalizations.of(context);
    final changed = await openAutoWindow<bool>(
      context,
      title: l.vkKcMoveGroupTitle(_scopeName(service, group)),
      sub: l.vkKcMoveGroupText('$count'),
      key: const Key('kc-move-window'),
      child: (ctx, close) =>
          _MoveForm(service: service, group: group, all: widget.all, close: close),
    );
    if (changed == true) widget.onChanged();
  }

  Future<void> _allow(String service, String group, int count) async {
    final l = AppLocalizations.of(context);
    final sample = widget.all
        .where(
          (e) =>
              e.service == service &&
              (group.isEmpty || e.group == group || e.group.startsWith('$group/')),
        )
        .firstOrNull;
    final changed = await openAutoWindow<bool>(
      context,
      title: l.vkKcAllowGroupTitle(_scopeName(service, group)),
      sub: l.vkKcAllowGroupText('$count'),
      key: const Key('kc-allow-window'),
      child: (ctx, close) =>
          _AllowForm(service: service, group: group, count: count, sample: sample, close: close),
    );
    if (changed == true) widget.onChanged();
  }

  Future<void> _delete(String service, String group, int count) async {
    final l = AppLocalizations.of(context);
    final yes = await askVaultConfirm(
      context,
      title: l.vkKcDelGroupTitle(_scopeName(service, group)),
      body: l.vkKcDelGroupText('$count'),
      yes: l.vkKcDelGroupYes,
      danger: true,
    );
    if (!yes || !mounted) return;
    try {
      await AppScope.read(context).client?.removeVaultGroup(service, group);
      widget.onChanged();
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.message);
    }
  }

  Widget _head(String key, String service, String group, String name, int count, bool top) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final open = _isOpen(key);
    final what = _scopeName(service, group);
    return Row(
      children: [
        Expanded(
          child: InkWell(
            key: Key('kc-node-$key'),
            onTap: () => _flip(key),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(
                children: [
                  RgIcon(open ? RgIcons.chevronDown : RgIcons.chevronRight, size: 16, color: c.dim),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      name,
                      style: TextStyle(
                        color: c.text,
                        fontWeight: FontWeight.w800,
                        fontSize: top ? 16 : 14.5,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    count == 1 ? l.vkKcCountOne : l.vkKcCountMany('$count'),
                    style: TextStyle(color: c.dim, fontSize: 12.5),
                  ),
                ],
              ),
            ),
          ),
        ),
        IconButton(
          key: Key('kc-move-$key'),
          tooltip: '${l.vkKcGroupMove}: $what',
          visualDensity: VisualDensity.compact,
          onPressed: () => _move(service, group, count),
          icon: RgIcon(RgIcons.pencil, size: 16, color: c.dim),
        ),
        IconButton(
          key: Key('kc-allow-$key'),
          tooltip: '${l.vkKcGroupAllow}: $what',
          visualDensity: VisualDensity.compact,
          onPressed: () => _allow(service, group, count),
          icon: RgIcon(RgIcons.shield, size: 16, color: c.dim),
        ),
        IconButton(
          key: Key('kc-del-$key'),
          tooltip: '${l.vkKcGroupDelete}: $what',
          visualDensity: VisualDensity.compact,
          onPressed: () => _delete(service, group, count),
          icon: RgIcon(RgIcons.trash, size: 16, color: c.critical),
        ),
      ],
    );
  }

  Widget _body(List<Widget> children) {
    final c = RgColors.of(context);
    return Container(
      margin: const EdgeInsets.only(left: 8),
      padding: const EdgeInsets.only(left: 10),
      decoration: BoxDecoration(
        border: Border(left: BorderSide(color: c.line, width: 2)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    );
  }

  Widget _group(String service, GroupNode g) {
    final key = 'g:$service\u0000${g.path}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _head(key, service, g.path, g.name, g.count, false),
        if (_isOpen(key))
          _body([
            for (final ch in g.children) _group(service, ch),
            for (final e in g.entries) widget.row(e),
          ]),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final tree = buildVaultTree(widget.entries);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(_error!, style: TextStyle(color: c.critical)),
          ),
        for (final s in tree) ...[
          _head('s:${s.service}', s.service, '', s.service, s.count, true),
          if (_isOpen('s:${s.service}'))
            _body([
              for (final g in s.children) _group(s.service, g),
              for (final e in s.entries) widget.row(e),
            ]),
          const SizedBox(height: 6),
        ],
      ],
    );
  }
}

class _MoveForm extends StatefulWidget {
  const _MoveForm({
    required this.service,
    required this.group,
    required this.all,
    required this.close,
  });
  final String service;
  final String group;
  final List<VaultEntry> all;
  final void Function([bool?]) close;

  @override
  State<_MoveForm> createState() => _MoveFormState();
}

class _MoveFormState extends State<_MoveForm> {
  late String _service = widget.service;
  late String _group = widget.group;
  bool _busy = false;
  String? _error;

  Future<void> _go() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.moveVaultGroup(widget.service, widget.group, _service.trim(), _group);
      widget.close(true);
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final same = _service.trim() == widget.service && _group.trim() == widget.group;
    final services = {for (final e in widget.all) e.service}.toList()..sort(_byText);
    final paths = vaultGroupPaths(widget.all, _service);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutoField(
          label: l.vkKcMoveToService,
          value: _service,
          fieldKey: const Key('kc-move-service'),
          onChanged: (v) => setState(() => _service = v),
        ),
        Wrap(
          spacing: 6,
          children: [
            for (final s in services.take(12))
              ActionChip(
                key: Key('kc-move-svc-$s'),
                label: Text(s),
                onPressed: () => setState(() => _service = s),
              ),
          ],
        ),
        AutoField(
          label: l.vkKcMoveToGroup,
          help: l.vkKcGroupHelp,
          hint: l.vkKcGroupPlaceholder,
          value: _group,
          fieldKey: const Key('kc-move-group'),
          onChanged: (v) => setState(() => _group = v),
        ),
        Wrap(
          spacing: 6,
          children: [
            for (final p in paths.take(12))
              ActionChip(
                key: Key('kc-move-path-$p'),
                label: Text(p),
                onPressed: () => setState(() => _group = p),
              ),
          ],
        ),
        if (_error != null) Text(_error!, style: TextStyle(color: c.critical)),
        WindowActs(
          children: [
            TextButton(onPressed: () => widget.close(false), child: Text(l.vkCancel)),
            FilledButton(
              key: const Key('kc-move-go'),
              onPressed: _busy || same || _service.trim().isEmpty ? null : _go,
              child: Text(l.vkKcMoveGroupYes),
            ),
          ],
        ),
      ],
    );
  }
}

class _AllowForm extends StatefulWidget {
  const _AllowForm({
    required this.service,
    required this.group,
    required this.count,
    required this.sample,
    required this.close,
  });
  final String service;
  final String group;
  final int count;
  final VaultEntry? sample;
  final void Function([bool?]) close;

  @override
  State<_AllowForm> createState() => _AllowFormState();
}

class _AllowFormState extends State<_AllowForm> {
  late bool _allAgents = widget.sample?.allAgents ?? true;
  late List<String> _agents = widget.sample?.agents ?? const [];
  late List<String> _tools = widget.sample?.tools ?? const [];
  late List<String> _autos = widget.sample?.automations ?? const [];
  List<Installed> _toolList = const [];
  List<(String, String)> _autoList = const [];
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final c = AppScope.read(context).client;
    if (c == null) return;
    unawaited(
      c.installedExtensions().then(
        (l) => mounted
            ? setState(
                () => _toolList = [
                  for (final x in l)
                    if (x.kind == 'tool') x,
                ],
              )
            : null,
        onError: (_) {},
      ),
    );
    unawaited(
      c.automations().then(
        (l) => mounted
            ? setState(
                () => _autoList = [
                  for (final a in l)
                    (
                      a.id,
                      '${a.recipe['description'] ?? ''}'.isEmpty
                          ? a.name
                          : '${a.recipe['description']}',
                    ),
                ],
              )
            : null,
        onError: (_) {},
      ),
    );
  }

  Future<void> _go() async {
    final c = AppScope.read(context).client;
    if (c == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.allowVaultGroup(widget.service, widget.group, {
        'allAgents': _allAgents,
        'god': true,
        'agents': _agents,
        'tools': _tools,
        'automations': _autos,
      });
      widget.close(true);
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final app = AppScope.of(context);
    final workers = [
      for (final a in app.agents)
        if (a.kind.name != 'demigod' && a.kind.name != 'inspector') a,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwitchLine(
          key: const Key('kc-group-all-agents'),
          title: l.vkKcAllAgents,
          help: l.vkKcAllAgentsHelp,
          on: _allAgents,
          onChanged: (v) => setState(() => _allAgents = v),
        ),
        AutoHelp(l.vkKcGodAlways),
        if (!_allAgents && workers.isNotEmpty) ...[
          AutoLb(l.vkKcSomeAgents),
          AutoChips<String>(
            multiple: true,
            options: [for (final a in workers) (a.id, a.name)],
            value: _agents,
            keyOf: (id) => 'kc-group-agent-$id',
            onChanged: (v) => setState(() => _agents = v),
          ),
        ],
        if (_toolList.isNotEmpty) ...[
          AutoLb(l.vkKcTools),
          AutoHelp(l.vkKcToolsHelp),
          AutoChips<String>(
            multiple: true,
            options: [for (final x in _toolList) (x.name, x.name)],
            value: _tools,
            keyOf: (n) => 'kc-group-tool-$n',
            onChanged: (v) => setState(() => _tools = v),
          ),
        ],
        if (_autoList.isNotEmpty) ...[
          AutoLb(l.vkKcAutos),
          AutoChips<String>(
            multiple: true,
            options: _autoList,
            value: _autos,
            keyOf: (id) => 'kc-group-auto-$id',
            onChanged: (v) => setState(() => _autos = v),
          ),
        ],
        if (_error != null) Text(_error!, style: TextStyle(color: c.critical)),
        WindowActs(
          children: [
            TextButton(onPressed: () => widget.close(false), child: Text(l.vkCancel)),
            FilledButton(
              key: const Key('kc-allow-go'),
              onPressed: _busy ? null : _go,
              child: Text(l.vkKcAllowGroupYes('${widget.count}')),
            ),
          ],
        ),
      ],
    );
  }
}
