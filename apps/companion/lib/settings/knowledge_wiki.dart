// 3.14.0: a collection's wiki, native, as the page's `KnowledgeWiki.tsx`: its settings in the
// collection's window (a switch, the model, ask first, the budget, the periodic check, the rules in
// WIKI.md, «Update now» and «Check now»), and the wiki to browse: pages with a filter, the index, the
// proposals waiting for a yes (with what changes), the notes of the check and the log; a page with
// its links and citations, its history (only the latest change can be undone) and an editor. The
// same routes as the page (`wiki*` in api.ts).
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../api/client.dart';
import '../api/settings_types.dart';
import '../api/types.dart' show AgentModel;
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import '../ui/dialogs.dart';
import '../ui/icons.dart';
import '../ui/markdown.dart';
import '../ui/model_sheet.dart';
import 'api/knowledge_api.dart';
import 'api/wiki_api.dart';
import 'knowledge_cite.dart';
import 'knowledge_kit.dart';
import 'knowledge_ocr.dart';
import 'knowledge_screen.dart' show KbChips;

/// A page's file name without `.md`: lowercase ASCII words joined by `-` (the protocol's `wikiSlug`).
String wikiSlug(String title) {
  const from = 'àáâãäåèéêëìíîïòóôõöùúûüýÿñç';
  const to = 'aaaaaaeeeeiiiiooooouuuuyync';
  final buf = StringBuffer();
  for (final r in title.toLowerCase().runes) {
    final ch = String.fromCharCode(r);
    final at = from.indexOf(ch);
    buf.write(at >= 0 ? to[at] : ch);
  }
  var s = buf.toString().replaceAll(RegExp(r'[^a-z0-9]+'), '-').replaceAll(RegExp(r'^-+|-+$'), '');
  if (s.length > 60) s = s.substring(0, 60).replaceAll(RegExp(r'-+$'), '');
  if (s.isEmpty) s = 'page';
  return s == 'index' || s == 'log' ? '$s-page' : s;
}

/// A page's body ready to draw: `[[Title]]` and `[[Title|words]]` and relative `page.md` links become
/// `#wiki:<slug>` links (opened in the wiki); `#kb:<piece>` citations are left as they are.
String wikiLinkify(String body) => body
    .replaceAllMapped(RegExp(r'\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]'), (m) {
      final title = m[1]!.trim();
      final words = ((m[2] ?? '').trim().isEmpty ? title : m[2]!.trim()).replaceAll(
        RegExp(r'[\[\]]'),
        '',
      );
      return '[$words](#wiki:${wikiSlug(title)})';
    })
    .replaceAllMapped(RegExp(r'\]\(([^)\s#:]+?)\.md(?:#[^)\s]*)?\)'), (m) {
      final last = m[1]!.split('/').last;
      return '](#wiki:${wikiSlug(last.replaceAll('-', ' '))})';
    });

/// The slug a `#wiki:` link points to, or null.
String? wikiLinkOf(String? href) =>
    href != null && href.startsWith('#wiki:') && href.length > 6 ? href.substring(6) : null;

/// One line of a diff: what stays, what goes, what is new.
enum WikiDiffKind { same, add, del }

/// The lines of two texts as one list.
List<(WikiDiffKind, String)> wikiLineDiff(String before, String after) {
  final a = before.split('\n');
  final b = after.split('\n');
  final w = b.length + 1;
  final lcs = List<int>.filled((a.length + 1) * w, 0);
  for (var i = a.length - 1; i >= 0; i--) {
    for (var j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] == b[j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : (lcs[(i + 1) * w + j] > lcs[i * w + j + 1] ? lcs[(i + 1) * w + j] : lcs[i * w + j + 1]);
    }
  }
  final out = <(WikiDiffKind, String)>[];
  var i = 0;
  var j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] == b[j]) {
      out.add((WikiDiffKind.same, a[i]));
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
      out.add((WikiDiffKind.del, a[i++]));
    } else {
      out.add((WikiDiffKind.add, b[j++]));
    }
  }
  while (i < a.length) {
    out.add((WikiDiffKind.del, a[i++]));
  }
  while (j < b.length) {
    out.add((WikiDiffKind.add, b[j++]));
  }
  return out;
}

String _when(AppLocalizations l, DateTime? t) =>
    t == null ? '' : DateFormat.yMd(l.localeName).add_Hm().format(t);

