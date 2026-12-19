// Attachments as the page's composer packs them (G40.10), for the composer and «Share to
// Rasgeth»: photos as images, small text files inside the message, the rest written to the
// agent's workspace with its path in the text; the Share sheet's items into the message.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/attachments.dart';
import 'package:rgcompanion/api/image_shrink.dart' show prepareFile;
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/screens/share_screen.dart';
import 'package:rgcompanion/share/share_intake.dart';

Uint8List _b(int n) => Uint8List(n);

void main() {
  test('classify: photos, text, files, too big', () {
    expect(classify('a.png', _b(10)), isA<AttachedImage>());
    expect(
      (classify('a', _b(10), mimeType: 'image/jpeg') as AttachedImage).mediaType,
      'image/jpeg',
    );
    expect(classify('notes.md', Uint8List.fromList(utf8.encode('# Ciao'))), isA<AttachedText>());
    expect(
      classify('x', Uint8List.fromList(utf8.encode('{}')), mimeType: 'application/json'),
      isA<AttachedText>(),
    );
    expect(classify('report.pdf', _b(1000)), isA<AttachedFile>());
    // A photo over 5 MB is saved as a file; nothing is too big to send (p3.18.4).
    expect(classify('big.jpg', _b(6 * 1024 * 1024)), isA<AttachedFile>());
    expect(classify('huge.bin', _b(26 * 1024 * 1024)), isA<AttachedFile>());
    // Not UTF-8 after all: a file.
    expect(classify('bad.txt', Uint8List.fromList([0xff, 0xfe, 0xfd])), isA<AttachedFile>());
  });

  test('packMessage: inline text, images as parts, files uploaded with their path', () async {
    final uploads = <String, int>{};
    final out = await packMessage(
      'Guarda',
      [
        AttachedText('n.txt', 'riga'),
        AttachedImage('p.png', 'image/png', _b(3)),
        AttachedFile('r.pdf', _b(5)),
      ],
      upload: (path, body, size) async => uploads[path] = size,
      now: DateTime.utc(2026, 11, 16, 10),
    );
    expect(out.text, startsWith('Guarda\n\n<attachment name="n.txt">\nriga\n</attachment>'));
    final path = uploads.keys.single;
    expect(path, startsWith('.attachments/2026-11-16/'));
    expect(path, endsWith('-r.pdf'));
    expect(out.text, contains('<attachment name="r.pdf" path="$path" size="5" />'));
    expect(out.images.single['mediaType'], 'image/png');
    expect(out.images.single['data'], base64.encode(_b(3)));
  });

  Upload recorder(Map<String, int> into) => (path, body, size) async {
    var n = 0;
    await for (final c in body) {
      n += c.length;
    }
    expect(n, size);
    into[path] = size;
  };

  test('no limit on how many: 100 files are all taken and uploaded', () async {
    final up = <String, int>{};
    final out = await packMessage('x', [
      for (var i = 0; i < 100; i++) AttachedFile('f$i.bin', _b(3)),
    ], upload: recorder(up));
    expect(up.length, 100);
    expect('<attachment name='.allMatches(out.text).length, 100);
  });

  test('past 20 images the others are uploaded as files', () async {
    final up = <String, int>{};
    final out = await packMessage('x', [
      for (var i = 0; i < 25; i++) AttachedImage('p$i.png', 'image/png', _b(4)),
    ], upload: recorder(up));
    expect(out.images.length, kMaxInlineImages);
    expect(up.length, 5);
    expect(out.text, contains('<attachment name="p20.png" path=".attachments/'));
    expect(out.text, isNot(contains('name="p19.png"')));
    // Without a workspace to write to, they all stay images.
    final room = await packMessage('x', [
      for (var i = 0; i < 25; i++) AttachedImage('p$i.png', 'image/png', _b(4)),
    ]);
    expect(room.images.length, 25);
  });

  test('text past 400,000 characters in all is uploaded', () async {
    final up = <String, int>{};
    final big = 'a' * 150000;
    final out = await packMessage('x', [
      AttachedText('1.txt', big),
      AttachedText('2.txt', big),
      AttachedText('3.txt', big),
    ], upload: recorder(up));
    expect(up.length, 1);
    expect(out.text, contains('<attachment name="1.txt">'));
    expect(out.text, contains('<attachment name="2.txt">'));
    expect(out.text, contains('<attachment name="3.txt" path=".attachments/'));
    expect(out.text, contains('size="150000" />'));
  });

  test('a file on the disk is sent from the disk in pieces, never read here whole', () async {
    final dir = Directory.systemTemp.createTempSync('rg-att-test');
    addTearDown(() => dir.deleteSync(recursive: true));
    final f = File('${dir.path}/big.bin')..writeAsBytesSync(_b(300000));
    final a = await prepareFile(PickedFile.disk('big.bin', f.path, 300000));
    expect(a, isA<AttachedFile>());
    expect((a as AttachedFile).bytes, isNull);
    final up = <String, int>{};
    final out = await packMessage('x', [a], upload: recorder(up));
    expect(up.values.single, 300000);
    expect(out.text, contains('size="300000" />'));
    // A small text on the disk goes inside the message.
    final t = File('${dir.path}/n.txt')..writeAsStringSync('ciao');
    expect(await prepareFile(PickedFile.disk('n.txt', t.path, 4)), isA<AttachedText>());
  });

  test('without an upload a file is named as not sent', () async {
    final out = await packMessage('x', [AttachedFile('r.pdf', _b(5))], notSent: 'non inviato');
    expect(out.text, contains('<attachment name="r.pdf" size="5">(non inviato)</attachment>'));
  });

  test('the workspace: the agent project, else God', () {
    const a = Agent(id: 'a', kind: AgentKind.agent, name: 'A', active: true, projectId: 'p1');
    expect(attachmentScope(a), 'project:p1');
    expect(attachmentScope(null), 'platform');
    expect(safeFileName('../a b?.txt'), '_a b_.txt');
  });

  test('what is shared makes the message, the note first', () {
    final items = [
      const SharedItem(kind: SharedKind.url, text: 'https://example.com/a'),
      const SharedItem(kind: SharedKind.text, text: '  un pezzo di testo '),
      const SharedItem(kind: SharedKind.image, path: '/tmp/p.jpg'),
    ];
    expect(sharedText('Leggi', items), 'Leggi\n\nhttps://example.com/a\n\nun pezzo di testo');
    expect(sharedText('', items.sublist(2)), '');
  });

  test('a bubble shows the attachments by name, as the page does', () {
    final s = splitAttachments(
      'Guarda\n\n<attachment name="n.txt">\nriga\n</attachment>\n\n'
      '<attachment name="r.pdf" path=".attachments/2026-11-16/x-r.pdf" size="5" />',
    );
    expect(s.text, 'Guarda');
    expect(s.files.map((f) => f.name), ['n.txt', 'r.pdf']);
    expect(s.files.last.path, '.attachments/2026-11-16/x-r.pdf');
    expect(splitAttachments('solo testo').files, isEmpty);
  });
}
