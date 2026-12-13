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

/// A reply God drafted in the person's mailbox (p3.17.0, P.9): they edit it and send it themselves.
class MailDraft {
  const MailDraft({
    required this.mailId,
    required this.draftId,
    required this.to,
    required this.subject,
    required this.body,
  });

  static MailDraft? fromJson(Object? o) {
    final j = _map(o);
    final mailId = _s(j['mailId']);
    if (mailId == null) return null;
    return MailDraft(
      mailId: mailId,
      draftId: _i(j['draftId']),
      to: _s(j['to']) ?? '',
      subject: _s(j['subject']) ?? '',
      body: _s(j['body']) ?? '',
    );
  }

  final String mailId;
  final int draftId;
  final String to;
  final String subject;
  final String body;
}

/// One mail as «Apri la mail» shows it: data written by someone else, plain text.
class GodMail {
  const GodMail({
    required this.subject,
    required this.from,
    required this.date,
    required this.text,
  });

  factory GodMail.fromJson(Object? o) {
    final j = _map(o);
    return GodMail(
      subject: _s(j['subject']) ?? '',
      from: _s(j['from']) ?? '',
      date: _s(j['date']) ?? '',
      text: _s(j['text']) ?? '',
    );
  }

  final String subject;
  final String from;
  final String date;
  final String text;
}

/// A goal's progress, read from the real work (p3.17.1, P.10).
class GoalProgress {
  const GoalProgress({
    this.percent,
    this.closed = 0,
    this.open = 0,
    this.state = 'unlinked',
    this.overdue = false,
  });

  factory GoalProgress.fromJson(Object? o) {
    final j = _map(o);
    return GoalProgress(
      percent: j['percent'] is num ? _i(j['percent']).clamp(0, 100) : null,
      closed: _i(j['closed']),
      open: _i(j['open']),
      state: _s(j['state']) ?? 'unlinked',
      overdue: j['overdue'] == true,
    );
  }

  /// Closed tasks out of all the linked ones; null when there is nothing to count.
  final int? percent;
  final int closed;
  final int open;

  /// `unlinked`, `no_tasks`, `moving`, `still` or `complete`.
  final String state;
  final bool overdue;
}

/// One link of a goal: a topic, a project or a task, with its name.
class GoalLink {
  const GoalLink({required this.id, required this.label, required this.kind});

  final String id;
  final String label;

  /// `topics`, `projects` or `tasks` (the keys of the protocol's `GoalLinks`).
  final String kind;
}

/// A goal the person set (p3.17.1, P.10): a title, a due day, a rhythm, the work that carries it.
class GodGoal {
  const GodGoal({
    required this.id,
    required this.title,
    this.dueAt,
    this.rhythmLabel,
    this.links = const [],
    this.progress = const GoalProgress(),
  });

  static GodGoal? fromJson(Object? o) {
    final j = _map(o);
    final id = _s(j['id']);
    if (id == null) return null;
    final l = _map(j['links']);
    return GodGoal(
      id: id,
      title: _s(j['title']) ?? '',
      dueAt: DateTime.tryParse(_s(j['dueAt']) ?? '')?.toLocal(),
      rhythmLabel: _s(j['rhythmLabel']),
      links: [
        for (final k in const ['topics', 'projects', 'tasks'])
          for (final x in (l[k] is List ? l[k] as List : const []))
            if (x is Map<String, dynamic> && _s(x['id']) != null)
              GoalLink(id: _s(x['id'])!, label: _s(x['label']) ?? _s(x['id'])!, kind: k),
      ],
      progress: GoalProgress.fromJson(j['progress']),
    );
  }

  final String id;
  final String title;
  final DateTime? dueAt;
  final String? rhythmLabel;
  final List<GoalLink> links;
  final GoalProgress progress;

  /// The ids of the links of one kind, as the edit asks for them.
  List<String> ids(String kind) => [
    for (final x in links)
      if (x.kind == kind) x.id,
  ];
}

/// What «Fallo tu» started: God working in a topic of its own, running or just ended (P.11).
class GodDoing {
  const GodDoing({
    required this.adviceId,
    required this.title,
    required this.topicId,
    required this.state,
    this.outcome,
  });

  static GodDoing? fromJson(Object? o) {
    final j = _map(o);
    final adviceId = _s(j['adviceId']);
    final topicId = _s(j['topicId']);
    if (adviceId == null || topicId == null) return null;
    return GodDoing(
      adviceId: adviceId,
      title: _s(j['title']) ?? '',
      topicId: topicId,
      state: _s(j['state']) ?? 'running',
      outcome: _s(j['outcome']),
    );
  }

  final String adviceId;
  final String title;
  final String topicId;

  /// `running`, `done`, `failed` or `interrupted`.
  final String state;
  final String? outcome;
}

/// A folder of the mailbox the picker of «Sposta in…» offers.
class GodFolder {
  const GodFolder({required this.path, required this.name});

  final String path;
  final String name;
}

