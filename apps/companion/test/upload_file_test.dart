// A file of any size goes up as a stream (p3.18.4): `PUT /api/files/upload` with the scope, the path
// and the size in the query, the body never kept whole, its progress reported to the bar.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/client.dart';
import 'package:rgcompanion/api/transport.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/ui/upload_bar.dart';

class _FakeTransport implements Transport {
  _FakeTransport(this.status, this.answer);

  final int status;
  final Map<String, Object?> answer;
  String? method;
  String? target;
  Map<String, String>? sentHeaders;
  int? length;
  int received = 0;
  int chunks = 0;

  @override
  TransportKind get kind => TransportKind.loopback;

  @override
  Future<ApiResponse> upload(
    String method,
    String pathAndQuery, {
    Map<String, String> headers = const {},
    required int length,
    required Stream<List<int>> body,
    void Function(int sent)? onProgress,
    Duration idle = const Duration(seconds: 60),
  }) async {
    this.method = method;
    target = pathAndQuery;
    sentHeaders = headers;
    this.length = length;
    await for (final c in body) {
      received += c.length;
      chunks++;
      onProgress?.call(received);
    }
    return ApiResponse(
      status,
      'application/json',
      Uint8List.fromList(utf8.encode(jsonEncode(answer))),
    );
  }

  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}

void main() {
  test('uploadStream: the stream goes up with scope, path and size, progress reported', () async {
    final t = _FakeTransport(200, {'path': 'a/b.bin', 'size': 6});
    final c = RedGiantClient(Uri.parse('http://127.0.0.1:1'), transport: t, token: 'rgd_x');
    final seen = <(int, int)>[];
    await c.uploadStream(
      'project:p1',
      '.attachments/2026-12-19/x b.bin',
      Stream.fromIterable([
        [1, 2, 3],
        [4, 5, 6],
      ]),
      6,
      onProgress: (s, total) => seen.add((s, total)),
    );
    expect(t.method, 'PUT');
    final u = Uri.parse(t.target!);
    expect(u.path, '/api/files/upload');
    expect(u.queryParameters, {
      'scope': 'project:p1',
      'path': '.attachments/2026-12-19/x b.bin',
      'size': '6',
    });
    expect(t.sentHeaders!['authorization'], 'Bearer rgd_x');
    expect(t.sentHeaders!['content-type'], 'application/octet-stream');
    expect(t.length, 6);
    expect(t.chunks, 2, reason: 'sent in pieces');
    expect(seen, [(3, 6), (6, 6)]);
  });

  test('uploadFile: a full disk (507) is an ApiException with the server words', () async {
    final t = _FakeTransport(507, {'error': 'Not enough space on the disk', 'code': 'disk_full'});
    final c = RedGiantClient(Uri.parse('http://127.0.0.1:1'), transport: t);
    await expectLater(
      c.uploadStream('platform', 'x', Stream.value([1]), 1),
      throwsA(
        isA<ApiException>()
            .having((e) => e.status, 'status', 507)
            .having((e) => e.code, 'code', 'disk_full')
            .having((e) => e.message, 'message', 'Not enough space on the disk'),
      ),
    );
  });

  test('a file on the disk streams from the disk', () async {
    final dir = Directory.systemTemp.createTempSync('rg-up-test');
    addTearDown(() => dir.deleteSync(recursive: true));
    final f = File('${dir.path}/big.bin')..writeAsBytesSync(Uint8List(200000));
    final t = _FakeTransport(200, {'path': 'p', 'size': 200000});
    final c = RedGiantClient(Uri.parse('http://127.0.0.1:1'), transport: t);
    await c.uploadStream('platform', 'p', f.openRead(), 200000);
    expect(t.received, 200000);
  });

  test('the tracker reports the file going, its rate and time left, and clears the bar', () async {
    var clock = DateTime.utc(2026, 12, 19);
    final states = <UploadState?>[];
    final tracker = UploadTracker(states.add, now: () => clock);
    await tracker.run(1000, (progress) async {
      clock = clock.add(const Duration(seconds: 2));
      progress(500, 1000);
    });
    expect(states.first!.done, 0);
    expect(states[1]!.rate, 250);
    expect(states[1]!.secondsLeft, 2);
    expect(states[1]!.fraction, .5);
    expect(states.last, isNull);
    // Cleared on failure too.
    states.clear();
    await expectLater(
      tracker.run(10, (_) async => throw const ApiException(507, 'full')),
      throwsA(isA<ApiException>()),
    );
    expect(states.last, isNull);
  });

  testWidgets('the bar shows the words above the message box, nothing when none goes', (
    tester,
  ) async {
    Widget app(UploadState? s) => MaterialApp(
      locale: const Locale('en'),
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: UploadBar(state: s)),
    );
    await tester.pumpWidget(app(null));
    expect(find.byKey(const Key('upload-bar')), findsNothing);
    await tester.pumpWidget(
      app(const UploadState(5 * 1048576, 10 * 1048576, rate: 1048576, secondsLeft: 5)),
    );
    expect(find.text('Sending the attachment'), findsOneWidget);
    expect(find.text('5.0 MB / 10.0 MB · 1.0 MB/s · 5 s left'), findsOneWidget);
  });
}
