// P.1 (3.16): notices that reach the person with the app closed. The pure rule of the inbox
// (`planInbox`: notices after the cursor, what was already shown, the person's choices and the
// clock become notifications to show and to withdraw), the quiet hours as the protocol's table,
// the inbox asked against the fake server (dedupe with UnifiedPush, cursor, withdrawal), the
// periodic work's wake and the computer's ask while the window is hidden.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/push/inbox.dart';
import 'package:rgcompanion/push/inbox_work.dart';
import 'package:rgcompanion/push/notice.dart';
import 'package:rgcompanion/push/push_center.dart';
import 'package:rgcompanion/push/system_notifier.dart';

import 'fake_server.dart';

PushNotice _n(String id, {String kind = 'message', Map<String, Object?> more = const {}}) =>
    PushNotice.fromJson({
      'v': 1,
      'id': id,
      'kind': kind,
      'server': 'Casa',
      'title': 'Titolo $id',
      'body': 'Testo $id',
      ...more,
    })!;

InboxItem _i(int cursor, PushNotice n, {DateTime? at}) =>
    InboxItem(cursor: cursor, at: at, notice: n);

InboxPage _page(List<InboxItem> items, {NoticeSettings settings = const NoticeSettings()}) =>
    InboxPage(items: items, cursor: 0, settings: settings);

final _noon = DateTime(2026, 12, 13, 12, 0);
const _plain = NoticeSettings(quietOn: false);