/// A cited piece by its document: the title, then its page or lines when it has them.
String _sourceLabel(AppLocalizations l, WikiPage p, String chunk, int i) {
  final c = p.citations.where((x) => x.chunkId == chunk).firstOrNull;
  if (c == null) return l.wikiSource('${i + 1}');
  final place = kbPlaceWords(l, c);
  return place.isEmpty ? c.title : '${c.title}, $place';
}

String _usd(double v) => '\$${v.toStringAsFixed(v < 1 ? 3 : 2)}';

InputDecoration _field({String? hint}) => InputDecoration(
  hintText: hint,
  isDense: true,
  border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
);

/// Where the wiki is: working, waiting, or when it last worked; pages and what it cost.
class _StateLine extends StatelessWidget {
  const _StateLine(this.st);

  final WikiStatus st;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final now = st.running
        ? l.wikiRunning
        : st.queued > 0
        ? l.wikiQueued('${st.queued}')
        : st.lastRunAt != null
        ? l.wikiLastRun(_when(l, st.lastRunAt))
        : l.wikiNeverRun;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KbLine(
          '$now · ${l.wikiPagesCount('${st.pages}')}'
          '${st.pending > 0 ? ' · ${l.wikiPendingCount('${st.pending}')}' : ''}'
          ' · ${l.wikiSpent(_usd(st.spentUsd))}'
          '${st.tokensIn + st.tokensOut > 0 && st.lastModel != null ? ' · ${l.wikiTokens(NumberFormat.compact(locale: l.localeName).format(st.tokensIn + st.tokensOut), st.lastModel!)}' : ''}',
          key: const Key('wiki-state'),
        ),
        if (st.lastError != null) KbLine(st.lastError!, error: true),
      ],
    );
  }
}

/// The wiki's settings in a collection's window.
class WikiSection extends StatefulWidget {
  const WikiSection({super.key, required this.col, required this.onChanged, this.poll = true});

  final KbCollection col;
  final Future<void> Function() onChanged;
  final bool poll;

  @override
  State<WikiSection> createState() => _WikiSectionState();
}

class _WikiSectionState extends State<WikiSection> {
  late WikiSettings _w = widget.col.wiki ?? const WikiSettings();
  WikiStatus? _st;
  String? _error;
  String? _note;
  String? _rules;
  late final TextEditingController _budget = TextEditingController(
    text: _w.budgetUsd == null ? '' : '${_w.budgetUsd}',
  );
  final _rulesText = TextEditingController();
  Timer? _timer;

  RedGiantClient? get _c => AppScope.read(context).client;

  @override
  void initState() {
    super.initState();
    if (_w.on) _start();
  }

  void _start() {
    unawaited(_load());
    if (widget.poll) {
      _timer?.cancel();
      _timer = Timer.periodic(const Duration(seconds: 3), (_) => _load());
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _budget.dispose();
    _rulesText.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final c = _c;
    if (c == null) return;
    try {
      final s = await c.wikiStatus(widget.col.id);
      if (!mounted) return;
      setState(() {
        _st = s;
        if (_rules == null) {
          _rules = s.schema;
          _rulesText.text = s.schema;
        }
      });
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(AppLocalizations.of(context), e));
    }
  }

