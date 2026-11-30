// 3.14.0: the routes of a collection's wiki, as the page calls them (`wiki*` in packages/web/src/
// api.ts), with the shapes of `packages/protocol/src/wiki.ts` read leniently (a field the server
// does not send is its empty value).
import '../../api/client.dart';
import '../../api/types.dart' show AgentModel;
import 'knowledge_api.dart' show KbCitation;

String? _s(Object? o) => o is String ? o : null;
int _i(Object? o) => o is num ? o.toInt() : 0;
double _d(Object? o) => o is num ? o.toDouble() : 0;
List<Map<String, dynamic>> _list(Object? o) => o is List
    ? [
        for (final x in o)
          if (x is Map<String, dynamic>) x,
      ]
    : const [];
Map<String, dynamic> _map(Object? o) => o is Map<String, dynamic> ? o : const {};
List<String> _strings(Object? o) => o is List
    ? [
        for (final x in o)
          if (x is String) x,
      ]
    : const [];
String _e(String s) => Uri.encodeComponent(s);

/// How often the periodic check runs.
const wikiLintEvery = ['day', 'week', 'off'];

/// A collection's wiki settings (`WikiSettings`): off by default.
class WikiSettings {
  const WikiSettings({
    this.on = false,
    this.model,
    this.askFirst = false,
    this.budgetUsd,
    this.lintEvery = 'off',
  });

  factory WikiSettings.fromJson(Object? o) {
    final j = _map(o);
    return WikiSettings(
      on: j['on'] == true,
      model: AgentModel.fromJson(j['model']),
      askFirst: j['askFirst'] == true,
      budgetUsd: j['budgetUsd'] is num ? _d(j['budgetUsd']) : null,
      lintEvery: wikiLintEvery.contains(j['lintEvery']) ? j['lintEvery'] as String : 'off',
    );
  }

  final bool on;
  final AgentModel? model;
  final bool askFirst;
  final double? budgetUsd;
  final String lintEvery;

  WikiSettings copyWith({
    bool? on,
    AgentModel? model,
    bool clearModel = false,
    bool? askFirst,
    double? budgetUsd,
    bool clearBudget = false,
    String? lintEvery,
  }) => WikiSettings(
    on: on ?? this.on,
    model: clearModel ? null : (model ?? this.model),
    askFirst: askFirst ?? this.askFirst,
    budgetUsd: clearBudget ? null : (budgetUsd ?? this.budgetUsd),
    lintEvery: lintEvery ?? this.lintEvery,
  );

  Map<String, Object?> toJson() => {
    'on': on,
    if (model != null) 'model': {'provider': model!.provider, 'model': model!.model},
    if (askFirst) 'askFirst': true,
    'budgetUsd': ?budgetUsd,
    if (lintEvery != 'off') 'lintEvery': lintEvery,
  };
}

/// `GET .../wiki` (`WikiStatus`).
class WikiStatus {
  const WikiStatus({
    required this.pages,
    required this.pending,
    required this.queued,
    required this.running,
    this.lastRunAt,
    this.lastError,
    required this.spentUsd,
    this.tokensIn = 0,
    this.tokensOut = 0,
    this.lastModel,
    required this.schema,
    required this.schemaIsDefault,
  });

  factory WikiStatus.fromJson(Map<String, dynamic> j) => WikiStatus(
    pages: _i(j['pages']),
    pending: _i(j['pending']),
    queued: _i(j['queued']),
    running: j['running'] == true,
    lastRunAt: DateTime.tryParse(_s(j['lastRunAt']) ?? '')?.toLocal(),
    lastError: _s(j['lastError']),
    spentUsd: _d(j['spentUsd']),
    tokensIn: _i(j['tokensIn']),
    tokensOut: _i(j['tokensOut']),
    lastModel: _s(j['lastModel']),
    schema: _s(j['schema']) ?? '',
    schemaIsDefault: j['schemaIsDefault'] != false,
  );

  final int pages;
  final int pending;
  final int queued;
  final bool running;
  final DateTime? lastRunAt;
  final String? lastError;
  final double spentUsd;
  final int tokensIn;
  final int tokensOut;
  final String? lastModel;
  final String schema;
  final bool schemaIsDefault;
}

/// A page without its text (`WikiPageView`); with it (`WikiPageFull`) [body] is filled.
class WikiPage {
  const WikiPage({
    required this.slug,
    required this.title,
    required this.summary,
    required this.byCurator,
    this.sources = const [],
    this.links = const [],
    this.backlinks = const [],
    this.updated,
    this.body = '',
    this.citations = const [],
  });

  factory WikiPage.fromJson(Map<String, dynamic> j) => WikiPage(
    slug: _s(j['slug']) ?? '',
    title: _s(j['title']) ?? '',
    summary: _s(j['summary']) ?? '',
    byCurator: j['by'] == 'curator',
    sources: _strings(j['sources']),
    links: _strings(j['links']),
    backlinks: _strings(j['backlinks']),
    updated: DateTime.tryParse(_s(j['updated']) ?? '')?.toLocal(),
    body: _s(j['body']) ?? '',
    citations: [for (final c in _list(j['citations'])) KbCitation.fromJson(c)],
  );

  final String slug;
  final String title;
  final String summary;
  final bool byCurator;
  final List<String> sources;
  final List<String> links;
  final List<String> backlinks;
  final DateTime? updated;
  final String body;

