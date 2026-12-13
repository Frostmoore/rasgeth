// What the live connection keeps up to date (G40.7): the conversations' rows and views, the
// requests waiting for the person and the counters «For you» and «In progress». [apply] takes one
// server message, as the page's state.ts does; it is pure enough to test without a socket.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../settings/automations/automation_types.dart' show AutomationNotice;
import 'conversation.dart';
import 'topics.dart' show GodNudge;
import 'turn_queue.dart';
import 'types.dart';

/// One model request seen live (the page's `ModelCall` in state.ts): when it started, how far the
/// prompt was read (local engines report it with `prefill`), when the first word came and how much
/// has been written since.
class ModelCall {
  ModelCall(this.since);

  final DateTime since;
  PrefillProgress? prefill;
  DateTime? firstToken;
  int chars = 0;

  /// What the latest `delta` was: `text` or `thinking`.
  String? writing;
}

/// The reading of the context as the engine reports it (`prefill`: total, cached, processed, ms).
class PrefillProgress {
  const PrefillProgress({
    required this.total,
    required this.cached,
    required this.processed,
    required this.ms,
  });

  final int total;
  final int cached;
  final int processed;
  final int ms;
}

/// A message sent while the agent works (the page's `pending`): shown in line at once, with
/// «togli» (`session.unqueue` with its `clientId`), until the log has it.
class QueuedMessage {
  const QueuedMessage({required this.clientId, required this.text, required this.match});

  final String clientId;

  /// What the bubble shows (the person's words, without the attachments' text).
  final String text;

  /// The text as sent: the log's `message.user` with the same text takes it out of the line.
  final String match;
}

/// The agent is at work and nothing on screen says so (3.12.8, the page's `quietWork`): no model call under way, no
/// answer streaming, no summary, no picture being made and no tool card of its own still turning. Then a quiet line
/// says it works, since its last step, and the tool under way when its card shows nothing. Questions and pictures made
/// by the model itself are checked by the caller.
({DateTime since, String? tool})? quietWork(SessionView v, List<ChatItem> items) {
  if (!v.running || v.call != null || v.compacting || v.drawing != null) return null;
  if (v.liveText.isNotEmpty || v.liveThinking.isNotEmpty) return null;
  final last = items.isEmpty ? null : items.last;
  if (last is ToolItem && last.ok == null && !last.lost) return null;
  final lastEvent = v.events.isEmpty ? null : v.events.last;
  final since = DateTime.tryParse(lastEvent?.ts ?? '') ?? DateTime.now();
  final done = {
    for (final e in v.events)
      if (e.type == 'tool.result' && e.payload?['callId'] is String) e.payload!['callId'] as String,
  };
  String? tool;
  for (final e in v.events.reversed) {
    final id = e.payload?['callId'];
    if (e.type == 'tool.call' && id is String && !done.contains(id)) {
      tool = e.payload?['tool'] as String?;
      break;
    }
  }
  return (since: since, tool: tool);
}

/// A followed conversation: its stored events, what is streaming, whether it runs.
class SessionView extends ChangeNotifier {
  SessionView(this.sessionId, {DateTime Function()? now}) : _now = now ?? DateTime.now;

  final DateTime Function() _now;

  final String sessionId;
  final List<RgEvent> events = [];
  String liveText = '';
  String liveThinking = '';
  bool running = false;
  bool synced = false;
  String? stopReason;

  /// Older events than the first one are on the server (p3.15.15, history in pages).
  bool more = false;

  /// The page of older events is being asked for.
  bool loadingOlder = false;
  Completer<void>? _olderDone;

  /// The model call under way (the page's `v.call`): from the turn's start, and again after the
  /// tools' results or a person's message, until the model's message is stored.
  ModelCall? call;

  /// A summary is being made while the person waits (`session.compacting`).
  bool compacting = false;

  /// generate_image's picture as it forms (`image.progress`, the page's `drawing`): how far, and
  /// the last preview (base64 PNG). Gone with the tool's result or a new history.
  ({int percent, String? preview})? drawing;

  bool get calling => call != null;

  void _newCall() => call = ModelCall(_now());

  /// Bumped whenever [events] change in place (a new history, «Cancella per sempre»).
  int _version = 0;
  Object? _storedKey;
  List<ChatItem> _stored = const [];