  Future<void> _save(WikiSettings next) async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    setState(() => _error = null);
    try {
      await c.updateKnowledgeCollection(widget.col.id, wiki: next);
      if (!mounted) return;
      final was = _w.on;
      setState(() => _w = next);
      if (next.on && !was) _start();
      if (!next.on) _timer?.cancel();
      await widget.onChanged();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    }
  }

  Future<void> _act(Future<void> Function(RedGiantClient c) f, String done) async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    setState(() {
      _error = null;
      _note = null;
    });
    try {
      await f(c);
      if (mounted) setState(() => _note = done);
      await _load();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    }
  }

  Future<void> _pickModel() async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    List<ModelChoice> models;
    try {
      models = await c.models();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
      return;
    }
    if (!mounted) return;
    final pick = await showModelPicker(
      context,
      title: l.wikiModel,
      models: models,
      current: _w.model,
      inheritLabel: l.wikiModelDefault,
    );
    if (pick == null) return;
    final m = pick.model;
    await _save(
      m == null
          ? _w.copyWith(clearModel: true)
          : _w.copyWith(
              model: AgentModel(provider: m.provider, model: m.model),
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final st = _st;
    final budget = double.tryParse(_budget.text.trim().replaceAll(',', '.'));
    final budgetEmpty = _budget.text.trim().isEmpty;
    final budgetOk = budgetEmpty || (budget != null && budget > 0);
    final budgetSame = budgetEmpty ? _w.budgetUsd == null : budget == _w.budgetUsd;
    final rulesSame = st == null || _rulesText.text == st.schema;
    return Column(
      key: const Key('wiki-section'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        KbOcrAsk(poll: widget.poll, onChanged: widget.onChanged),
        Padding(
          padding: const EdgeInsets.only(top: 14, bottom: 4),
          child: Text(
            l.wikiTitle,
            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: c.text),
          ),
        ),
        KbSwitchRow(
          key: const Key('wiki-on'),
          title: l.wikiWrite,
          help: l.wikiWriteHelp,
          on: _w.on,
          onChanged: (on) => _save(_w.copyWith(on: on)),
        ),
        if (_error != null) KbLine(_error!, error: true, key: const Key('wiki-error')),
        if (_w.on) ...[
          if (st != null) _StateLine(st),
          const SizedBox(height: 6),
          Text(
            l.wikiModel,
            style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
          ),
          Text(l.wikiModelHelp, style: TextStyle(color: c.dim, fontSize: 12.5)),
          const SizedBox(height: 6),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(
              key: const Key('wiki-model'),
              onPressed: _pickModel,
              child: Text(_w.model == null ? l.wikiModelDefault : _w.model!.model),
            ),
          ),
          KbSwitchRow(
            key: const Key('wiki-ask-first'),
            title: l.wikiAskFirst,
            help: l.wikiAskFirstHelp,
            on: _w.askFirst,
            onChanged: (v) => _save(_w.copyWith(askFirst: v)),
          ),
          const SizedBox(height: 6),
          Text(
            l.wikiBudget,
            style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
          ),
          Text(l.wikiBudgetHelp, style: TextStyle(color: c.dim, fontSize: 12.5)),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const Key('wiki-budget'),
                  controller: _budget,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  onChanged: (_) => setState(() {}),
                  decoration: _field(hint: l.wikiBudgetNone),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton(
                key: const Key('wiki-budget-save'),
                onPressed: !budgetOk || budgetSame
                    ? null
                    : () => _save(
                        budgetEmpty
                            ? _w.copyWith(clearBudget: true)
                            : _w.copyWith(budgetUsd: budget),
                      ),
                child: Text(l.wikiBudgetSave),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            l.wikiLint,
            style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
          ),
          Text(l.wikiLintHelp, style: TextStyle(color: c.dim, fontSize: 12.5)),
          const SizedBox(height: 6),
          KbChips(
            keyPrefix: 'wiki-lint',
            options: [('day', l.wikiLintDay), ('week', l.wikiLintWeek), ('off', l.wikiLintOff)],
            value: [_w.lintEvery],
            onChanged: (v) => _save(_w.copyWith(lintEvery: v.first)),
          ),
          const SizedBox(height: 12),
          Text(
            l.wikiRules,
            style: TextStyle(fontWeight: FontWeight.w700, color: c.text),
          ),
          Text(l.wikiRulesHelp, style: TextStyle(color: c.dim, fontSize: 12.5)),
          const SizedBox(height: 6),
          TextField(
            key: const Key('wiki-rules'),
            controller: _rulesText,
            minLines: 6,
            maxLines: 12,
            onChanged: (_) => setState(() {}),
            style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
            decoration: _field(),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                key: const Key('wiki-rules-save'),
                onPressed: rulesSame
                    ? null
                    : () => _act((cl) => cl.setWikiSchema(widget.col.id, _rulesText.text), ''),
                child: Text(l.wikiRulesSave),
              ),
              OutlinedButton(
                key: const Key('wiki-rules-default'),
                onPressed: st != null && st.schemaIsDefault && rulesSame
                    ? null
                    : () async {
                        await _act((cl) => cl.setWikiSchema(widget.col.id, ''), '');
                        final s = _st;
                        if (mounted && s != null) setState(() => _rulesText.text = s.schema);
                      },
                child: Text(l.wikiRulesDefault),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton.icon(
                key: const Key('wiki-open'),
                onPressed: () => openWiki(context, widget.col, poll: widget.poll),
                icon: const RgIcon(RgIcons.book, size: 16, color: Colors.white),
                label: Text(l.wikiOpen),
              ),
              OutlinedButton.icon(
                key: const Key('wiki-run'),
                onPressed: () => _act((cl) => cl.wikiRun(widget.col.id), l.wikiRunQueued),
                icon: RgIcon(RgIcons.refresh, size: 16, color: c.text),
                label: Text(l.wikiRunNow),
              ),
              OutlinedButton.icon(
                key: const Key('wiki-lint-now'),
                onPressed: () => _act((cl) => cl.wikiLint(widget.col.id), l.wikiLintQueued),
                icon: RgIcon(RgIcons.check, size: 16, color: c.text),
                label: Text(l.wikiLintNow),
              ),
            ],
          ),
          if (_note != null && _note!.isNotEmpty) KbLine(_note!, dim: true),
        ],
      ],
    );
  }
}

