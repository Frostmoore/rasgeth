// The inbox of notices (P.1, 3.16): the server keeps, for each device, what it would have pushed
// (`GET /api/devices/me/notices`, `notices.ts` in the protocol). The app asks for it when it wakes
// (Android's periodic work every 15 minutes, a computer's tray every 2 minutes) and shows local
// notifications, with no distributor needed. [planInbox] is the pure rule: the notices after the
// cursor, what was already shown (by a push or an earlier ask), the person's choices and the
// clock become the notifications to show and to withdraw. Tested as a table.
import 'dart:convert';

import 'notice.dart';

/// The switches of Settings › Notifications (`NoticeSettings` in the protocol).
class NoticeSettings {
  const NoticeSettings({
    this.requests = true,
    this.tasks = true,
    this.messages = true,
    this.advice = true,
    this.personal = true,
    this.quietOn = true,
    this.quietFrom = '21:00',
    this.quietTo = '09:00',
  });

  factory NoticeSettings.fromJson(Map<String, dynamic> j) {
    final q = j['quiet'];
    return NoticeSettings(
      requests: j['requests'] != false,
      tasks: j['tasks'] != false,
      messages: j['messages'] != false,
      advice: j['advice'] != false,
      personal: j['personal'] != false,
      quietOn: q is Map ? q['on'] != false : true,
      quietFrom: q is Map && _clock(q['from']) ? q['from'] as String : '21:00',
      quietTo: q is Map && _clock(q['to']) ? q['to'] as String : '09:00',
    );
  }

  static bool _clock(Object? v) => v is String && RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(v);

  final bool requests;
  final bool tasks;
  final bool messages;
  final bool advice;

  /// God's warm words that are not about work (p3.17.0).
  final bool personal;
  final bool quietOn;
  final String quietFrom;
  final String quietTo;

  Map<String, Object?> toJson() => {
    'requests': requests,
    'tasks': tasks,
    'messages': messages,
    'advice': advice,
    'personal': personal,
    'quiet': {'on': quietOn, 'from': quietFrom, 'to': quietTo},
  };

  NoticeSettings copyWith({
    bool? requests,
    bool? tasks,
    bool? messages,
    bool? advice,
    bool? personal,
    bool? quietOn,
    String? quietFrom,
    String? quietTo,
  }) => NoticeSettings(
    requests: requests ?? this.requests,
    tasks: tasks ?? this.tasks,
    messages: messages ?? this.messages,
    advice: advice ?? this.advice,
    personal: personal ?? this.personal,
    quietOn: quietOn ?? this.quietOn,
    quietFrom: quietFrom ?? this.quietFrom,
    quietTo: quietTo ?? this.quietTo,
  );

  static int _minutes(String hhmm) =>
      int.parse(hhmm.substring(0, 2)) * 60 + int.parse(hhmm.substring(3, 5));

  /// `inQuietHours` of the protocol: the local minute of the day falls in the quiet hours.
  bool quietAt(int minuteOfDay) {
    if (!quietOn) return false;
    final from = _minutes(quietFrom);
    final to = _minutes(quietTo);
    if (from == to) return false;
    return from < to
        ? minuteOfDay >= from && minuteOfDay < to
        : minuteOfDay >= from || minuteOfDay < to;
  }

  /// `noticeAllowed` of the protocol: a withdrawal and a test always go, a truly dangerous
  /// request and the very hour a reminder was asked for break the quiet hours, the rest follows the switches and the hours.
  bool allows(PushNotice n, DateTime local) {
    if (!switchedOn(n)) return false;
    if (n.closed || n.kind == NoticeKind.test || n.critical || n.explicit) return true;
    return !quietAt(local.hour * 60 + local.minute);
  }

  /// What an inbox notice needs to be shown: its kind is on. The quiet hours are the server's
  /// to keep (it holds what falls in them and releases it when they end), so a notice queued at
  /// 20:55 and fetched at 21:10 is still shown.
  bool switchedOn(PushNotice n) {
    if (n.closed) return true;
    final on = switch (n.kind) {
      NoticeKind.request || NoticeKind.question => requests,
      NoticeKind.task || NoticeKind.automation => tasks,
      NoticeKind.message => messages,
      NoticeKind.nudge => n.contact == 'personal' ? personal : advice,
      NoticeKind.test => true,
    };
    return on;
  }
}

/// One notice of the inbox.
class InboxItem {
  const InboxItem({required this.cursor, required this.at, required this.notice});

  final int cursor;
  final DateTime? at;
  final PushNotice notice;
}

