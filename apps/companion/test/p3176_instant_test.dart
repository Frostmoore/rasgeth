// 3.17.6: instant notifications on the phone. The always-open link's loop (`InboxLoop`) driven by a
// fake clock and a scripted ask: the ask goes again at once after an answer, errors back off
// 5 to 60 seconds, nothing is asked without a network, each server has its own ask, a server added
// or removed joins or leaves, stop ends it. Then the loop on the real `PushCenter` against the fake
// Rasgeth (shown once, cursor, withdrawal, dedupe with UnifiedPush), the controller's switch and
// the switch on the Notifications screen.
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/push/inbox_loop.dart';
import 'package:rgcompanion/push/instant_service.dart';
import 'package:rgcompanion/push/notice.dart';
import 'package:rgcompanion/push/push_center.dart';
import 'package:rgcompanion/push/system_notifier.dart';
import 'package:rgcompanion/screens/notifications_screen.dart';

import 'fake_server.dart';

/// A clock that moves only when told: [sleep] waits until [advance] passes it.
class FakeClock {
  DateTime now = DateTime(2026, 12, 15, 10);
  final sleeps = <Duration>[];
  final _waiting = <(DateTime, Completer<void>)>[];

  Future<void> sleep(Duration d) {
    sleeps.add(d);
    final c = Completer<void>();
    _waiting.add((now.add(d), c));
    return c.future;
  }

  void advance(Duration d) {
    now = now.add(d);
    for (final w in _waiting.toList()) {
      if (!w.$1.isAfter(now)) {
        _waiting.remove(w);
        if (!w.$2.isCompleted) w.$2.complete();
      }
    }
  }
}

