// 3.20.10: the quick chat's files reach the Chat conversation even when it is already floating.
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/attachments.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/desk_controller.dart';

import 'fake_server.dart';

void main() {
  testWidgets('show() on a floating conversation sends the files with the text', (tester) async {
    HttpOverrides.global = null;
    final server = await tester.runAsync(FakeRedGiant.start);
    addTearDown(() => server!.close());
    final app = AppController(
      tokens: MemoryTokenStore(),
      prefs: MemoryAppPrefs(),
      platform: DevicePlatform.linux,
    );
    await tester.runAsync(() => app.connect(server!.base.toString(), 'secret'));
    final desk = DeskController(app);
    final agent = app.agents.first;
    desk.floating.add(
      FloatingPanel(PanelConversation('s1', agent: agent), const Rect.fromLTWH(0, 0, 400, 400)),
    );
    desk.show(
      PanelConversation(
        's1',
        agent: agent,
        firstMessage: 'guarda',
        firstAttached: [
          const AttachedText('n.txt', 'riga uno'),
          AttachedImage('p.png', 'image/png', Uint8List.fromList([1, 2, 3])),
        ],
      ),
    );
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 500)));
    final sends = server!.received.where((m) => m['type'] == 'session.send').toList();
    expect(sends, hasLength(1));
    expect('${sends.single['text']}', startsWith('guarda'));
    expect('${sends.single['text']}', contains('<attachment name="n.txt">'));
    expect((sends.single['images'] as List), hasLength(1));
    desk.dispose();
    await tester.pump(const Duration(minutes: 3));
  });
}