/// The answer of `GET /api/devices/me/notices`.
class InboxPage {
  const InboxPage({required this.items, required this.cursor, required this.settings});

  factory InboxPage.fromJson(Map<String, dynamic> j) {
    final items = <InboxItem>[];
    for (final e in j['notices'] is List ? j['notices'] as List : const []) {
      if (e is! Map || e['cursor'] is! num) continue;
      final n = PushNotice.fromJson(e['notice']);
      if (n == null) continue;
      items.add(
        InboxItem(
          cursor: (e['cursor'] as num).toInt(),
          at: e['at'] is String ? DateTime.tryParse(e['at'] as String) : null,
          notice: n,
        ),
      );
    }
    return InboxPage(
      items: items,
      cursor: j['cursor'] is num ? (j['cursor'] as num).toInt() : 0,
      settings: NoticeSettings.fromJson(
        j['settings'] is Map ? Map<String, dynamic>.from(j['settings'] as Map) : const {},
      ),
    );
  }

  final List<InboxItem> items;
  final int cursor;
  final NoticeSettings settings;
}

/// What this device remembers of one RedGiant's inbox: how far it read, and what it showed.
class InboxState {
  const InboxState({this.cursor = 0, this.shown = const []});

  factory InboxState.fromJson(Object? j) {
    if (j is! Map) return const InboxState();
    return InboxState(
      cursor: j['c'] is num ? (j['c'] as num).toInt() : 0,
      shown: [
        for (final f in j['s'] is List ? j['s'] as List : const [])
          if (f is String) f,
      ],
    );
  }

  final int cursor;

  /// Fingerprints ([fingerprintOf]) of the notices shown, the oldest first.
  final List<String> shown;

  Map<String, Object?> toJson() => {'c': cursor, 's': shown};

  /// This notice was shown by another way (a push): the next ask does not show it again.
  InboxState withShown(PushNotice n) => InboxState(
    cursor: cursor,
    shown: _capped([...shown.where((f) => f != fingerprintOf(n)), fingerprintOf(n)]),
  );
}

const _shownCap = 200;
List<String> _capped(List<String> l) => l.length > _shownCap ? l.sublist(l.length - _shownCap) : l;

/// A notice's identity for «already shown»: its id and its words. The same id with new words
/// (an agent's next answer in the same conversation) is a new notification.
String fingerprintOf(PushNotice n) {
  var h = 0x811c9dc5;
  for (final b in utf8.encode('${n.title}\n${n.body}')) {
    h ^= b;
    h = (h * 0x01000193) & 0xffffffff;
  }
  return '${n.id}|${h.toRadixString(16)}';
}

bool _sameId(String fingerprint, String id) => fingerprint.startsWith('$id|');

class InboxPlan {
  const InboxPlan({required this.plans, required this.state});

  /// To show and to withdraw, in order.
  final List<NotificationPlan> plans;
  final InboxState state;
}

/// Older than this when the device first reads: not shown (the person has long seen it elsewhere).
const inboxMaxAge = Duration(hours: 24);

/// The rule: what [page] (asked from [before]'s cursor) makes the device show now. [now] is the
/// device's local clock, for the quiet hours and for the age of a notice.
InboxPlan planInbox({
  required InboxPage page,
  required InboxState before,
  required String serverId,
  required DateTime now,
}) {
  final plans = <NotificationPlan>[];
  var shown = List<String>.of(before.shown);
  // A notice withdrawn later in the same batch is not worth showing at all.
  final withdrawnAt = <String, int>{
    for (final i in page.items)
      if (i.notice.closed) i.notice.id: i.cursor,
  };
  for (final i in page.items) {
    final n = i.notice;
    if (n.closed) {
      plans.add(planFor(n, serverId));
      shown = shown.where((f) => !_sameId(f, n.id)).toList();
      continue;
    }
    final gone = withdrawnAt[n.id];
    if (gone != null && gone > i.cursor) continue;
    final fp = fingerprintOf(n);
    if (shown.contains(fp)) continue;
    final at = i.at;
    if (at != null && now.difference(at) > inboxMaxAge) continue;
    if (!page.settings.switchedOn(n)) continue;
    plans.add(planFor(n, serverId));
    shown = _capped([...shown, fp]);
  }
  var cursor = before.cursor > page.cursor ? before.cursor : page.cursor;
  for (final i in page.items) {
    if (i.cursor > cursor) cursor = i.cursor;
  }
  return InboxPlan(
    plans: plans,
    state: InboxState(cursor: cursor, shown: shown),
  );
}
