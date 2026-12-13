// God who follows the day (p3.16.0, `packages/protocol/src/god-advice.ts`): the advice, «Oggi»,
// the round's settings and the counter, read leniently (a field the server does not send is its
// empty value).
import '../api/types.dart' show AgentModel;

String? _s(Object? o) => o is String ? o : null;
int _i(Object? o) => o is num ? o.toInt() : 0;
double _d(Object? o) => o is num ? o.toDouble() : 0;
Map<String, dynamic> _map(Object? o) => o is Map<String, dynamic> ? o : const {};
List<String> _strs(Object? o) => o is List
    ? [
        for (final x in o)
          if (x is String) x,
      ]
    : const [];

/// What a button does: `open_topic`, `nudge_orchestrator`, `snooze`, `dismiss`, `open_request`.
class AdviceAction {
  const AdviceAction({required this.kind, required this.label, required this.target});

  factory AdviceAction.fromJson(Map<String, dynamic> j) => AdviceAction(
    kind: _s(j['kind']) ?? '',
    label: _s(j['label']) ?? '',
    target: _s(j['target']) ?? '',
  );

  final String kind;
  final String label;
  final String target;
}

/// What happened since yesterday, what waits today, and what God did by itself.
class MorningSummary {
  const MorningSummary({
    this.done = const [],
    this.broken = const [],
    this.today = const [],
    this.alone = const [],
  });

  factory MorningSummary.fromJson(Map<String, dynamic> j) => MorningSummary(
    done: _strs(j['done']),
    broken: _strs(j['broken']),
    today: _strs(j['today']),
    alone: _strs(j['alone']),
  );

  final List<String> done;
  final List<String> broken;
  final List<String> today;
  final List<String> alone;

  bool get isEmpty => done.isEmpty && broken.isEmpty && today.isEmpty && alone.isEmpty;
}

class GodAdvice {
  const GodAdvice({
    required this.id,
    required this.kind,
    required this.title,
    required this.text,
    required this.actions,
    required this.status,
    this.summary,
  });

  static GodAdvice? fromJson(Object? o) {
    final j = _map(o);
    final id = _s(j['id']);
    if (id == null) return null;
    return GodAdvice(
      id: id,
      kind: _s(j['kind']) ?? 'change',
      title: _s(j['title']) ?? '',
      text: _s(j['text']) ?? '',
      actions: [
        for (final a in (j['actions'] is List ? j['actions'] as List : const []))
          if (a is Map<String, dynamic>) AdviceAction.fromJson(a),
      ],
      status: _s(j['status']) ?? 'open',
      summary: j['summary'] is Map<String, dynamic>
          ? MorningSummary.fromJson(j['summary'] as Map<String, dynamic>)
          : null,
    );
  }

  final String id;
  final String kind;
  final String title;
  final String text;
  final List<AdviceAction> actions;
  final String status;
  final MorningSummary? summary;
}

/// «Oggi»: the day's summary and the open advices.
class GodToday {
  const GodToday({this.summary, this.advices = const []});

  factory GodToday.fromJson(Object? o) {
    final j = _map(o);
    return GodToday(
      summary: GodAdvice.fromJson(j['summary']),
      advices: [
        for (final a in (j['advices'] is List ? j['advices'] as List : const []))
          ?GodAdvice.fromJson(a),
      ],
    );
  }

  final GodAdvice? summary;
  final List<GodAdvice> advices;
}

/// Where answering an advice leads: a `topic`, a `request`, an `invite`, or nowhere.
class AdviceAnswer {
  const AdviceAnswer({this.open, this.topicId, this.requestId, this.text, this.actedId});

  factory AdviceAnswer.fromJson(Object? o) {
    final j = _map(o);
    final open = _map(j['open']);
    return AdviceAnswer(
      open: _s(open['kind']),
      topicId: _s(open['topicId']),
      requestId: _s(open['requestId']),
      text: _s(open['text']),
      actedId: _s(j['actedId']),
    );
  }

  final String? open;
  final String? topicId;
  final String? requestId;
  final String? text;
  final String? actedId;
}

/// The seven kinds God may follow.
const godFollowKinds = [
  'topics',
  'agents',
  'requests',
  'automations',
  'calendar',
  'mail',
  'updates',
];
const _allOn = {
  'topics': true,
  'agents': true,
  'requests': true,
  'automations': true,
  'calendar': true,
  'mail': true,
  'updates': true,
};

class GodSettings {
  const GodSettings({
    this.on = true,
    this.maxPerDay = 3,
    this.morningAt = '09:00',
    this.model,
    this.dailyCapUsd = 0.2,
    this.follow = _allOn,
    this.personal = true,
  });

  factory GodSettings.fromJson(Object? o) {
    final j = _map(o);
    final f = _map(j['follow']);
    return GodSettings(
      on: j['on'] != false,
      maxPerDay: j['maxPerDay'] is num ? _i(j['maxPerDay']).clamp(0, 5) : 3,
      morningAt: _s(j['morningAt']) ?? '09:00',
      model: AgentModel.fromJson(j['model']),
      dailyCapUsd: j['dailyCapUsd'] is num ? _d(j['dailyCapUsd']) : 0.2,
      follow: {for (final k in godFollowKinds) k: f[k] != false},
      personal: j['personal'] != false,
    );
  }

  final bool on;
  final int maxPerDay;
  final String morningAt;
  final AgentModel? model;
  final double dailyCapUsd;
  final Map<String, bool> follow;

  /// Messages that are not about work, born of the memory (p3.17.0).
  final bool personal;

  GodSettings copyWith({
    bool? on,
    int? maxPerDay,
    String? morningAt,
    AgentModel? model,
    bool clearModel = false,
    double? dailyCapUsd,
    Map<String, bool>? follow,
    bool? personal,
  }) => GodSettings(
    on: on ?? this.on,
    maxPerDay: maxPerDay ?? this.maxPerDay,
    morningAt: morningAt ?? this.morningAt,
    model: clearModel ? null : (model ?? this.model),
    dailyCapUsd: dailyCapUsd ?? this.dailyCapUsd,
    follow: follow ?? this.follow,
    personal: personal ?? this.personal,
  );

  Map<String, Object?> toJson() => {
    'on': on,
    'maxPerDay': maxPerDay,
    'morningAt': morningAt,
    'model': model == null ? null : {'provider': model!.provider, 'model': model!.model},
    'dailyCapUsd': dailyCapUsd,
    'follow': follow,
    'personal': personal,
  };
}

class GodStats {
  const GodStats({
    this.contactsToday = 0,
    this.maxPerDay = 3,
    this.accepted = 0,
    this.dismissed = 0,
    this.ignored = 0,
    this.spendTodayUsd = 0,
    this.spendMonthUsd = 0,
    this.model,
  });

  factory GodStats.fromJson(Object? o) {
    final j = _map(o);
    return GodStats(
      contactsToday: _i(j['contactsToday']),
      maxPerDay: j['maxPerDay'] is num ? _i(j['maxPerDay']) : 3,
      accepted: _i(j['accepted']),
      dismissed: _i(j['dismissed']),
      ignored: _i(j['ignored']),
      spendTodayUsd: _d(j['spendTodayUsd']),
      spendMonthUsd: _d(j['spendMonthUsd']),
      model: _s(j['model']),
    );
  }

  final int contactsToday;
  final int maxPerDay;
  final int accepted;
  final int dismissed;
  final int ignored;
  final double spendTodayUsd;
  final double spendMonthUsd;
  final String? model;
}