  /// The stored history's items, built again only when the events change (3.12.8: built from
  /// every event three times for each piece of streamed text, scrolling stuttered while an
  /// agent wrote). The same item objects come back until then, so their bubbles are kept.
  List<ChatItem> get storedItems {
    final key = (_version, events.length, events.isEmpty ? -1 : events.last.seq);
    if (key != _storedKey) {
      _stored = List.unmodifiable(buildItems(events, sessionId: sessionId));
      _storedKey = key;
    }
    return _stored;
  }

  /// The history, then the answer being written (as `buildItems` with the live text).
  List<ChatItem> get items {
    final stored = storedItems;
    if (liveText.isEmpty && liveThinking.isEmpty) return stored;
    return [...stored, AssistantItem(text: liveText, thinking: liveThinking, ts: '', live: true)];
  }

  /// [events] were changed in place: the items are built again.
  void eventsChanged() => _version++;

  /// An older page (p3.15.15): its events go before the first one the view has.
  void prepend(List<RgEvent> older) {
    final first = events.isEmpty ? null : events.first.seq;
    final fresh = [
      for (final e in older)
        if (first == null || e.seq < first) e,
    ];
    if (fresh.isEmpty) return;
    events.insertAll(0, fresh);
    eventsChanged();
  }

  /// Messages waiting in line (sent while it works).
  final List<QueuedMessage> queued = [];

  void queue(QueuedMessage m) {
    queued.add(m);
    notifyListeners();
  }

  void unqueue(String clientId) {
    queued.removeWhere((q) => q.clientId == clientId);
    notifyListeners();
  }

  /// In a model call that has not written text yet (or is reasoning): the mascot «thinks».
  bool get thinking => running && calling && liveText.isEmpty;

  void _add(RgEvent e) {
    if (events.isNotEmpty && e.seq <= events.last.seq) return;
    events.add(e);
    if (e.type == 'message.user' && queued.isNotEmpty) {
      final said = (e.payload?['text'] as String? ?? '').trim();
      final at = queued.indexWhere((q) => q.match.trim() == said);
      if (at >= 0) queued.removeAt(at);
    }
    if (e.type == 'tool.result') drawing = null;
    // A tool runs (2026-11-19: an engine's own picture comes without a model message first): no
    // model call is under way until its result.
    if (e.type == 'tool.call') call = null;
    if (e.type == 'message.assistant') {
      liveText = '';
      liveThinking = '';
      call = null;
    }
    if ((e.type == 'tool.result' || e.type == 'message.user') && running) _newCall();
  }

  void changed() => notifyListeners();

  void _olderIs({required bool done}) {
    loadingOlder = !done;
    final c = _olderDone;
    if (done && c != null && !c.isCompleted) c.complete();
    if (done) _olderDone = null;
  }

  /// «Cancella per sempre» (3.9.8): these events lose their words here at once, as in the log.
  void erase(Iterable<int> seqs) {
    final gone = seqs.toSet();
    for (var i = 0; i < events.length; i++) {
      final e = events[i];
      if (gone.contains(e.seq)) {
        events[i] = RgEvent(seq: e.seq, ts: e.ts, type: e.type, sessionId: e.sessionId);
      }
    }
    eventsChanged();
    notifyListeners();
  }
}

/// An agent showed something in the Canvas, live (the page's `canvasEvent`, G42.2): a file or an
/// agent's port to open (or, [keep], to bring forward as it is: the agent moving in it).
class CanvasShown {
  const CanvasShown({
    required this.sessionId,
    required this.seq,
    required this.title,
    required this.target,
    this.keep = false,
  });

  final String sessionId;
  final int seq;
  final String title;

  /// `{kind: file, scope, path}` or `{kind: port, agentId, port, path?}`.
  final Map<String, dynamic> target;
  final bool keep;
}

/// The agents' shared browser as the app watches it (G42.3, the page's Screen.tsx): the latest
/// frame (`browser.frame`, JPEG), who has control and where it is (`browser.state`).
class BrowserView extends ChangeNotifier {
  Uint8List? frame;
  int width = 0;
  int height = 0;

  /// agents or person.
  String control = 'agents';
  String url = '';

  /// The assistant being taught a task now, if any.
  String? teaching;

  /// The server has no browser (no Docker): `error` with `unavailable` while watching.
  bool unavailable = false;
  bool watching = false;