Future<void> settle([int rounds = 30]) async {
  for (var i = 0; i < rounds; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

/// The ask: [script] gives the answer of each call (and how long the server held it).
class _Asks {
  _Asks(this.clock);

  final FakeClock clock;
  final calls = <String>[];
  final waits = <int>[];

  /// An unscripted ask is held for the whole wait (the clock moves) unless this is false.
  bool holdUnscripted = true;
  final script = <String, List<({InboxPoll poll, Duration held})>>{};

  Future<InboxPoll> call(String id, int wait) async {
    // A real ask takes time: the event loop turns (a loop of answers never starves it).
    await Future<void>.delayed(Duration.zero);
    if (calls.length > 400) throw StateError('the loop is spinning');
    calls.add(id);
    waits.add(wait);
    final next = script[id];
    if (next == null || next.isEmpty) {
      // Nothing scripted: the server holds the ask for the whole wait, empty.
      if (holdUnscripted) clock.advance(Duration(seconds: wait));
      return const InboxPoll(ok: true);
    }
    final a = next.removeAt(0);
    clock.advance(a.held);
    return a.poll;
  }
}

const _held = Duration(seconds: 55);
({InboxPoll poll, Duration held}) _answer(InboxPoll p, [Duration held = _held]) =>
    (poll: p, held: held);
const _bad = InboxPoll(ok: false);

void main() {
  group('the link stopped by the system (3.18.5)', () {
    test('the periodic work starts it again, only when wanted and with a server', () async {
      final prefs = MemoryAppPrefs();
      final tokens = MemoryTokenStore();
      final center = PushCenter(prefs: prefs, tokens: tokens, notifier: MemoryNotifier());
      final link = _FakeLink();
      // No server saved: nothing to start.
      expect(await reviveInstantLink(center, link: link), isFalse);
      await ServerBook(prefs)
          .put(const SavedServer(id: 'srv1', label: 'Coder', address: 'https://x', deviceId: 'd1'));
      await tokens.write('srv1', 'rgd_1');
      await prefs.set('locale', 'it');
      expect(await reviveInstantLink(center, link: link), isTrue);
      expect(link.lastText, 'Collegato a Coder');
      // Already running: left alone.
      expect(await reviveInstantLink(center, link: link), isFalse);
      expect(link.started, hasLength(1));
      // Switched off by the person: never started again.
      link.running = false;
      await prefs.set(instantPref, '0');
      expect(await reviveInstantLink(center, link: link), isFalse);
    });
  });

  group('the loop', () {
    late FakeClock clock;
    late _Asks asks;
    late List<String> ids;
    late InboxLoop loop;
    late Future<void> running;
    late StreamController<bool> net;
    bool isOnline = true;

    void begin() {
      loop = InboxLoop(
        servers: () async => ids,
        poll: asks.call,
        sleep: clock.sleep,
        now: () => clock.now,
        online: () async => isOnline,
        onlineChanges: net.stream,
      );
      running = loop.run();
    }

    setUp(() {
      clock = FakeClock();
      asks = _Asks(clock);
      ids = ['a'];
      isOnline = true;
      net = StreamController<bool>.broadcast();
    });
    tearDown(() async {
      loop.stop();
      clock.advance(const Duration(hours: 1));
      await settle();
      await net.close();
    });

    test('an answer is followed at once by the next ask, with the long wait', () async {
      asks.script['a'] = [
        _answer(const InboxPoll(ok: true, shown: 1, items: 1), const Duration(seconds: 1)),
        _answer(const InboxPoll(ok: true)),
      ];
      begin();
      await settle();
      // The notice came after 1 s; the next ask started at once; that one is held for 55 s.
      expect(asks.calls.length, greaterThanOrEqualTo(3));
      expect(asks.waits.every((w) => w == 55), isTrue);
      // No pause between the asks: the only sleeps are the loop's own rescan.
      expect(clock.sleeps.where((d) => d != InboxLoop.rescanEvery), isEmpty);
    });

    test('an error waits 5, 10, 20, 40, 60, 60 seconds, and a good answer starts over', () async {
      asks.script['a'] = [
        for (var i = 0; i < 6; i++) _answer(_bad, Duration.zero),
        _answer(const InboxPoll(ok: true, items: 1), Duration.zero),
        _answer(_bad, Duration.zero),
      ];
      begin();
      for (var i = 0; i < 8; i++) {
        await settle();
        clock.advance(const Duration(seconds: 60));
      }
      await settle();
      final pauses = clock.sleeps.where((d) => d != InboxLoop.rescanEvery).map((d) => d.inSeconds);
      expect(pauses.take(8).toList(), [5, 10, 20, 40, 60, 60, 5]);
    });

    test(
      'an empty answer that came back at once (a server that does not hold it) is not hammered',
      () async {
        asks.script['a'] = [_answer(const InboxPoll(ok: true), const Duration(milliseconds: 100))];
        begin();
        await settle();
        expect(clock.sleeps.where((d) => d == InboxLoop.notHeldPause), hasLength(1));
        final before = asks.calls.length;
        clock.advance(InboxLoop.notHeldPause);
        await settle();
        expect(asks.calls.length, greaterThan(before));
      },
    );

    test('with no network nothing is asked; it resumes when the network returns', () async {
      isOnline = false;
      begin();
      await settle();
      expect(asks.calls, isEmpty);
      isOnline = true;
      net.add(true);
      await settle();
      expect(asks.calls, isNotEmpty);
    });

    test('the network coming back cuts a backoff short', () async {
      asks.script['a'] = [_answer(_bad, Duration.zero), _answer(_bad, Duration.zero)];
      begin();
      await settle();
      final n = asks.calls.length;
      expect(n, 1);
      net.add(true);
      await settle(5);
      expect(asks.calls.length, greaterThan(n));
    });

    test('each server has its own ask: one that fails never delays the other', () async {
      ids = ['a', 'b'];
      asks.holdUnscripted = false;
      asks.script['a'] = [for (var i = 0; i < 5; i++) _answer(_bad, Duration.zero)];
      asks.script['b'] = [
        for (var i = 0; i < 8; i++) _answer(const InboxPoll(ok: true, items: 1), Duration.zero),
      ];
      begin();
      await settle();
      expect(asks.calls.where((c) => c == 'b').length, greaterThanOrEqualTo(2));
      expect(asks.calls.where((c) => c == 'a').length, 1);
    });

    test('a server added later joins, one removed leaves', () async {
      begin();
      await settle();
      expect(asks.calls.toSet(), {'a'});
      ids = ['b'];
      clock.advance(InboxLoop.rescanEvery);
      await settle();
      // The old ask finishes its hold and does not come back; the new one runs.
      expect(asks.calls.contains('b'), isTrue);
      final a = asks.calls.where((c) => c == 'a').length;
      clock.advance(const Duration(minutes: 5));
      await settle();
      expect(asks.calls.where((c) => c == 'a').length, a);
    });

    test('stop ends the loop', () async {
      begin();
      await settle();
      loop.stop();
      clock.advance(const Duration(hours: 1));
      await running.timeout(const Duration(seconds: 5));
      expect(loop.stopped, isTrue);
      final n = asks.calls.length;
      await settle();
      expect(asks.calls.length, n);
    });

    test('a failing server list keeps the servers it knew', () async {
      var fail = false;
      loop = InboxLoop(
        servers: () async => fail ? throw StateError('no') : ids,
        poll: asks.call,
        sleep: clock.sleep,
        now: () => clock.now,
      );
      running = loop.run();
      await settle();
      fail = true;
      clock.advance(InboxLoop.rescanEvery);
      await settle();
      final n = asks.calls.length;
      clock.advance(const Duration(minutes: 3));
      await settle();
      expect(asks.calls.length, greaterThan(n));
    });
  });

  group('the loop on the real center, against the fake Rasgeth', () {
    late FakeRedGiant fake;
    late MemoryNotifier shown;
    late MemoryAppPrefs prefs;
    late MemoryTokenStore tokens;
    late PushCenter center;

    setUp(() async {
      HttpOverrides.global = null;
      fake = await FakeRedGiant.start();
      fake.tokens.add('rgd_1');
      fake.noticeSettingsNow = {
        ...fake.noticeSettingsNow,
        'quiet': {'on': false, 'from': '21:00', 'to': '09:00'},
      };
      shown = MemoryNotifier();
      prefs = MemoryAppPrefs();
      tokens = MemoryTokenStore();
      await ServerBook(
        prefs,
      ).put(SavedServer(id: 'srv1', label: 'Casa', address: fake.base.toString(), deviceId: 'd1'));
      await tokens.write('srv1', 'rgd_1');
      center = PushCenter(prefs: prefs, tokens: tokens, notifier: shown);
    });
    tearDown(() => fake.close());

    test('a notice is shown once and the cursor moves on; a withdrawal takes it away', () async {
      fake.queueNotice({'id': 'nudge:1', 'kind': 'nudge', 'title': 'God', 'body': 'Buongiorno'});
      final first = await center.pollInboxWait('srv1', waitSeconds: 55);
      expect(first.ok, isTrue);
      expect(first.shown, 1);
      expect(shown.shown.values.single.title, 'God');
      expect(fake.inboxAsks, [0]);
      // Asked again from the cursor: nothing new, nothing shown twice.
      final again = await center.pollInboxWait('srv1', waitSeconds: 55);
      expect(again.ok, isTrue);
      expect(again.items, 0);
      expect(fake.inboxAsks, [0, 1]);
      expect(shown.shown, hasLength(1));
      // The request that was shown is withdrawn.
      fake.queueNotice({'id': 'req:r1', 'kind': 'request', 'title': 'Permesso', 'body': 'ls'});
      await center.pollInboxWait('srv1', waitSeconds: 55);
      expect(shown.shown, hasLength(2));
      fake.queueNotice({
        'id': 'req:r1',
        'kind': 'request',
        'closed': {'via': 'la pagina'},
      });
      await center.pollInboxWait('srv1', waitSeconds: 55);
      expect(shown.shown, hasLength(1));
      expect(shown.cancelled, isNotEmpty);
    });

    test('what UnifiedPush showed first is not shown again', () async {
      final n = PushNotice.fromJson({
        'v': 1,
        'id': 'msg:m',
        'kind': 'message',
        'server': 'Casa',
        'title': 'Chat',
        'body': 'Ciao',
      })!;
      await center.markShown('srv1', n);
      fake.queueNotice({'id': 'msg:m', 'kind': 'message', 'title': 'Chat', 'body': 'Ciao'});
      final r = await center.pollInboxWait('srv1', waitSeconds: 55);
      expect(r.ok, isTrue);
      expect(r.shown, 0);
      expect(shown.shown, isEmpty);
    });

    test('a server that cannot be reached is not ok (the loop backs off)', () async {
      await tokens.delete('srv1');
      expect((await center.pollInboxWait('srv1', waitSeconds: 55)).ok, isFalse);
      await tokens.write('srv1', 'wrong');
      expect((await center.pollInboxWait('srv1', waitSeconds: 55)).ok, isFalse);
    });

    test('the loop shows what comes on every saved server, and stops on a switch off', () async {
      final other = await FakeRedGiant.start();
      addTearDown(other.close);
      other.tokens.add('rgd_2');
      other.noticeSettingsNow = {...fake.noticeSettingsNow};
      await ServerBook(prefs).put(
        SavedServer(id: 'srv2', label: 'Ufficio', address: other.base.toString(), deviceId: 'd2'),
      );
      await tokens.write('srv2', 'rgd_2');
      fake.queueNotice({'id': 'task:1', 'kind': 'task', 'title': 'Finito', 'body': 'a'});
      other.queueNotice({'id': 'task:2', 'kind': 'task', 'title': 'Finito', 'body': 'b'});
      var on = true;
      final loop = InboxLoop(
        servers: () async => [
          if (on)
            for (final s in await ServerBook(prefs).load()) s.id,
        ],
        poll: (id, wait) => center.pollInboxWait(id, waitSeconds: wait),
        sleep: (d) => Future<void>.delayed(const Duration(milliseconds: 5)),
      );
      final running = loop.run();
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(shown.shown.length, 2);
      // Switched off: the loop is stopped as the service does on its destroy.
      on = false;
      loop.stop();
      await running.timeout(const Duration(seconds: 5));
      final asks = fake.inboxAsks.length;
      fake.queueNotice({'id': 'task:3', 'kind': 'task', 'title': 'Finito', 'body': 'c'});
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(fake.inboxAsks.length, asks);
      expect(shown.shown.length, 2);
    });
  });

  group('the switch', () {
    late FakeRedGiant server;
    late MemoryNotifier notes;
    late _FakeLink link;

    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      notes = MemoryNotifier();
      link = _FakeLink();
    });
    tearDown(() => server.close());

    Future<AppController> start(WidgetTester tester) async {
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.android,
              liveEnabled: false,
              notifier: notes,
              instantLink: link,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() async {
        await app.startSystems();
        await app.connect(server.base.toString(), 'secret');
        await app.takeLaunch();
      });
      return app;
    }

    testWidgets('on by default: the link starts once there is a server and the right to notify', (
      tester,
    ) async {
      final app = await start(tester);
      expect(app.instantSupported, isTrue);
      expect(app.instantNotices, isTrue);
      expect(link.started, isNotEmpty);
      expect(link.running, isTrue);
      expect(link.lastText, contains('Collegato a'));
      // The battery: asked once, in our own window, never again.
      expect(app.takeBatteryAsk(), isTrue);
      expect(app.takeBatteryAsk(), isFalse);
      await tester.runAsync(app.syncInstantLink);
      expect(app.takeBatteryAsk(), isFalse);
    });

    testWidgets('without the right to notify it does not start', (tester) async {
      notes.permission = false;
      await start(tester);
      expect(link.started, isEmpty);
      expect(link.running, isFalse);
    });

    testWidgets('without the right it says so, and «switch them on» asks again (3.17.7)', (
      tester,
    ) async {
      notes.permission = false;
      final app = await start(tester);
      expect(app.instantBlocked, isTrue);
      // Still refused: only Android's settings can do it, and the line says that.
      await tester.runAsync(app.fixInstantPermission);
      expect(app.instantRefused, isTrue);
      expect(link.running, isFalse);
      // The person allows it: the link starts and the warning goes.
      notes.permission = true;
      await tester.runAsync(app.fixInstantPermission);
      expect(app.instantBlocked, isFalse);
      expect(app.instantRefused, isFalse);
      expect(link.running, isTrue);
    });

    testWidgets('later starts show our window, and «Non chiedere più» stops it (3.17.7)', (
      tester,
    ) async {
      notes.permission = false;
      final app = await start(tester);
      // The first start asked the system itself: no window of ours yet.
      expect(app.takePermissionAsk(), isFalse);
      // Next start, still off: our window is due, once.
      await tester.runAsync(app.takeLaunch);
      expect(app.takePermissionAsk(), isTrue);
      expect(app.takePermissionAsk(), isFalse);
      // «Non chiedere più»: never again, the settings keep saying it.
      await tester.runAsync(app.neverAskPermission);
      await tester.runAsync(app.takeLaunch);
      expect(app.takePermissionAsk(), isFalse);
      expect(app.instantBlocked, isTrue);
    });

    testWidgets('the switch on Tu › Notifiche stops and starts it, and is kept', (tester) async {
      final app = await start(tester);
      tester.view.physicalSize = const Size(1290, 2700);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
        await tester.pump();
      }
      final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
      nav.push(MaterialPageRoute<void>(builder: (_) => const NotificationsScreen()));
      for (var i = 0; i < 8; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
        await tester.pump();
      }
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('notices-instant')));
      expect(find.text('Notifiche istantanee (collegamento sempre aperto)'), findsOneWidget);
      expect(find.textContaining('piccola icona fissa'), findsOneWidget);
      await tester.tap(find.byKey(const Key('notice-row-instant')));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pumpAndSettle();
      expect(app.instantNotices, isFalse);
      expect(link.running, isFalse);
      expect(await tester.runAsync(() => app.prefs.get(instantPref)), '0');
      await tester.tap(find.byKey(const Key('notice-row-instant')));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pumpAndSettle();
      expect(app.instantNotices, isTrue);
      expect(link.running, isTrue);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('where there is no such link (a computer) the row is not there', (tester) async {
      final app = AppController(
        tokens: MemoryTokenStore(),
        prefs: MemoryAppPrefs(),
        platform: DevicePlatform.linux,
        liveEnabled: false,
        notifier: notes,
      )..reduceMotion = true;
      expect(app.instantSupported, isFalse);
      await tester.runAsync(app.syncInstantLink);
    });
  });
}

class _FakeLink implements InstantLink {
  final started = <String>[];
  String? lastText;
  bool running = false;
  bool restricted = true;

  @override
  bool get supported => true;

  @override
  Future<bool> get isRunning async => running;

  @override
  Future<void> start({required String text, required AppLocalizations l}) async {
    started.add(text);
    lastText = text;
    running = true;
  }

  @override
  Future<void> stop() async => running = false;

  @override
  Future<bool> batteryRestricted() async => restricted;

  @override
  Future<void> askBatteryExemption() async => restricted = false;
}
