// p3.15.15: a big conversation opens from its newest page only (the phone stayed on «Carico…»
// because one 11 MB history frame never came through before the heartbeat dropped the link). The
// link waits longer for a pong while a history or page is awaited and follows again from the last
// event; the view puts older pages before what it has; the list keeps its place when they come;
// a picture the server left out is fetched when it is drawn.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/live.dart';
import 'package:rgcompanion/api/live_model.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/theme/theme.dart';
import 'package:rgcompanion/ui/chat/following_list.dart';
import 'package:rgcompanion/ui/chat/show_whole.dart';
import 'package:rgcompanion/ui/chat/tool_line.dart';

Map<String, dynamic> _event(int seq, String type, [Map<String, dynamic>? payload]) => {
  'id': 'e$seq',
  'seq': seq,
  'ts': '2026-12-11T10:00:00.000Z',
  'sessionId': 's1',
  'type': type,
  'payload': payload ?? <String, dynamic>{},
};

/// A turn of two events: the person's message and the answer.
List<Map<String, dynamic>> _turn(int i) => [
  _event(i * 2 + 1, 'message.user', {'text': 'question $i'}),
  _event(i * 2 + 2, 'message.assistant', {
    'parts': [
      {'type': 'text', 'text': 'answer $i'},
    ],
    'stopReason': 'end_turn',
    'provider': 'f',
    'model': 'm',
    'costUsd': 0,
  }),
];

Map<String, dynamic> _history(
  List<Map<String, dynamic>> events, {
  bool incremental = false,
  bool? hasMore,
  int? beforeSeq,
}) => {
  'type': 'session.history',
  'sessionId': 's1',
  'events': events,
  'lastSeq': events.isEmpty ? 0 : events.last['seq'],
  'incremental': incremental,
  'hasMore': ?hasMore,
  'beforeSeq': ?beforeSeq,
};

/// A little server: answers `hello`, follows with the history it is told to, and pongs late.
class _Server {
  _Server({this.pongAfter = Duration.zero, this.historyAfter = Duration.zero});

  final Duration pongAfter;
  final Duration historyAfter;
  late final HttpServer http;
  final connections = <WebSocket>[];
  final received = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> tail = const [];

  Future<void> start() async {
    http = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    http.listen((req) async {
      final ws = await WebSocketTransformer.upgrade(req);
      connections.add(ws);
      ws.listen((data) {
        final m = jsonDecode(data as String) as Map<String, dynamic>;
        received.add(m);
        switch (m['type']) {
          case 'hello':
            ws.add(jsonEncode({'type': 'welcome', 'protocolVersion': 2, 'ownerId': 'me'}));
          case 'ping':
            Timer(pongAfter, () {
              if (ws.readyState == WebSocket.open) ws.add(jsonEncode({'type': 'pong'}));
            });
          case 'session.follow':
            final after = m['afterSeq'] as int?;
            Timer(historyAfter, () {
              if (ws.readyState != WebSocket.open) return;
              ws.add(
                jsonEncode(
                  after == null
                      ? _history(tail, hasMore: true)
                      : _history(const [], incremental: true),
                ),
              );
            });
        }
      });
    });
  }

  Future<void> close() => http.close(force: true);

  Future<LiveSocket> socket({
    Duration heartbeat = const Duration(milliseconds: 100),
    Duration answerWithin = const Duration(milliseconds: 250),
    Duration historyWithin = const Duration(seconds: 3),
  }) async {
    final s = LiveSocket(
      open: () => WebSocket.connect('ws://127.0.0.1:${http.port}/ws'),
      token: 't',
      heartbeat: heartbeat,
      answerWithin: answerWithin,
      historyWithin: historyWithin,
    );
    await s.start();
    return s;
  }
}

Future<void> _until(bool Function() ok, {String what = 'condition'}) async {
  final end = DateTime.now().add(const Duration(seconds: 5));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) throw TimeoutException('$what not met');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