  bool get mine => control == 'person';

  void apply(Map<String, dynamic> m) {
    switch (m['type']) {
      case 'browser.frame':
        try {
          frame = base64Decode(m['data'] as String? ?? '');
        } on FormatException {
          return;
        }
        width = (m['width'] as num?)?.toInt() ?? width;
        height = (m['height'] as num?)?.toInt() ?? height;
      case 'browser.state':
        control = m['control'] == 'person' ? 'person' : 'agents';
        url = m['url'] as String? ?? '';
        teaching = m['teaching'] as String?;
      case 'error' when watching && m['code'] == 'unavailable':
        unavailable = true;
      default:
        return;
    }
    notifyListeners();
  }

  void reset() {
    frame = null;
    unavailable = false;
    control = 'agents';
    url = '';
    teaching = null;
  }
}

/// One Android emulator or phone as a screen watches it (3.11 phase 2, the page's
/// `DeviceScreenState`): the latest frame (`device.frame`, JPEG) and its state (`device.state`).
class DeviceView {
  Uint8List? frame;
  int width = 0;
  int height = 0;

  /// off | starting | on | unauthorized | offline.
  String state = 'starting';

  /// agents or person.
  String control = 'agents';

  /// Why it cannot be shown, in the server's words.
  String? error;

  /// `touches`: several taps changed nothing, so «Repair touches» is offered (3.12.2).
  String? hint;

  bool get mine => control == 'person';
  bool get wide => frame != null && width > height;
}

/// Every device watched, by id (`avd:<name>` or adb's serial).
class DeviceViews extends ChangeNotifier {
  final _all = <String, DeviceView>{};

  /// The devices a screen watches now (watched again after a drop).
  final watched = <String>{};

  DeviceView of(String id) => _all.putIfAbsent(id, DeviceView.new);

  void apply(Map<String, dynamic> m) {
    final id = m['id'];
    if (id is! String || id.isEmpty) return;
    final d = of(id);
    switch (m['type']) {
      case 'device.frame':
        try {
          d.frame = base64Decode(m['data'] as String? ?? '');
        } on FormatException {
          return;
        }
        d.width = (m['width'] as num?)?.toInt() ?? d.width;
        d.height = (m['height'] as num?)?.toInt() ?? d.height;
      case 'device.state':
        d.state = m['state'] as String? ?? d.state;
        d.control = m['control'] == 'person' ? 'person' : 'agents';
        d.error = m['error'] as String?;
        d.hint = m['hint'] as String?;
      default:
        return;
    }
    notifyListeners();
  }

  /// A screen closed: what it showed goes (the next one starts again from «starting»).
  void forget(String id) => _all.remove(id);
}

class LiveModel extends ChangeNotifier {
  LiveModel({DateTime Function()? now}) : now = now ?? DateTime.now;

  /// How long an agent stays awake after its last answer to the person (the page's `ACTIVE_FOR_MS`).
  static const activeFor = Duration(minutes: 2);

  /// The clock (tests give a fake one).
  final DateTime Function() now;
  Timer? _asleep;
  DateTime? _asleepAt;

  /// Sends a page request on the live link (set with the socket); false when it is not open.
  bool Function(String sessionId, int beforeSeq)? requestPage;

  /// How long a page of older events is waited for before the view may ask again.
  static const olderWait = Duration(seconds: 30);

  /// Asks for the page before the oldest event of a conversation (p3.15.15) and completes once it
  /// came (or after [olderWait]). One request at a time per conversation; nothing happens when
  /// there is nothing older.
  Future<void> loadOlder(String sessionId) async {
    final v = views[sessionId];
    if (v == null) return;
    final waiting = v._olderDone;
    if (waiting != null) return waiting.future;
    if (!v.more || v.events.isEmpty) return;
    final done = v._olderDone = Completer<void>();
    v.loadingOlder = true;
    v.changed();
    if (!(requestPage?.call(sessionId, v.events.first.seq) ?? false)) {
      v._olderIs(done: true);
      v.changed();
      return;
    }
    await done.future.timeout(
      olderWait,
      onTimeout: () {
        if (identical(v._olderDone, done)) {
          v._olderIs(done: true);
          v.changed();
        }
      },
    );
  }