/// A reminder of the person's, waiting for its time or come and waiting for «Fatto» (p3.17.0, P.6).
class GodReminder {
  const GodReminder({
    required this.id,
    required this.text,
    required this.dueAt,
    required this.fired,
  });

  static GodReminder? fromJson(Object? o) {
    final j = _map(o);
    final id = _s(j['id']);
    if (id == null) return null;
    return GodReminder(
      id: id,
      text: _s(j['text']) ?? '',
      dueAt: DateTime.tryParse(_s(j['dueAt']) ?? '')?.toLocal(),
      fired: j['state'] == 'fired',
    );
  }

  final String id;
  final String text;
  final DateTime? dueAt;
  final bool fired;
}

/// The hour God writes at in the morning, and why (p3.17.0, P.6).
class GodHours {
  const GodHours({
    this.follow = true,
    this.chosen = '09:00',
    this.effective = '09:00',
    this.median,
    this.answers = 0,
  });

  factory GodHours.fromJson(Object? o) {
    final j = _map(o);
    return GodHours(
      follow: j['follow'] != false,
      chosen: _s(j['chosen']) ?? '09:00',
      effective: _s(j['effective']) ?? '09:00',
      median: _s(j['median']),
      answers: _i(j['answers']),
    );
  }

  final bool follow;
  final String chosen;
  final String effective;
  final String? median;
  final int answers;

  bool get moved => follow && median != null && effective != chosen;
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
    this.draft,
    this.from,
    this.chatId,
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
      draft: MailDraft.fromJson(j['draft']),
      from: _s(j['from']),
      chatId: _s(j['chatId']),
    );
  }

  final String id;
  final String kind;
  final String title;
  final String text;
  final List<AdviceAction> actions;
  final String status;
  final MorningSummary? summary;
  final MailDraft? draft;

  /// `satellite` for a personal word (13 December): its name and moon are Satellite's. Null: God.
  final String? from;

  /// The Chat conversation the person's reply started (a word of Satellite): open it, not a topic.
  final String? chatId;

  bool get fromSatellite => from == 'satellite';
}

/// What «Prova adesso» came to: a contact went out (from God or Satellite), or it stayed silent.
class GodTryResult {
  const GodTryResult({required this.sent, required this.reason, this.from});

  factory GodTryResult.fromJson(Object? o) {
    final j = _map(o);
    return GodTryResult(
      sent: j['sent'] == true,
      reason: _s(j['reason']) ?? '',
      from: _s(j['from']),
    );
  }

  final bool sent;
  final String reason;
  final String? from;
}

/// Satellite's name, the same in every language (`SATELLITE_NAME` in the protocol).
const satelliteName = 'Satellite';

/// «Oggi»: the day's summary and the open advices.
class GodToday {
  const GodToday({
    this.summary,
    this.advices = const [],
    this.reminders = const [],
    this.goals = const [],
    this.doing = const [],
  });

  factory GodToday.fromJson(Object? o) {
    final j = _map(o);
    return GodToday(
      summary: GodAdvice.fromJson(j['summary']),
      advices: [
        for (final a in (j['advices'] is List ? j['advices'] as List : const []))
          ?GodAdvice.fromJson(a),
      ],
      reminders: [
        for (final r in (j['reminders'] is List ? j['reminders'] as List : const []))
          ?GodReminder.fromJson(r),
      ],
      goals: [
        for (final g in (j['goals'] is List ? j['goals'] as List : const [])) ?GodGoal.fromJson(g),
      ],
      doing: [
        for (final g in (j['doing'] is List ? j['doing'] as List : const [])) ?GodDoing.fromJson(g),
      ],
    );
  }

  final GodAdvice? summary;
  final List<GodAdvice> advices;
  final List<GodReminder> reminders;
  final List<GodGoal> goals;
  final List<GodDoing> doing;
}

/// Where answering an advice leads: a `topic`, a `request`, a `mail`, an `invite`, a `chat`, or nowhere.
class AdviceAnswer {
  const AdviceAnswer({
    this.open,
    this.topicId,
    this.requestId,
    this.mailId,
    this.text,
    this.actedId,
    this.from,
    this.sessionId,
  });

  factory AdviceAnswer.fromJson(Object? o) {
    final j = _map(o);
    final open = _map(j['open']);
    return AdviceAnswer(
      open: _s(open['kind']),
      topicId: _s(open['topicId']),
      requestId: _s(open['requestId']),
      mailId: _s(open['mailId']),
      text: _s(open['text']),
      actedId: _s(j['actedId']),
      from: _s(open['from']),
      sessionId: _s(open['sessionId']),
    );
  }

  final String? open;
  final String? topicId;
  final String? requestId;
  final String? mailId;
  final String? text;
  final String? actedId;

  /// `satellite`: the invitation is Satellite's, and the answer is a Chat conversation.
  final String? from;

  /// A word of Satellite already answered: its Chat conversation (`open == 'chat'`).
  final String? sessionId;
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