  /// The cited pieces by document (a missing piece is absent: the button says its number).
  final List<KbCitation> citations;
}

/// One change of a page (`WikiHistoryEntry`); [seq] is what `undo` takes.
class WikiChange {
  const WikiChange({
    required this.seq,
    required this.kind,
    required this.byCurator,
    required this.title,
    this.ts,
  });

  factory WikiChange.fromJson(Map<String, dynamic> j) => WikiChange(
    seq: _i(j['seq']),
    kind: _s(j['kind']) ?? 'update',
    byCurator: j['by'] == 'curator',
    title: _s(j['title']) ?? '',
    ts: DateTime.tryParse(_s(j['ts']) ?? '')?.toLocal(),
  );

  final int seq;

  /// create | update | remove | restore.
  final String kind;
  final bool byCurator;
  final String title;
  final DateTime? ts;
}

/// A change waiting for the person (`WikiProposalView`); [currentBody] is the page as it is now.
class WikiProposal {
  const WikiProposal({
    required this.id,
    required this.slug,
    required this.title,
    required this.body,
    required this.reason,
    this.at,
    this.currentBody,
  });

  factory WikiProposal.fromJson(Map<String, dynamic> j) {
    final cur = j['current'];
    return WikiProposal(
      id: _s(j['proposalId']) ?? '',
      slug: _s(j['slug']) ?? '',
      title: _s(j['title']) ?? '',
      body: _s(j['body']) ?? '',
      reason: _s(j['reason']) ?? 'ask_first',
      at: DateTime.tryParse(_s(j['at']) ?? '')?.toLocal(),
      currentBody: cur is Map<String, dynamic> ? _s(cur['body']) ?? '' : null,
    );
  }

  final String id;
  final String slug;
  final String title;
  final String body;

  /// ask_first | human_page | answer.
  final String reason;
  final DateTime? at;

  /// The text now (null: a new page).
  final String? currentBody;
}

/// A note of the periodic check.
class WikiNote {
  const WikiNote({required this.kind, required this.slugs, required this.text});

  factory WikiNote.fromJson(Map<String, dynamic> j) =>
      WikiNote(kind: _s(j['kind']) ?? '', slugs: _strings(j['slugs']), text: _s(j['text']) ?? '');

  /// contradiction | orphan | superseded | missing_link.
  final String kind;
  final List<String> slugs;
  final String text;
}

/// What a check found (`WikiReportView`).
class WikiReport {
  const WikiReport({required this.notes, required this.fixed, this.at});

  factory WikiReport.fromJson(Map<String, dynamic> j) => WikiReport(
    notes: [for (final n in _list(j['notes'])) WikiNote.fromJson(n)],
    fixed: _strings(j['fixed']),
    at: DateTime.tryParse(_s(j['at']) ?? '')?.toLocal(),
  );

  final List<WikiNote> notes;
  final List<String> fixed;
  final DateTime? at;
}

extension WikiApi on RedGiantClient {
  String _w(String id, [String rest = '']) => '/api/knowledge/collections/${_e(id)}/wiki$rest';

  Future<WikiStatus> wikiStatus(String id) async =>
      WikiStatus.fromJson(objectOf(await getJson(_w(id))));

  Future<List<WikiPage>> wikiPages(String id) async => [
    for (final p in _list(objectOf(await getJson(_w(id, '/pages')))['pages'])) WikiPage.fromJson(p),
  ];

  Future<WikiPage> wikiPage(String id, String slug) async =>
      WikiPage.fromJson(objectOf(await getJson(_w(id, '/pages/${_e(slug)}'))));

  Future<void> wikiEditPage(
    String id,
    String slug, {
    String? title,
    String? summary,
    required String body,
  }) => callJson('PUT', _w(id, '/pages/${_e(slug)}'), {
    'title': ?title,
    'summary': ?summary,
    'body': body,
  });

  Future<List<WikiChange>> wikiHistory(String id, String slug) async => [
    for (final h in _list(objectOf(await getJson(_w(id, '/history'), {'slug': slug}))['history']))
      WikiChange.fromJson(h),
  ];

  Future<void> wikiUndo(String id, int seq) => callJson('POST', _w(id, '/undo'), {'seq': seq});

  Future<List<WikiProposal>> wikiProposals(String id) async => [
    for (final p in _list(objectOf(await getJson(_w(id, '/proposals')))['proposals']))
      WikiProposal.fromJson(p),
  ];

  Future<void> wikiDecide(String id, String proposal, bool approve) => callJson(
    'POST',
    _w(id, '/proposals/${_e(proposal)}'),
    {'decision': approve ? 'approved' : 'rejected'},
  );

  Future<List<WikiReport>> wikiReports(String id) async => [
    for (final r in _list(objectOf(await getJson(_w(id, '/reports')))['reports']))
      WikiReport.fromJson(r),
  ];

  Future<void> setWikiSchema(String id, String text) =>
      callJson('PUT', _w(id, '/schema'), {'text': text});

  Future<({String index, String log})> wikiGenerated(String id) async {
    final j = objectOf(await getJson(_w(id, '/generated')));
    return (index: _s(j['index']) ?? '', log: _s(j['log']) ?? '');
  }

  Future<void> wikiRun(String id) => callJson('POST', _w(id, '/run'), const {});

  Future<void> wikiLint(String id) => callJson('POST', _w(id, '/lint'), const {});
}