  /// Events read whole (p3.15.15, «Mostra tutto») take the place of the cut ones in the view.
  void replaceEvents(String sessionId, List<RgEvent> whole) {
    final v = views[sessionId];
    if (v == null || whole.isEmpty) return;
    final by = {for (final e in whole) e.seq: e};
    for (var i = 0; i < v.events.length; i++) {
      final w = by[v.events[i].seq];
      if (w != null) v.events[i] = w;
    }
    v.eventsChanged();
    v.changed();
  }

  /// Loads older pages until the event with [seq] is there (a jump to an old message); false when
  /// it never comes (the log has no such event, or the link is down).
  Future<bool> ensureLoaded(String sessionId, int seq) async {
    final v = views[sessionId];
    if (v == null) return false;
    for (var guard = 0; guard < 500; guard++) {
      if (v.events.any((e) => e.seq <= seq)) return true;
      if (!v.more) return false;
      final before = v.events.first.seq;
      await loadOlder(sessionId);
      if (v.events.isEmpty || v.events.first.seq == before) return false;
    }
    return false;
  }

  List<SessionRow> sessions = const [];
  List<PermissionRequest> approvals = const [];
  List<QuestionRequest> questions = const [];
  final Map<String, SessionView> views = {};

  /// The person's agents at work and the line of turns waiting for a place (3.8.10).
  TurnQueue turns = TurnQueue.empty;

  /// What agents show in the Canvas while the person watches (G42.2): once per event, never when
  /// the log replays. The conversation on screen opens its Canvas with it, as the page does.
  final _canvasShown = StreamController<CanvasShown>.broadcast();
  Stream<CanvasShown> get canvasShown => _canvasShown.stream;
  final _canvasSeen = <String>{};

  /// A `canvas.show` or `canvas.act` seen live (the page's `canvasEvent`): the followed copy and
  /// the owner-wide one (`canvas.open`) may both come; the first one counts.
  void _canvasEvent(String sid, Map<String, dynamic> e) {
    final type = e['type'];
    if (type != 'canvas.show' && type != 'canvas.act') return;
    final p = e['payload'];
    if (p is! Map<String, dynamic> || p['target'] is! Map<String, dynamic>) return;
    final key = '$sid:${e['seq']}';
    if (!_canvasSeen.add(key)) return;
    if (_canvasSeen.length > 500) _canvasSeen.remove(_canvasSeen.first);
    _canvasShown.add(
      CanvasShown(
        sessionId: sid,
        seq: (e['seq'] as num?)?.toInt() ?? 0,
        title: p['title'] is String ? p['title'] as String : '',
        target: p['target'] as Map<String, dynamic>,
        keep: type == 'canvas.act',
      ),
    );
  }

  /// Group chats changed (`room.changed`): the number goes up, [lastRoom] says which.
  final roomsChanged = ValueNotifier<int>(0);
  String? lastRoom;

  /// A board changed (`board.changed`): the number goes up, [lastThread] says which thread.
  final boardChanged = ValueNotifier<int>(0);
  String? lastThread;

  /// An automation was edited or one of its runs started or ended (`automations.changed`, G42.9):
  /// the number goes up, Settings › Automations reads its list again.
  final automationsChanged = ValueNotifier<int>(0);

  /// 3.12: the person's rules changed (`rules.changed`): saved, switched, acted, a stop put or
  /// lifted, a magic rule's proposal. Settings › Rules reads them again at once.
  final rulesChanged = ValueNotifier<int>(0);

  /// G42.17: the history of changes moved (`platform.changed`): Settings › Platform reads it again.
  final platformChanged = ValueNotifier<int>(0);

  /// 3.12: God's topics changed (`topics.changed`, `session.routed`): «Oggi» reads them again.
  final topicsChanged = ValueNotifier<int>(0);

  /// The latest nudge of God that reached the app (3.12.1).
  final nudge = ValueNotifier<GodNudge?>(null);

  /// A new or changed advice of God (p3.16.0): «Oggi» and the counters load again.
  final godAdvice = ValueNotifier<int>(0);

  /// The server's own error on the live link (`error`, 3.10, G42.17b): what the page shows as its
  /// `lastError`; the app shows it once as a notice. The browser's `unavailable` is not one.
  final serverError = ValueNotifier<String?>(null);

  /// The automations' messages for the person (`automation.notice`, `notify.to: [web]`), newest
  /// first, the latest 50 (the page's bell keeps the same).
  List<AutomationNotice> notices = const [];