void main() {
  group('the quiet hours and the switches, as the protocol\'s table', () {
    const s = NoticeSettings(); // 21:00-09:00
    final rows = <(String, int, bool)>[
      ('noon', 12 * 60, false),
      ('08:59', 8 * 60 + 59, true),
      ('09:00', 9 * 60, false),
      ('20:59', 20 * 60 + 59, false),
      ('21:00', 21 * 60, true),
      ('midnight', 0, true),
    ];
    for (final (name, minute, quiet) in rows) {
      test('quiet at $name: $quiet', () => expect(s.quietAt(minute), quiet));
    }
    test('an interval inside the day, an empty one, and off', () {
      const day = NoticeSettings(quietFrom: '13:00', quietTo: '15:00');
      expect(day.quietAt(14 * 60), isTrue);
      expect(day.quietAt(12 * 60), isFalse);
      expect(const NoticeSettings(quietFrom: '10:00', quietTo: '10:00').quietAt(10 * 60), isFalse);
      expect(const NoticeSettings(quietOn: false).quietAt(23 * 60), isFalse);
    });
    test('what is allowed', () {
      final night = DateTime(2026, 12, 13, 23, 0);
      expect(s.allows(_n('a'), night), isFalse);
      expect(s.allows(_n('a'), _noon), isTrue);
      // A truly dangerous request, a test and a withdrawal break the quiet hours.
      expect(s.allows(_n('r', kind: 'request', more: {'critical': true}), night), isTrue);
      // The very hour a reminder asked for (P.6) breaks the quiet hours; an ordinary nudge does not.
      expect(s.allows(_n('x', kind: 'nudge', more: {'explicit': true}), night), isTrue);
      expect(s.allows(_n('y', kind: 'nudge'), night), isFalse);
      expect(s.allows(_n('t', kind: 'test'), night), isTrue);
      expect(s.allows(_n('r', kind: 'request', more: {'closed': {}}), night), isTrue);
      // The switches: each kind has its own; a test has none.
      const off = NoticeSettings(requests: false, tasks: false, messages: false, advice: false);
      for (final k in ['request', 'question', 'task', 'automation', 'message', 'nudge']) {
        expect(off.allows(_n('x', kind: k), _noon), isFalse, reason: k);
      }
      expect(off.allows(_n('x', kind: 'test'), _noon), isTrue);
      // Even a critical request is switched off with its switch; a withdrawal still goes.
      expect(off.allows(_n('c', kind: 'request', more: {'critical': true}), _noon), isFalse);
      expect(off.allows(_n('c', kind: 'request', more: {'closed': {}}), _noon), isTrue);
    });
  });

  group('planInbox', () {
    InboxPlan plan(
      List<InboxItem> items, {
      InboxState before = const InboxState(),
      NoticeSettings settings = _plain,
      DateTime? now,
    }) => planInbox(
      page: _page(items, settings: settings),
      before: before,
      serverId: 'srv1',
      now: now ?? _noon,
    );

    test('shows what is new and moves the cursor', () {
      final p = plan([_i(3, _n('a')), _i(4, _n('b'))]);
      expect(p.plans.whereType<ShowNotification>().map((x) => x.title), ['Titolo a', 'Titolo b']);
      expect(p.state.cursor, 4);
      expect(p.state.shown, hasLength(2));
    });

    test('never goes back: an empty answer keeps the cursor', () {
      final p = plan(const [], before: const InboxState(cursor: 9));
      expect(p.plans, isEmpty);
      expect(p.state.cursor, 9);
    });

    test('a notice already shown (by UnifiedPush) is not shown again', () {
      final a = _n('req:1', kind: 'request', more: {'requestId': '1'});
      final before = const InboxState().withShown(a);
      final p = plan([_i(1, a), _i(2, _n('b'))], before: before);
      expect(p.plans.whereType<ShowNotification>().map((x) => x.title), ['Titolo b']);
      expect(p.state.cursor, 2);
    });

    test('the same id with other words is a new notification', () {
      final first = _n('msg:s1');
      final again = PushNotice.fromJson({
        'v': 1,
        'id': 'msg:s1',
        'kind': 'message',
        'title': 'Titolo msg:s1',
        'body': 'Un\'altra risposta',
      })!;
      final before = const InboxState().withShown(first);
      final p = plan([_i(5, again)], before: before);
      expect(p.plans.whereType<ShowNotification>(), hasLength(1));
      // The same id and the same id plan: the system replaces the old one.
      expect(p.plans.single.id, notificationIdOf('srv1', 'msg:s1'));
    });

    test('a withdrawal in the same batch cancels the show; a later one withdraws', () {
      final req = _n('req:9', kind: 'request', more: {'requestId': '9'});
      final closed = _n('req:9', kind: 'request', more: {'requestId': '9', 'closed': {}});
      final both = plan([_i(1, req), _i(2, closed)]);
      expect(both.plans.whereType<ShowNotification>(), isEmpty);
      expect(both.plans.whereType<WithdrawNotification>(), hasLength(1));
      // Shown at an earlier wake: the withdrawal takes it away, and may show again later.
      final earlier = plan([_i(1, req)]);
      final later = plan([_i(2, closed)], before: earlier.state);
      expect(later.plans.single, isA<WithdrawNotification>());
      expect(later.plans.single.id, notificationIdOf('srv1', 'req:9'));
      expect(later.state.shown, isEmpty);
    });

    test(
      'the switches hold notices back (the cursor still moves); the quiet hours are the server\'s',
      () {
        // The server holds what falls in the quiet hours and releases it when they end: what it
        // hands over is shown, even when the device asks at night (queued at 20:55, fetched at 21:10).
        final night = DateTime(2026, 12, 13, 22, 0);
        final p = plan([_i(1, _n('a'))], settings: const NoticeSettings(), now: night);
        expect(p.plans, hasLength(1));
        expect(p.state.cursor, 1);
        final off = plan([
          _i(1, _n('a', kind: 'nudge')),
        ], settings: const NoticeSettings(advice: false));
        expect(off.plans, isEmpty);
      },
    );

    test('a very old notice is not shown (a device that was off for days)', () {
      final p = plan([_i(1, _n('a'), at: _noon.subtract(const Duration(days: 3)))]);
      expect(p.plans, isEmpty);
      expect(p.state.cursor, 1);
    });

    test('a nudge carries its words for the tap, with no topic when it has none', () {
      final p = plan([_i(1, _n('nudge:d1-greeting', kind: 'nudge'))]);
      final shown = p.plans.single as ShowNotification;
      final tap = NoticeTap.fromPayload(shown.payload)!;
      expect(tap.kind, NoticeKind.nudge);
      expect(tap.sessionId, isNull);
      expect(tap.text, 'Testo nudge:d1-greeting');
      expect(shown.channel, NoticeChannel.updates);
    });

    test('the shown list is capped', () {
      var st = const InboxState();
      for (var i = 0; i < 260; i++) {
        st = st.withShown(_n('n$i'));
      }
      expect(st.shown.length, 200);
      expect(st.shown.last, fingerprintOf(_n('n259')));
    });
  });

  group('the inbox against the server', () {
    late FakeRedGiant fake;
    late MemoryAppPrefs prefs;
    late MemoryTokenStore tokens;
    late MemoryNotifier shown;
    late PushCenter center;

    setUp(() async {
      HttpOverrides.global = null;
      fake = await FakeRedGiant.start();
      fake.tokens.add('rgd_1');
      prefs = MemoryAppPrefs();
      tokens = MemoryTokenStore();
      shown = MemoryNotifier();
      await ServerBook(
        prefs,
      ).put(SavedServer(id: 'srv1', label: 'Casa', address: fake.base.toString(), deviceId: 'd1'));
      await tokens.write('srv1', 'rgd_1');
      center = PushCenter(prefs: prefs, tokens: tokens, notifier: shown);
    });
    tearDown(() => fake.close());

    test('shows what is new once, asks from the cursor, withdraws', () async {
      fake.noticeSettingsNow = {
        ...fake.noticeSettingsNow,
        'quiet': {'on': false, 'from': '21:00', 'to': '09:00'},
      };
      fake.queueNotice({
        'id': 'req:1',
        'kind': 'request',
        'requestId': '1',
        'actions': ['allow', 'deny'],
      });
      fake.queueNotice({'id': 'nudge:x', 'kind': 'nudge', 'title': 'God', 'body': 'Ciao'});
      expect(await center.pollInbox('srv1'), 2);
      expect(shown.shown.values.map((s) => s.title), containsAll(['t', 'God']));
      final req = shown.shown[notificationIdOf('srv1', 'req:1')]!;
      expect(req.answers, [QuickAnswer.allow, QuickAnswer.deny]);
      // Again: nothing new, asked from the cursor.
      expect(await center.pollInbox('srv1'), 0);
      expect(fake.inboxAsks, [0, 2]);
      // The request was answered elsewhere: its withdrawal takes the notification away.
      fake.queueNotice({'id': 'req:1', 'kind': 'request', 'requestId': '1', 'closed': {}});
      await center.pollInbox('srv1');
      expect(shown.shown.containsKey(notificationIdOf('srv1', 'req:1')), isFalse);
      expect(shown.cancelled, contains(notificationIdOf('srv1', 'req:1')));
      // The cursor and the shown list are kept across wakes (another PushCenter, same prefs).
      final other = PushCenter(prefs: prefs, tokens: tokens, notifier: MemoryNotifier());
      expect((await other.inboxState('srv1')).cursor, 3);
    });

    test('a notice UnifiedPush showed first is not shown again by the inbox', () async {
      fake.noticeSettingsNow = {
        ...fake.noticeSettingsNow,
        'quiet': {'on': false, 'from': '21:00', 'to': '09:00'},
      };
      final n = _n('task:t1', kind: 'task');
      await center.markShown('srv1', n);
      fake.queueNotice({
        'id': 'task:t1',
        'kind': 'task',
        'title': 'Titolo task:t1',
        'body': 'Testo task:t1',
      });
      fake.queueNotice({'id': 'task:t2', 'kind': 'task'});
      expect(await center.pollInbox('srv1'), 1);
      expect(shown.shown.length, 1);
    });

    test(
      'what the server hands over at night is shown (the quiet hours are the server\'s)',
      () async {
        fake.queueNotice({'id': 'nudge:y', 'kind': 'nudge'});
        final night = DateTime(2026, 12, 13, 23, 30);
        expect(await center.pollInbox('srv1', now: night), 1);
        expect(shown.shown.length, 1);
      },
    );

    test(
      'a server that cannot be reached, or without a token, shows nothing and never throws',
      () async {
        await tokens.delete('srv1');
        expect(await center.pollInbox('srv1'), 0);
        await tokens.write('srv1', 'wrong');
        expect(await center.pollInbox('srv1'), 0);
        expect(await center.pollInbox('nobody'), 0);
      },
    );

    test('the periodic work wakes every saved server', () async {
      fake.noticeSettingsNow = {
        ...fake.noticeSettingsNow,
        'quiet': {'on': false, 'from': '21:00', 'to': '09:00'},
      };
      fake.queueNotice({'id': 'msg:a', 'kind': 'message'});
      expect(await center.pollAll(), 1);
      expect(inboxWorkName, 'rg.inbox');
      expect(inboxEvery, const Duration(minutes: 15));
    });
  });

  group('in the app', () {
    late FakeRedGiant fake;
    late MemoryNotifier shown;

    setUp(() async {
      HttpOverrides.global = null;
      fake = await FakeRedGiant.start();
      fake.tokens.add('rgd_1');
      shown = MemoryNotifier();
    });
    tearDown(() => fake.close());

    test(
      'startSystems schedules the periodic work; a computer asks while its window is hidden',
      () async {
        final scheduler = _CountingScheduler();
        final prefs = MemoryAppPrefs();
        final tokens = MemoryTokenStore();
        await ServerBook(prefs).put(
          SavedServer(id: 'srv1', label: 'Casa', address: fake.base.toString(), deviceId: 'd1'),
        );
        await tokens.write('srv1', 'rgd_1');
        fake.noticeSettingsNow = {
          ...fake.noticeSettingsNow,
          'quiet': {'on': false, 'from': '21:00', 'to': '09:00'},
        };
        fake.queueNotice({'id': 'task:z', 'kind': 'task'});
        final app = AppController(
          prefs: prefs,
          tokens: tokens,
          notifier: shown,
          platform: DevicePlatform.linux,
          liveEnabled: false,
          inboxScheduler: scheduler,
          inboxEvery: const Duration(milliseconds: 40),
        );
        addTearDown(app.dispose);
        await app.startSystems();
        expect(scheduler.ensured, 1);
        // The window is behind others: the timer asks and shows, once.
        app.setForeground(false);
        await Future<void>.delayed(const Duration(milliseconds: 250));
        expect(shown.shown.length, 1);
        expect(fake.inboxAsks.first, 0);
      },
    );
  });
}

class _CountingScheduler implements InboxScheduler {
  int ensured = 0;

  @override
  Future<void> ensure() async => ensured++;
}