/// Opens a collection's wiki, at a page when [slug] is given.
Future<void> openWiki(BuildContext context, KbCollection col, {String? slug, bool poll = true}) =>
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => WikiScreen(col: col, slug: slug, poll: poll),
      ),
    );

/// The wiki to browse: pages, index, proposals, checks and log.
class WikiScreen extends StatefulWidget {
  const WikiScreen({super.key, required this.col, this.slug, this.poll = true});

  final KbCollection col;
  final String? slug;
  final bool poll;

  @override
  State<WikiScreen> createState() => _WikiScreenState();
}

class _WikiScreenState extends State<WikiScreen> {
  String _tab = 'pages';
  List<WikiPage>? _pages;
  List<WikiProposal> _props = const [];
  List<WikiReport> _reports = const [];
  ({String index, String log})? _gen;
  WikiStatus? _st;
  String? _error;
  String _q = '';
  Timer? _timer;

  RedGiantClient? get _c => AppScope.read(context).client;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
    if (widget.poll) _timer = Timer.periodic(const Duration(seconds: 4), (_) => _load());
    final slug = widget.slug;
    if (slug != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_openPage(slug));
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final c = _c;
    if (c == null) return;
    final id = widget.col.id;
    try {
      final pages = await c.wikiPages(id);
      final props = await c.wikiProposals(id);
      final reports = await c.wikiReports(id);
      final gen = await c.wikiGenerated(id);
      final st = await c.wikiStatus(id);
      if (!mounted) return;
      setState(() {
        _pages = pages;
        _props = props;
        _reports = reports;
        _gen = gen;
        _st = st;
        _error = null;
      });
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(AppLocalizations.of(context), e));
    }
  }

  Future<void> _openPage(String slug) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => WikiPageScreen(col: widget.col, slug: slug),
      ),
    );
    if (mounted) unawaited(_load());
  }

  bool _onLink(String? href) {
    final slug = wikiLinkOf(href);
    if (slug == null) return false;
    unawaited(_openPage(slug));
    return true;
  }

  String _titleOf(String slug) => _pages?.where((p) => p.slug == slug).firstOrNull?.title ?? slug;

  Future<void> _decide(WikiProposal p, bool approve) async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    try {
      await c.wikiDecide(widget.col.id, p.id, approve);
      await _load();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final tabs = [
      ('pages', l.wikiTabPages),
      ('index', l.wikiTabIndex),
      (
        'proposals',
        _props.isEmpty ? l.wikiTabProposals : '${l.wikiTabProposals} (${_props.length})',
      ),
      ('checks', l.wikiTabChecks),
      ('log', l.wikiTabLog),
    ];
    final words = _q.trim().toLowerCase();
    final shown = [
      for (final p in _pages ?? const <WikiPage>[])
        if (words.isEmpty || '${p.title} ${p.summary}'.toLowerCase().contains(words)) p,
    ];
    final last = _reports.isEmpty ? null : _reports.last;
    return Scaffold(
      key: const Key('wiki-screen'),
      appBar: AppBar(title: Text(l.wikiBrowseTitle(widget.col.name))),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) KbLine(_error!, error: true, key: const Key('wiki-browse-error')),
          if (_st != null) _StateLine(_st!),
          const SizedBox(height: 6),
          // The tabs never wrap: on a narrow screen the strip scrolls sideways.
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: KbChips(
              keyPrefix: 'wiki-tab',
              options: [for (final (id, label) in tabs) (id, label)],
              value: [_tab],
              onChanged: (v) => setState(() => _tab = v.first),
            ),
          ),
          const SizedBox(height: 12),
          if (_tab == 'pages') ...[
            TextField(
              key: const Key('wiki-filter'),
              onChanged: (v) => setState(() => _q = v),
              decoration: _field(hint: l.wikiFilter).copyWith(
                prefixIcon: Padding(
                  padding: const EdgeInsets.all(12),
                  child: RgIcon(RgIcons.search, size: 16, color: c.dim),
                ),
              ),
            ),
            if (_pages == null) KbLine(l.knKbLoading, dim: true),
            if (_pages != null && _pages!.isEmpty) KbLine(l.wikiNoPages),
            if (_pages != null && _pages!.isNotEmpty && shown.isEmpty) KbLine(l.wikiNoMatch),
            for (final p in shown)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Material(
                  color: c.panel2,
                  borderRadius: BorderRadius.circular(12),
                  child: InkWell(
                    key: Key('wiki-page-${p.slug}'),
                    borderRadius: BorderRadius.circular(12),
                    onTap: () => _openPage(p.slug),
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            p.title,
                            style: TextStyle(fontWeight: FontWeight.w800, color: c.text),
                          ),
                          if (p.summary.isNotEmpty)
                            Text(p.summary, style: TextStyle(color: c.text, fontSize: 13.5)),
                          Text(
                            '${p.byCurator ? l.wikiByCurator : l.wikiByYou} · '
                            '${l.wikiUpdated(_when(l, p.updated))}',
                            style: TextStyle(color: c.dim, fontSize: 12.5),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
          if (_tab == 'index') SafeMarkdown(wikiLinkify(_gen?.index ?? ''), onLink: _onLink),
          if (_tab == 'log') SafeMarkdown(wikiLinkify(_gen?.log ?? ''), onLink: _onLink),
          if (_tab == 'proposals') ...[
            if (_props.isEmpty) KbLine(l.wikiNoProposals),
            if (_props.isNotEmpty) ...[
              Text(
                l.wikiProposalsTitle,
                style: TextStyle(fontWeight: FontWeight.w800, color: c.text, fontSize: 15),
              ),
              KbLine(l.wikiProposalsLead, dim: true),
            ],
            for (final p in _props)
              KbBox(
                key: Key('wiki-proposal-${p.id}'),
                children: [
                  Text(
                    p.currentBody != null ? _titleOf(p.slug) : p.title,
                    style: TextStyle(fontWeight: FontWeight.w800, color: c.text),
                  ),
                  Text(
                    '${switch (p.reason) {
                      'human_page' => l.wikiWhyHumanPage,
                      'answer' => l.wikiWhyAnswer,
                      _ => l.wikiWhyAskFirst,
                    }} · ${_when(l, p.at)}',
                    style: TextStyle(color: c.dim, fontSize: 12.5),
                  ),
                  const SizedBox(height: 8),
                  if (p.currentBody == null) KbLine(l.wikiNewPage, dim: true),
                  WikiDiff(before: p.currentBody ?? '', after: p.body),
                  KbActs(
                    children: [
                      if (p.currentBody != null)
                        TextButton(onPressed: () => _openPage(p.slug), child: Text(l.wikiSeePage)),
                      OutlinedButton(
                        key: Key('wiki-reject-${p.id}'),
                        onPressed: () => _decide(p, false),
                        child: Text(l.wikiReject),
                      ),
                      FilledButton(
                        key: Key('wiki-approve-${p.id}'),
                        onPressed: () => _decide(p, true),
                        child: Text(l.wikiApprove),
                      ),
                    ],
                  ),
                ],
              ),
          ],
          if (_tab == 'checks') ...[
            if (last == null) KbLine(l.wikiNoChecks),
            if (last != null) ...[
              KbLine(l.wikiChecksLead(_when(l, last.at)), dim: true),
              if (last.fixed.isNotEmpty) KbLine(l.wikiFixed(last.fixed.map(_titleOf).join(', '))),
              if (last.notes.isEmpty) KbLine(l.wikiAllGood),
              for (final (i, n) in last.notes.indexed)
                KbBox(
                  key: Key('wiki-note-$i'),
                  children: [
                    Text(
                      switch (n.kind) {
                        'contradiction' => l.wikiNoteContradiction,
                        'orphan' => l.wikiNoteOrphan,
                        'superseded' => l.wikiNoteSuperseded,
                        _ => l.wikiNoteMissingLink,
                      },
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        color: c.accent,
                        fontSize: 12.5,
                      ),
                    ),
                    Text(n.text, style: TextStyle(color: c.text)),
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final s in n.slugs)
                          TextButton(
                            key: Key('wiki-note-$i-$s'),
                            onPressed: () => _openPage(s),
                            child: Text(_titleOf(s)),
                          ),
                      ],
                    ),
                  ],
                ),
              if (_reports.length > 1)
                KbLine(l.wikiOlderChecks('${_reports.length - 1}'), dim: true),
            ],
          ],
        ],
      ),
    );
  }
}