  /// «Dismiss» on one of [notices].
  void dismissNotice(String runId) {
    notices = notices.where((n) => n.runId != runId).toList();
    notifyListeners();
  }

  /// The shared browser, while a screen watches it.
  final browser = BrowserView();

  /// The devices (emulators, phones) while a screen watches them (3.11 phase 2).
  final devices = DeviceViews();

  /// Where the last answered request was decided (`via`), for the person to see.
  String? lastClosedVia;

  /// How each request closed while the app watched (p3.8.9): the answer and where it was given,
  /// for a request's screen still open in this window («You already answered from the page:
  /// allowed»). The latest 100.
  final Map<String, ({String decision, String? via})> closedRequests = {};

  /// A conversation the app did not list: the caller reloads the rows.
  VoidCallback? onUnknownSession;

  /// The server said the owner's agents, projects or conversation rows changed elsewhere
  /// (`lists.changed`, p3.8.9: another page or device, God, an automation): the caller reads
  /// those lists again. Also called with `agents` for an agent the app does not know yet.
  void Function(Set<String> lists)? onListsChanged;

  /// Whether the app knows this agent (the caller's team); null: never asked.
  bool Function(String agentId)? knowsAgent;

  /// A turn ended (`session.state` not running): the header's spending is read again.
  VoidCallback? onTurnEnded;

  int get forYou => approvals.length + questions.length;

  /// What «For you» counts: the requests and the automations' messages (G42.9, the page's `waiting`).
  int get waiting => forYou + notices.length;
  int get inProgress => sessions.where((s) => s.running && !s.archived).length;

  List<PersonRequest> get requests =>
      [...approvals, ...questions]..sort((a, b) => a.createdAt.compareTo(b.createdAt));

  SessionView view(String sessionId) =>
      views.putIfAbsent(sessionId, () => SessionView(sessionId, now: now));

  void setSessions(List<SessionRow> rows, {bool fresh = false}) {
    // A conversation the socket said runs keeps running until it says otherwise; [fresh] rows
    // (read after the link came back: the socket may have missed the end) are taken as they are.
    final live = fresh ? const <String, bool>{} : {for (final s in sessions) s.id: s.running};
    sessions = [for (final r in rows) live[r.id] == true && !r.running ? r.withRunning(true) : r];
    notifyListeners();
  }

  /// Something set from outside (the line after «Passa avanti»): the screens draw again.
  void changed() => notifyListeners();

  void setApprovals(List<PermissionRequest> list) {
    approvals = list;
    notifyListeners();
  }

  void clear() {
    sessions = const [];
    approvals = const [];
    questions = const [];
    turns = TurnQueue.empty;
    for (final v in views.values) {
      v.dispose();
    }
    views.clear();
    notifyListeners();
  }