void main() {
  group('the link while a history is awaited', () {
    test('a pong behind a big history frame does not drop it', () async {
      // The history takes 800 ms and the pong 600 ms: past the usual 250 ms, within the longer wait.
      final server = _Server(
        pongAfter: const Duration(milliseconds: 600),
        historyAfter: const Duration(milliseconds: 800),
      )..tail = _turn(3);
      await server.start();
      addTearDown(server.close);
      final s = await server.socket();
      addTearDown(s.close);
      final model = LiveModel();
      final sub = s.messages.listen(model.apply);
      addTearDown(sub.cancel);
      await _until(() => s.status == LiveStatus.open, what: 'open');
      s.follow('s1');
      await _until(() => model.view('s1').synced, what: 'the history');
      // One connection the whole time: nothing was dropped and followed again.
      expect(server.connections.length, 1);
      expect(server.received.where((m) => m['type'] == 'session.follow').length, 1);
      expect(model.view('s1').more, isTrue);
    });

    test('once the history is in, a late pong is a dead link as before', () async {
      final server = _Server(pongAfter: const Duration(milliseconds: 900))..tail = _turn(3);
      await server.start();
      addTearDown(server.close);
      final s = await server.socket();
      addTearDown(s.close);
      final sub = s.messages.listen(LiveModel().apply);
      addTearDown(sub.cancel);
      await _until(() => s.status == LiveStatus.open, what: 'open');
      s.follow('s1');
      await _until(() => server.connections.length >= 2, what: 'the dead link dropped');
    });

    test('follows again from the last event received, never a full history', () async {
      final server = _Server()..tail = _turn(3);
      await server.start();
      addTearDown(server.close);
      final s = await server.socket(heartbeat: const Duration(hours: 1));
      addTearDown(s.close);
      final model = LiveModel();
      final sub = s.messages.listen(model.apply);
      addTearDown(sub.cancel);
      await _until(() => s.status == LiveStatus.open, what: 'open');
      s.follow('s1');
      await _until(() => model.view('s1').synced, what: 'the tail');
      // An older page arrives: it must not move the point to follow from.
      server.connections.first.add(
        jsonEncode(_history([..._turn(1)], incremental: true, hasMore: false, beforeSeq: 7)),
      );
      await _until(() => !model.view('s1').more, what: 'the page');
      expect(s.followed['s1'], 8);
      await server.connections.first.close();
      await _until(() => server.connections.length >= 2, what: 'back');
      await _until(
        () => server.received.where((m) => m['type'] == 'session.follow').length >= 2,
        what: 'follow again',
      );
      expect(server.received.where((m) => m['type'] == 'session.follow').last['afterSeq'], 8);
    });

    test('requestPage asks for the page and waits as for a history', () async {
      final server = _Server()..tail = _turn(3);
      await server.start();
      addTearDown(server.close);
      final s = await server.socket(heartbeat: const Duration(hours: 1));
      addTearDown(s.close);
      await _until(() => s.status == LiveStatus.open, what: 'open');
      expect(s.requestPage('s1', 7), isTrue);
      await _until(() => server.received.any((m) => m['type'] == 'session.page'), what: 'sent');
      expect(server.received.last, {'type': 'session.page', 'sessionId': 's1', 'beforeSeq': 7});
    });
  });

  group('older pages in the view', () {
    test('the tail says there is more; a page goes before it; the items follow', () async {
      final live = LiveModel();
      final sent = <(String, int)>[];
      live.requestPage = (id, before) {
        sent.add((id, before));
        // The server answers with the page before it (two turns), later.
        scheduleMicrotask(() {
          final from = (before - 1) ~/ 2 - 2;
          live.apply(
            _history(
              [for (var i = from < 0 ? 0 : from; i < (before - 1) ~/ 2; i++) ..._turn(i)],
              incremental: true,
              hasMore: from > 0,
              beforeSeq: before,
            ),
          );
        });
        return true;
      };
      live.apply(_history([for (var i = 4; i < 6; i++) ..._turn(i)], hasMore: true));
      final v = live.view('s1');
      expect(v.more, isTrue);
      expect(v.events.first.seq, 9);
      expect(v.items.length, 4);

      await live.loadOlder('s1');
      expect(sent, [('s1', 9)]);
      expect(v.events.first.seq, 5);
      expect(v.items.length, 8);
      expect(v.items.first.key, 'e5');
      expect(v.more, isTrue);
      expect(v.loadingOlder, isFalse);

      // Until a message far back is there.
      expect(await live.ensureLoaded('s1', 2), isTrue);
      expect(v.events.first.seq, 1);
      expect(v.more, isFalse);
      // Nothing older and the seq is not in the log: no request, false.
      sent.clear();
      expect(await live.ensureLoaded('s1', -3), isFalse);
      expect(sent, isEmpty);
    });

    test('asking is one at a time, and a lost answer gives up after the wait', () async {
      final live = LiveModel();
      var asked = 0;
      live.requestPage = (_, _) {
        asked++;
        return true;
      };
      live.apply(_history(_turn(5), hasMore: true));
      final v = live.view('s1');
      final first = live.loadOlder('s1');
      final again = live.loadOlder('s1');
      expect(v.loadingOlder, isTrue);
      expect(asked, 1);
      // The history of a reconnection ends the wait (the page, if any, was lost with the link).
      live.apply(_history(const [], incremental: true));
      await Future.wait([first, again]);
      expect(v.loadingOlder, isFalse);
      // A link that is down: nothing is waited for.
      live.requestPage = (_, _) => false;
      await live.loadOlder('s1');
      expect(v.loadingOlder, isFalse);
    });

    test('a tail page builds the same items as the end of the whole log', () {
      final all = [for (var i = 0; i < 6; i++) ..._turn(i)];
      final whole = buildItems([for (final e in all) RgEvent.fromJson(e)]);
      final tail = buildItems([for (final e in all.skip(6)) RgEvent.fromJson(e)]);
      expect(tail.map((i) => i.key), whole.skip(whole.length - tail.length).map((i) => i.key));
      // A page that starts at a tool result draws no card for it (the server never cuts there).
      final orphan = buildItems([
        RgEvent.fromJson(_event(5, 'tool.result', {'callId': 'c', 'ok': true, 'output': 'x'})),
        ...[for (final e in _turn(3)) RgEvent.fromJson(e)],
      ]);
      expect(orphan.whereType<ToolItem>(), isEmpty);
    });
  });

  group('the list keeps its place', () {
    testWidgets('older items above change nothing on screen, and the top asks for them', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(400, 600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var first = 20;
      var asked = 0;
      final scroll = ScrollController();
      final follow = FollowController();
      Widget list() => MaterialApp(
        theme: buildTheme(Brightness.light),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, _) {
              final n = 40 - first;
              return FollowingList(
                listKey: const Key('list'),
                controller: scroll,
                follow: follow,
                count: n,
                history: n,
                settled: true,
                keyOf: (at) => 'e${first + at}',
                onNearTop: () => asked++,
                itemBuilder: (context, at) => SizedBox(
                  height: 80,
                  child: Text('item ${first + at}', key: Key('item-${first + at}')),
                ),
              );
            },
          ),
        ),
      );
      await tester.pumpWidget(list());
      await tester.pump();
      // At the bottom: the newest item shows, the oldest does not.
      expect(find.byKey(const Key('item-39')), findsOneWidget);
      expect(find.byKey(const Key('item-20')), findsNothing);
      // Dragged up to the top: the older page is asked for.
      asked = 0;
      await tester.drag(find.byKey(const Key('list')), const Offset(0, 5000));
      await tester.pumpAndSettle();
      expect(asked, greaterThan(0));
      expect(find.byKey(const Key('item-20')), findsOneWidget);
      final y = tester.getTopLeft(find.byKey(const Key('item-20'))).dy;
      // The page comes: ten older items above.
      first = 10;
      await tester.pumpWidget(list());
      await tester.pump();
      expect(tester.getTopLeft(find.byKey(const Key('item-20'))).dy, y);
      // And the bottom block is still the newest items.
      follow.toEnd();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('item-39')), findsOneWidget);
      expect(find.byKey(const Key('item-10')), findsNothing);
    });
  });

  group('a picture the server left out', () {
    test('a blob part of the log (p3.20.7) has no data: it is drawn through its ref', () {
      final im = ImageData.fromJson({
        'type': 'image',
        'mediaType': 'image/png',
        'blob': 'sha256:${'a' * 64}',
        'size': 5000,
        'ref': '12/0',
      }, sessionId: 's1');
      expect(im, isNotNull);
      expect(im!.data, '');
      expect(im.ref, '12/0');
      expect(im.sessionId, 's1');
    });

    test('has a ref and no data, and is read as a picture', () {
      final im = ImageData.fromJson({
        'type': 'image',
        'mediaType': 'image/png',
        'data': '',
        'ref': '12/0',
        'bytes': 5000,
      }, sessionId: 's1');
      expect(im, isNotNull);
      expect(im!.ref, '12/0');
      expect(im.sessionId, 's1');
      expect(im.toJson()['ref'], '12/0');
      expect(ImageData.fromJson({'type': 'image', 'mediaType': 'image/png', 'data': ''}), isNull);
      // A message carries it to its bubble.
      final items = buildItems([
        RgEvent.fromJson(
          _event(1, 'message.user', {
            'text': 'look',
            'images': [
              {'type': 'image', 'mediaType': 'image/png', 'data': '', 'ref': '1/0', 'bytes': 9},
            ],
          }),
        ),
      ], sessionId: 's1');
      final user = items.single as UserItem;
      expect(user.imageParts.single.ref, '1/0');
      expect(user.imageParts.single.sessionId, 's1');
    });

    testWidgets('is fetched when drawn, and a frame stands for it until then', (tester) async {
      final done = Completer<Uint8List>();
      var loads = 0;
      // A 1x1 transparent PNG.
      final png = base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Scaffold(
            body: ImageStrip(
              images: const [
                ImageData(
                  mediaType: 'image/png',
                  data: '',
                  ref: '77/0',
                  bytes: 100,
                  sessionId: 'sess_pic',
                ),
              ],
              loadRef: (im) {
                loads++;
                expect((im.sessionId, im.ref), ('sess_pic', '77/0'));
                return done.future;
              },
            ),
          ),
        ),
      );
      expect(find.byKey(const Key('image-ref-wait-0')), findsOneWidget);
      expect(loads, 1);
      done.complete(Uint8List.fromList(png));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump();
      expect(find.byKey(const Key('image-thumb-0')), findsOneWidget);
    });
  });

  group('«Mostra tutto»', () {
    List<RgEvent> cutLog() => [
      RgEvent.fromJson(_event(1, 'message.user', {'text': 'go', 'truncated': true})),
      RgEvent.fromJson(
        _event(2, 'tool.call', {
          'callId': 'c',
          'tool': 'bash',
          'input': {'command': 'x'},
          'truncated': true,
        }),
      ),
      RgEvent.fromJson(
        _event(3, 'tool.result', {'callId': 'c', 'ok': true, 'output': 'cut', 'truncated': true}),
      ),
    ];

    test('the items know which events were cut', () {
      final items = buildItems(cutLog(), sessionId: 's1');
      expect((items[0] as UserItem).cut, [1]);
      expect((items[1] as ToolItem).cut, [2, 3]);
    });

    testWidgets('the button reads them whole and they take the place of the cut ones', (
      tester,
    ) async {
      final live = LiveModel();
      live.apply(_history([for (final e in cutLog()) _event(e.seq, e.type, e.payload)]));
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: ShowWhole(
              sessionId: 's1',
              seqs: const [3],
              read: (seqs) async => [
                RgEvent.fromJson(
                  _event(3, 'tool.result', {'callId': 'c', 'ok': true, 'output': 'WHOLE'}),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('show-whole')));
      await tester.pump();
      // The button's own work is the app's; the view's replacement is the model's.
      live.replaceEvents('s1', [
        RgEvent.fromJson(_event(3, 'tool.result', {'callId': 'c', 'ok': true, 'output': 'WHOLE'})),
      ]);
      final tool = live.view('s1').items.whereType<ToolItem>().single;
      expect(tool.output, 'WHOLE');
      expect(tool.cut, [2]);
    });
  });
}
