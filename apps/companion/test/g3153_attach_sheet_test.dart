// 3.15.3: «Attach» on a phone opens our sheet with Camera and File; on a computer it goes straight
// to the picker. The shutter's tap/hold rule is tested with a fake camera.
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/attachments.dart';
import 'package:rgcompanion/l10n/app_localizations.dart';
import 'package:rgcompanion/theme/colors.dart';
import 'package:rgcompanion/ui/attach_sheet.dart';
import 'package:rgcompanion/ui/capture_screen.dart';

class _FakeDriver implements CaptureDriver {
  final log = <String>[];
  @override
  bool get canFlip => true;
  @override
  Future<void> init() async {}
  @override
  Widget preview() => const SizedBox();
  @override
  Future<CapturedFile> photo() async {
    log.add('photo');
    return ('p.jpg', Uint8List(1));
  }

  @override
  Future<void> startVideo() async => log.add('start');
  @override
  Future<CapturedFile> stopVideo() async {
    log.add('stop');
    return ('v.mp4', Uint8List(2));
  }

  @override
  Future<void> flip() async {}
  @override
  Future<void> dispose() async {}
}

Widget _app(Future<List<PickedFile>> Function(BuildContext) go) => MaterialApp(
  theme: ThemeData(extensions: const [RgColors.light]),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  locale: const Locale('en'),
  home: Builder(
    builder: (context) => Scaffold(
      body: TextButton(key: const Key('go'), onPressed: () => go(context), child: const Text('x')),
    ),
  ),
);

void main() {
  tearDown(() {
    attachOnPhone = () => false;
  });

  testWidgets('on a phone the sheet offers Camera and File; File calls the picker', (tester) async {
    attachOnPhone = () => true;
    var picked = 0;
    await tester.pumpWidget(
      _app(
        (c) => chooseAttachments(c, () async {
          picked++;
          return [PickedFile.bytes('a.txt', Uint8List(1))];
        }),
      ),
    );
    await tester.tap(find.byKey(const Key('go')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('attach-sheet')), findsOneWidget);
    expect(find.byKey(const Key('attach-camera')), findsOneWidget);
    expect(find.text('File'), findsOneWidget);
    await tester.tap(find.byKey(const Key('attach-file')));
    await tester.pumpAndSettle();
    expect(picked, 1);
    expect(find.byKey(const Key('attach-sheet')), findsNothing);
  });

  testWidgets('on a computer it goes straight to the picker', (tester) async {
    attachOnPhone = () => false;
    var picked = 0;
    await tester.pumpWidget(
      _app(
        (c) => chooseAttachments(c, () async {
          picked++;
          return const [];
        }),
      ),
    );
    await tester.tap(find.byKey(const Key('go')));
    await tester.pumpAndSettle();
    expect(picked, 1);
    expect(find.byKey(const Key('attach-sheet')), findsNothing);
  });

  test('the shutter: a tap is a photo, a hold is a video', () async {
    final d = _FakeDriver();
    final got = <String>[];
    final s = CaptureSession(d, onCaptured: (f) => got.add(f.$1));
    s.down();
    s.up();
    await Future<void>.delayed(Duration.zero);
    expect(d.log, ['photo']);
    s.down();
    await Future<void>.delayed(const Duration(milliseconds: 450));
    expect(s.recording, isTrue);
    s.up();
    await Future<void>.delayed(Duration.zero);
    expect(d.log, ['photo', 'start', 'stop']);
    expect(got, ['p.jpg', 'v.mp4']);
    expect(s.recording, isFalse);
    s.dispose();
  });

  test('a cancelled hold keeps nothing', () async {
    final d = _FakeDriver();
    final got = <String>[];
    final s = CaptureSession(d, onCaptured: (f) => got.add(f.$1));
    s.down();
    await Future<void>.delayed(const Duration(milliseconds: 450));
    s.cancel();
    await Future<void>.delayed(Duration.zero);
    expect(d.log, ['start', 'stop']);
    expect(got, isEmpty);
    s.dispose();
  });
}