  /// One message from `/ws`.
  void apply(Map<String, dynamic> m) {
    final type = m['type'];
    final sid = m['sessionId'] is String ? m['sessionId'] as String : null;
    switch (type) {
      // A new link (the first or after a drop): the server sends every waiting request again right
      // after it, so the ones answered meanwhile elsewhere go; a followed conversation's
      // `session.state` comes again too (the rows are read again by the caller, [setSessions]).
      case 'welcome':
        approvals = const [];
        questions = const [];
        for (final v in views.values) {
          if (v.running) {
            v.running = false;
            v.call = null;
            v.compacting = false;
            v.liveText = '';
            v.liveThinking = '';
            v.changed();
          }
        }
      case 'permission.request':
        final r = PermissionRequest.fromJson(_map(m['request']));
        approvals = [...approvals.where((a) => a.requestId != r.requestId), r];
      case 'permission.closed':
        approvals = approvals.where((a) => a.requestId != m['requestId']).toList();
        lastClosedVia = m['via'] as String?;
        final id = m['requestId'];
        if (id is String) {
          closedRequests.remove(id);
          closedRequests[id] = (
            decision: m['decision'] == 'allow' ? 'allow' : 'deny',
            via: m['via'] as String?,
          );
          while (closedRequests.length > 100) {
            closedRequests.remove(closedRequests.keys.first);
          }
        }
      case 'question.request':
        final q = QuestionRequest.fromJson(_map(m['request']));
        questions = [...questions.where((a) => a.requestId != q.requestId), q];
        if (!sessions.any((s) => s.id == q.sessionId)) onUnknownSession?.call();
      case 'room.changed':
        lastRoom = m['roomId'] as String?;
        roomsChanged.value++;
        return;
      case 'board.changed':
        lastThread = m['threadId'] as String?;
        boardChanged.value++;
        return;
      case 'automations.changed':
        automationsChanged.value++;
        return;
      case 'rules.changed':
        rulesChanged.value++;
        return;
      case 'platform.changed':
        platformChanged.value++;
        return;
      case 'topics.changed' || 'session.routed':
        topicsChanged.value++;
        return;
      // God's friendly nudge (3.12.1): a notification, never a request.
      case 'god.nudge':
        final n = GodNudge.fromJson(m['nudge']);
        if (n != null && nudge.value?.id != n.id) nudge.value = n;
        return;
      case 'god.advice':
        godAdvice.value++;
        return;
      case 'automation.notice':
        final n = AutomationNotice.fromWire(m);
        if (n == null || notices.any((x) => x.runId == n.runId)) return;
        notices = [n, ...notices].take(50).toList();
      case 'error' when m['code'] != 'unavailable':
        final text = m['message'];
        if (text is String && text.trim().isNotEmpty) serverError.value = text.trim();
        return;
      case 'browser.frame' || 'browser.state' || 'error':
        browser.apply(m);
        return;
      case 'device.frame' || 'device.state':
        devices.apply(m);
        return;
      case 'turns.queue':
        turns = TurnQueue.fromJson(m);
      case 'question.closed':
        questions = questions.where((a) => a.requestId != m['requestId']).toList();
        lastClosedVia = m['via'] as String?;
      case 'lists.changed':
        final lists = {...(m['lists'] as List? ?? const []).whereType<String>()};
        if (lists.isNotEmpty) onListsChanged?.call(lists);
        return;
      case 'session.activity':
        final running = m['state'] == 'running';
        if (sid == null) break;
        if (!sessions.any((s) => s.id == sid)) onUnknownSession?.call();
        // An agent made after the team was read (God's, from the page): the team again.
        final agent = m['agentId'];
        if (agent is String && knowsAgent?.call(agent) == false) onListsChanged?.call({'agents'});
        final replied = m['repliedAt'] is String ? m['repliedAt'] as String : null;
        sessions = [
          for (final s in sessions) s.id == sid ? s.copy(running: running, repliedAt: replied) : s,
        ];
        final v = views[sid];
        if (v != null) {
          if (running && !v.running) v._newCall();
          v.running = running;
        }
      case 'session.history':
        if (sid == null) break;
        final v = view(sid);
        final rows = [
          for (final e in (m['events'] as List? ?? const []).whereType<Map<String, dynamic>>())
            RgEvent.fromJson(e),
        ];
        // An older page (p3.15.15), asked for with `session.page`: before what the view has, and
        // nothing else changes (it is not the state of the conversation).
        if (m['beforeSeq'] != null) {
          v.prepend(rows);
          v.more = m['hasMore'] == true;
          v._olderIs(done: true);
          v.changed();
          break;
        }
        if (m['incremental'] != true) {
          v.events.clear();
          v.eventsChanged();
          // A tail page says whether older events remain (p3.15.15).
          v.more = m['hasMore'] == true;
        }
        // As the page: a history (after a reconnection too) ends a picture forming.
        v.drawing = null;
        for (final e in rows) {
          v._add(e);
        }
        v.synced = true;
        v._olderIs(done: true);
        v.changed();
      case 'event':
        if (sid == null) break;
        final v = view(sid);
        // Shown while the person watches: the Canvas opens by itself (not when the log replays).
        if (v.synced && !v.events.any((e) => e.seq == (m['event'] as Map?)?['seq'])) {
          _canvasEvent(sid, _map(m['event']));
        }
        v._add(RgEvent.fromJson(_map(m['event'])));
        v.changed();
      // An agent showed something from a conversation the app does not follow (the server sends
      // it to every connection of the person): the Canvas opens all the same.
      case 'canvas.open':
        if (sid != null) _canvasEvent(sid, _map(m['event']));
      case 'image.progress':
        if (sid == null) break;
        final v = view(sid);
        final preview = m['preview'] is String ? m['preview'] as String : null;
        v.drawing = (
          percent: (m['percent'] as num?)?.round().clamp(0, 100) ?? 0,
          preview: preview ?? v.drawing?.preview,
        );
        v.changed();
      case 'delta':
        if (sid == null) break;
        final v = view(sid);
        final text = m['text'] is String ? m['text'] as String : '';
        final c = v.call ?? ModelCall(now());
        final wasThinking = v.thinking;
        final wasWriting = c.writing;
        c.firstToken ??= now();
        c.chars += text.length;
        c.writing = m['kind'] == 'thinking' ? 'thinking' : 'text';
        v.call = c;
        if (m['kind'] == 'thinking') {
          v.liveThinking += text;
        } else {
          v.liveText += text;
        }
        v.changed();
        // 3.12.8: a piece of text is news for its conversation only (it listens to its view);
        // the rest of the app (mascots, lists) hears when what the agent does changes.
        if (v.thinking == wasThinking && c.writing == wasWriting) return;
      case 'prefill':
        if (sid == null) break;
        final v = view(sid);
        int n(String k) => (m[k] as num?)?.round() ?? 0;
        (v.call ??= ModelCall(now())).prefill = PrefillProgress(
          total: n('total'),
          cached: n('cached'),
          processed: n('processed'),
          ms: n('ms'),
        );
        v.changed();
      case 'session.compacting':
        if (sid == null) break;
        final v = view(sid);
        v.compacting = m['busy'] == true;
        v.changed();
      case 'session.state':
        if (sid == null) break;
        final v = view(sid);
        final running = m['state'] == 'running';
        // As the page: a turn that starts running starts a new call, idle ends it
        // (a `session.state` running again for the same turn, as after a follow, keeps it).
        if (running) {
          if (!v.running || v.call == null) v._newCall();
        } else {
          v.call = null;
          v.compacting = false;
        }
        v.running = running;
        v.stopReason = m['stopReason'] as String?;
        if (!v.running) {
          v.liveText = '';
          v.liveThinking = '';
        }
        sessions = [for (final s in sessions) s.id == sid ? s.withRunning(v.running) : s];
        v.changed();
        if (!running) onTurnEnded?.call();
      default:
        return;
    }
    notifyListeners();
  }