/// What changes in a page: the lines that go in red, the new ones in green.
class WikiDiff extends StatelessWidget {
  const WikiDiff({super.key, required this.before, required this.after});

  final String before;
  final String after;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 6),
      decoration: BoxDecoration(color: c.panel2, borderRadius: BorderRadius.circular(10)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (kind, text) in wikiLineDiff(before, after))
            Container(
              color: switch (kind) {
                WikiDiffKind.add => c.ok.withValues(alpha: .2),
                WikiDiffKind.del => c.err.withValues(alpha: .2),
                WikiDiffKind.same => null,
              },
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: Text(
                text.isEmpty ? ' ' : text,
                style: TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 12.5,
                  color: kind == WikiDiffKind.del ? c.dim : c.text,
                  decoration: kind == WikiDiffKind.del ? TextDecoration.lineThrough : null,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// One page: its text, where it comes from, its history and its editor.
class WikiPageScreen extends StatefulWidget {
  const WikiPageScreen({super.key, required this.col, required this.slug});

  final KbCollection col;
  final String slug;

  @override
  State<WikiPageScreen> createState() => _WikiPageScreenState();
}

class _WikiPageScreenState extends State<WikiPageScreen> {
  WikiPage? _page;
  List<WikiChange> _history = const [];
  String? _error;
  bool _showHistory = false;
  bool _editing = false;
  final _title = TextEditingController();
  final _summary = TextEditingController();
  final _body = TextEditingController();

  RedGiantClient? get _c => AppScope.read(context).client;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _title.dispose();
    _summary.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final c = _c;
    if (c == null) return;
    try {
      final p = await c.wikiPage(widget.col.id, widget.slug);
      final h = await c.wikiHistory(widget.col.id, widget.slug);
      if (!mounted) return;
      setState(() {
        _page = p;
        _history = h;
        _error = null;
      });
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(AppLocalizations.of(context), e));
    }
  }

  Future<void> _undo(WikiChange h) async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    final yes = await askConfirm(
      context,
      title: l.wikiUndoQ(h.title),
      body: l.wikiUndoText,
      yes: l.wikiUndo,
    );
    if (!yes) return;
    try {
      await c.wikiUndo(widget.col.id, h.seq);
      await _load();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    }
  }

  Future<void> _save() async {
    final c = _c;
    if (c == null) return;
    final l = AppLocalizations.of(context);
    try {
      await c.wikiEditPage(
        widget.col.id,
        widget.slug,
        title: _title.text,
        summary: _summary.text,
        body: _body.text,
      );
      if (mounted) setState(() => _editing = false);
      await _load();
    } on Exception catch (e) {
      if (mounted) setState(() => _error = kbWhy(l, e));
    }
  }

  bool _onLink(String? href) {
    final slug = wikiLinkOf(href);
    if (slug == null) return false;
    Navigator.of(context)
        .push(
          MaterialPageRoute<void>(
            builder: (_) => WikiPageScreen(col: widget.col, slug: slug),
          ),
        )
        .ignore();
    return true;
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final p = _page;
    return Scaffold(
      key: const Key('wiki-page-screen'),
      appBar: AppBar(title: Text(p?.title ?? widget.slug)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null) KbLine(_error!, error: true, key: const Key('wiki-page-error')),
          if (p == null && _error == null) KbLine(l.knKbLoading, dim: true),
          if (p != null && !_editing) ...[
            Text(
              '${p.byCurator ? l.wikiByCurator : l.wikiByYou} · ${l.wikiUpdated(_when(l, p.updated))}',
              style: TextStyle(color: c.dim, fontSize: 12.5),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  key: const Key('wiki-edit'),
                  onPressed: () => setState(() {
                    _title.text = p.title;
                    _summary.text = p.summary;
                    _body.text = p.body;
                    _editing = true;
                  }),
                  icon: RgIcon(RgIcons.pencil, size: 16, color: c.text),
                  label: Text(l.wikiEdit),
                ),
                OutlinedButton.icon(
                  key: const Key('wiki-history'),
                  onPressed: () => setState(() => _showHistory = !_showHistory),
                  icon: RgIcon(RgIcons.restore, size: 16, color: c.text),
                  label: Text('${l.wikiHistory} (${_history.length})'),
                ),
              ],
            ),
            if (_showHistory)
              for (final (i, h) in _history.indexed)
                Container(
                  key: Key('wiki-change-${h.seq}'),
                  margin: const EdgeInsets.only(top: 8),
                  padding: const EdgeInsets.fromLTRB(12, 6, 6, 6),
                  decoration: BoxDecoration(
                    color: c.panel2,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${switch (h.kind) {
                            'create' => l.wikiKindCreate,
                            'remove' => l.wikiKindRemove,
                            'restore' => l.wikiKindRestore,
                            _ => l.wikiKindUpdate,
                          }} · ${_when(l, h.ts)} · ${h.byCurator ? l.wikiByCurator : l.wikiByYou}',
                          style: TextStyle(color: c.text, fontSize: 13),
                        ),
                      ),
                      // Only the latest change can be undone.
                      if (i == 0 && h.kind != 'remove')
                        TextButton(
                          key: Key('wiki-undo-${h.seq}'),
                          onPressed: () => _undo(h),
                          child: Text(l.wikiUndo),
                        ),
                    ],
                  ),
                ),
            const SizedBox(height: 8),
            SafeMarkdown(wikiLinkify(p.body), reading: true, onLink: _onLink),
            if (p.sources.isNotEmpty) ...[
              const SizedBox(height: 16),
              Text(
                l.wikiSources,
                style: TextStyle(fontWeight: FontWeight.w800, color: c.text, fontSize: 15),
              ),
              Text(l.wikiSourcesHelp, style: TextStyle(color: c.dim, fontSize: 12.5)),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final (i, s) in p.sources.indexed)
                    OutlinedButton(
                      key: Key('wiki-source-$s'),
                      onPressed: () => openKbCitation(context, s),
                      child: Text(_sourceLabel(l, p, s, i)),
                    ),
                ],
              ),
            ],
            if (p.backlinks.isNotEmpty) ...[
              const SizedBox(height: 16),
              Text(
                l.wikiBacklinks,
                style: TextStyle(fontWeight: FontWeight.w800, color: c.text, fontSize: 15),
              ),
              Wrap(
                spacing: 8,
                children: [
                  for (final s in p.backlinks)
                    TextButton(
                      key: Key('wiki-back-$s'),
                      onPressed: () => Navigator.of(context)
                          .push(
                            MaterialPageRoute<void>(
                              builder: (_) => WikiPageScreen(col: widget.col, slug: s),
                            ),
                          )
                          .ignore(),
                      child: Text(s),
                    ),
                ],
              ),
            ],
          ],
          if (p != null && _editing) ...[
            KbLine(l.wikiEditHelp, dim: true),
            const SizedBox(height: 8),
            TextField(
              key: const Key('wiki-edit-title'),
              controller: _title,
              decoration: _field(hint: l.wikiFieldTitle),
            ),
            const SizedBox(height: 8),
            TextField(
              key: const Key('wiki-edit-summary'),
              controller: _summary,
              decoration: _field(hint: l.wikiFieldSummary),
            ),
            const SizedBox(height: 8),
            TextField(
              key: const Key('wiki-edit-body'),
              controller: _body,
              minLines: 10,
              maxLines: 24,
              onChanged: (_) => setState(() {}),
              style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
              decoration: _field(hint: l.wikiFieldBody),
            ),
            KbActs(
              children: [
                OutlinedButton(
                  onPressed: () => setState(() => _editing = false),
                  child: Text(l.cancel),
                ),
                FilledButton(
                  key: const Key('wiki-edit-save'),
                  onPressed: _body.text.trim().isEmpty ? null : _save,
                  child: Text(l.save),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