  /// What an agent's mascot shows: the page's `agentMascotState` (packages/web/src/mascot-state.ts).
  MascotState mascotStateOf(String agentId) {
    if (approvals.any((r) => r.agentId == agentId) || questions.any((q) => q.agentId == agentId)) {
      return MascotState.wait;
    }
    final rows = sessions.where((r) => r.agentId == agentId && !r.archived).toList();
    final running = rows.where((r) => r.running);
    if (running.isNotEmpty) {
      final thinking = running.any((r) => views[r.id]?.thinking ?? false);
      return thinking ? MascotState.think : MascotState.work;
    }
    if (rows.isEmpty) return MascotState.idle;
    rows.sort((a, b) => b.when.compareTo(a.when));
    final events = views[rows.first.id]?.events;
    final last = events == null || events.isEmpty ? null : events.last;
    if (last != null && blockingEvents.contains(last.type)) return MascotState.error;
    // Awake for two minutes after answering the person.
    DateTime? replied;
    for (final r in rows) {
      final t = r.repliedAt == null ? null : DateTime.tryParse(r.repliedAt!);
      if (t != null && (replied == null || t.isAfter(replied))) replied = t;
    }
    if (replied != null) {
      final t = now();
      final until = replied.add(activeFor);
      if (t.isBefore(until) && t.isAfter(replied.subtract(const Duration(minutes: 1)))) {
        _fallAsleepAt(until);
        return MascotState.active;
      }
    }
    return MascotState.idle;
  }

  /// Tells the mascots when the first awake one falls asleep again.
  void _fallAsleepAt(DateTime at) {
    if (_asleepAt != null && !at.isBefore(_asleepAt!) && (_asleep?.isActive ?? false)) return;
    _asleep?.cancel();
    _asleepAt = at;
    _asleep = Timer(at.difference(now()) + const Duration(milliseconds: 50), () {
      _asleepAt = null;
      notifyListeners();
    });
  }

  @override
  void dispose() {
    _asleep?.cancel();
    super.dispose();
  }
}

Map<String, dynamic> _map(Object? o) => o is Map<String, dynamic> ? o : const {};
