// p3.14.2 (I.6): the Claude Code explorer of the import, native, against the fake Rasgeth: the
// place (this computer, a folder, an archive with its bar), what was recognised, the projects with
// their conversations switched on one by one, a conversation read, then the usual import.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/screens/new_agent_screen.dart' show RgSwitch;
import 'package:rgcompanion/settings/import_claude.dart';
import 'package:rgcompanion/settings/import_screen.dart';

import 'fake_server.dart';
import 'fake_setup.dart';

Map<String, dynamic> _conv(String id, String title, [Map<String, Object?> over = const {}]) => {
  'id': id,
  'title': title,
  'firstAt': '2026-03-01T10:00:00Z',
  'lastAt': '2026-03-02T10:00:00Z',
  'userMessages': 3,
  'assistantMessages': 4,
  'approximate': false,
  'size': 40000,
  'tooBig': false,
  'imported': false,
  ...over,
};

void main() {
  late FakeRedGiant server;
  late FakeSetup fake;
  final seen = <String>[];
  var archiveBytes = 0;

  setUp(() async {
    HttpOverrides.global = null;
    seen.clear();
    archiveBytes = 0;
    server = await FakeRedGiant.start();
    fake = FakeSetup(server);
    Future<Map<String, dynamic>> body(HttpRequest q) async {
      final t = await utf8.decodeStream(q);
      return t.isEmpty ? {} : (jsonDecode(t) as Map<String, dynamic>);
    }

    final r = server.routes;
    r['PUT /api/import/claude/archive'] = (q) async {
      await for (final c in q) {
        archiveBytes += c.length;
      }
      seen.add('archive $archiveBytes');
      return server.answer(q, 200, {'uploadId': 'up_1', 'bytes': archiveBytes});
    };
    r['POST /api/import/claude/open'] = (q) async {
      final b = await body(q);
      seen.add('open ${jsonEncode(b['source'])}');
      return server.answer(q, 200, {
        'id': 'cl_1',
        'source': 'folder',
        'shape': 'claude',
        'label': '/mnt/disco/anna/.claude',
        'refused': ['link-a-niente'],
        'projects': [
          {
            'id': '-home-anna-sito',
            'name': 'sito',
            'path': '/home/anna/sito',
            'onThisComputer': true,
            'conversations': 4,
            'conversationBytes': 3000000,
            'tooBig': 1,
            'memory': 2,
          },
          {
            'id': '-vecchio-shop',
            'name': 'shop',
            'path': '/vecchio/shop',
            'onThisComputer': false,
            'conversations': 1,
            'conversationBytes': 20000,
            'tooBig': 0,
            'memory': 0,
          },
        ],
      });
    };
    r['GET /api/import/claude/cl_1/projects/-home-anna-sito/conversations'] = (q) =>
        server.answer(q, 200, [
          _conv('c1', 'Sistemare il menu', {'lastAt': '2026-03-05T10:00:00Z'}),
          _conv('c2', 'Pagina contatti', {'approximate': true, 'userMessages': 100}),
          _conv('c3', 'Già portata', {'imported': true}),
          _conv('c4', 'Enorme', {'tooBig': true, 'size': 60000000}),
        ]);
    r['GET /api/import/claude/cl_1/projects/-vecchio-shop/conversations'] = (q) =>
        server.answer(q, 200, [_conv('s1', 'Carrello')]);
    r['GET /api/import/claude/cl_1/projects/-home-anna-sito/conversations/c1/preview'] = (q) =>
        server.answer(q, 200, {
          'id': 'c1',
          'title': 'Sistemare il menu',
          'truncated': true,
          'messages': [
            {'role': 'user', 'text': 'Ciao, sistema il menu'},
            {'role': 'assistant', 'text': 'Fatto, ho cambiato il menu'},
          ],
        });
    r['POST /api/import/claude/cl_1/scan'] = (q) async {
      seen.add('scan');
      return server.answer(q, 200, {
        'id': 'pv_9',
        'read': 2,
        'unreadable': [],
        'left': [],
        'items': [
          {
            'id': 'p1',
            'kind': 'project',
            'source': 'claude-code',
            'from': '/home/anna/sito',
            'name': 'sito',
            'preview': '',
            'on': true,
            'notes': [],
            'project': {
              'path': '/home/anna/sito',
              'git': false,
              'instructions': [],
              'notes': 0,
              'memory': 2,
              'conversations': 4,
              'conversationBytes': 3000000,
              'conversationsTooBig': 1,
              'secrets': [],
              'machine': [],
              'bytes': 3000000,
              'modes': ['adopt', 'copy'],
              'claudeId': '-home-anna-sito',
            },
          },
          {
            'id': 'p2',
            'kind': 'project',
            'source': 'claude-code',
            'from': '/vecchio/shop',
            'name': 'shop',
            'preview': '',
            'on': false,
            'notes': [],
            'project': {
              'path': '/vecchio/shop',
              'git': false,
              'instructions': [],
              'notes': 0,
              'memory': 0,
              'conversations': 1,
              'conversationBytes': 20000,
              'conversationsTooBig': 0,
              'secrets': [],
              'machine': [],
              'bytes': 20000,
              'modes': ['empty'],
              'claudeId': '-vecchio-shop',
            },
          },
        ],
      });
    };
    Map<String, Object?> node(String fp, String name, String status, List<String> rights) => {
      'fingerprint': fp,
      'name': name,
      'relation': 'child',
      'status': status,
      'grants': rights.isEmpty
          ? []
          : [
              {'id': 'g', 'controller': 'me-fp', 'controllerName': 'mini', 'rights': rights},
            ],
      'children': [],
    };
    r['GET /api/nodes'] = (q) => server.answer(q, 200, {
      'self': {'fingerprint': 'me-fp', 'name': 'mini', 'ready': true},
      'tree': {
        'fingerprint': 'me-fp',
        'name': 'mini',
        'relation': 'self',
        'status': 'online',
        'grants': [],
        'children': [
          node('fp-desktop-0001', 'Desktop', 'online', ['use', 'admin']),
          node('fp-laptop-00002', 'Portatile', 'offline', ['use', 'admin']),
          node('fp-server-00003', 'Server', 'online', ['use']),
        ],
      },
      'pending': [],
      'grants': [],
      'placements': [],
    });
    r['DELETE /api/import/claude/cl_1'] = (q) async {
      seen.add('close');
      return server.answer(q, 200, {'ok': true});
    };
    r['DELETE /api/import/preview/pv_9'] = (q) async {
      seen.add('discard');
      return server.answer(q, 200, {'ok': true});
    };
  });
  tearDown(() => server.close());

  Future<void> settle(WidgetTester tester, [int rounds = 10]) async {
    for (var i = 0; i < rounds; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> start(WidgetTester tester, {ArchivePick? pick}) async {
    final app = AppController(
      tokens: MemoryTokenStore(),
      prefs: MemoryAppPrefs(),
      platform: DevicePlatform.android,
      liveEnabled: false,
    )..locale = const Locale('it');
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    tester.view.physicalSize = const Size(390, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await settle(tester);
    tester
        .state<NavigatorState>(find.byType(Navigator).first)
        .push(
          MaterialPageRoute<void>(
            builder: (_) => ImportScreen(
              panel: false,
              pickArchive: pick,
              poll: const Duration(milliseconds: 10),
            ),
          ),
        )
        .ignore();
    await settle(tester);
  }

  Future<void> tap(WidgetTester tester, String key) async {
    final f = find.byKey(Key(key));
    await tester.ensureVisible(f.first);
    await tester.pump();
    await tester.tap(f.first);
    await settle(tester);
  }

  Future<void> done(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  }

  Future<void> openFolder(WidgetTester tester) async {
    await tap(tester, 'imp-way-claude');
    await tap(tester, 'impcl-place-folder');
    await tester.enterText(find.byKey(const Key('impcl-path')), ' /mnt/disco/anna/.claude ');
    await tester.pump();
    await tap(tester, 'impcl-open');
  }

  bool isOn(WidgetTester tester, String key) => tester
      .widget<RgSwitch>(find.descendant(of: find.byKey(Key(key)), matching: find.byType(RgSwitch)))
      .on;

  testWidgets('a folder: shape, refused, projects; conversations none at first, too big fixed', (
    tester,
  ) async {
    await start(tester);
    await openFolder(tester);
    expect(seen, contains('open {"kind":"folder","path":"/mnt/disco/anna/.claude"}'));
    expect(find.textContaining('Ho riconosciuto una cartella .claude'), findsOneWidget);
    expect(find.text('link-a-niente'), findsOneWidget);
    expect(find.text('sito'), findsOneWidget);
    expect(find.text('La cartella del progetto non è su questo computer.'), findsOneWidget);
    await tap(tester, 'impcl-open--home-anna-sito');
    expect(find.text('Sistemare il menu'), findsOneWidget);
    expect(find.textContaining('circa 104 messaggi'), findsOneWidget);
    expect(find.textContaining('già importata'), findsOneWidget);
    expect(find.textContaining('troppo grande'), findsOneWidget);
    expect(isOn(tester, 'impcl-conv-c1'), isFalse);
    // Too big: tapping changes nothing.
    await tap(tester, 'impcl-conv-c4');
    expect(isOn(tester, 'impcl-conv-c4'), isFalse);
    // One by one; «All» leaves out the imported and the too big; «None» clears.
    await tap(tester, 'impcl-conv-c2');
    expect(isOn(tester, 'impcl-conv-c2'), isTrue);
    expect(find.textContaining('· scelte: 1'), findsOneWidget);
    await tap(tester, 'impcl-all--home-anna-sito');
    expect(isOn(tester, 'impcl-conv-c1'), isTrue);
    expect(isOn(tester, 'impcl-conv-c3'), isFalse);
    expect(isOn(tester, 'impcl-conv-c4'), isFalse);
    await tap(tester, 'impcl-none--home-anna-sito');
    expect(isOn(tester, 'impcl-conv-c1'), isFalse);
    // Read one as a chat.
    await tap(tester, 'impcl-read-c1');
    expect(find.text('Fatto, ho cambiato il menu'), findsOneWidget);
    expect(find.text('Tu'), findsOneWidget);
    await done(tester);
  });

  testWidgets('the choice goes to the import with its ids, the project from afar empty', (
    tester,
  ) async {
    await start(tester);
    await openFolder(tester);
    await tap(tester, 'impcl-open--home-anna-sito');
    await tap(tester, 'impcl-conv-c1');
    await tap(tester, 'impcl-conv-c2');
    await tap(tester, 'impcl-away--vecchio-shop-empty');
    await tap(tester, 'impcl-next');
    expect(seen, contains('scan'));
    expect(find.text('Cosa ho trovato'), findsOneWidget);
    expect(find.text('Conversazioni scelte una per una: 2'), findsOneWidget);
    await tap(tester, 'imp-do');
    final applied = fake.applied!;
    expect(applied.firstWhere((c) => c['id'] == 'p1')['conversationIds'], ['c1', 'c2']);
    expect(applied.firstWhere((c) => c['id'] == 'p1').containsKey('conversations'), isFalse);
    final shop = applied.firstWhere((c) => c['id'] == 'p2');
    expect(shop['mode'], 'empty');
    expect(shop['conversationIds'], isEmpty);
    await done(tester);
  });

  testWidgets('cancel closes the source; leaving the preview discards it', (tester) async {
    await start(tester);
    await openFolder(tester);
    await tap(tester, 'impcl-back');
    expect(seen, contains('close'));
    await tap(tester, 'imp-way-claude');
    await tap(tester, 'impcl-open');
    await tap(tester, 'impcl-next');
    expect(find.text('Cosa ho trovato'), findsOneWidget);
    await tap(tester, 'imp-cancel');
    expect(seen, contains('discard'));
    await done(tester);
  });

  testWidgets('another machine: only online nodes we manage can be chosen, the others say why', (
    tester,
  ) async {
    await start(tester);
    await tap(tester, 'imp-way-claude');
    await tap(tester, 'impcl-place-node');
    expect(find.text('Desktop'), findsOneWidget);
    expect(find.textContaining('Spenta'), findsOneWidget);
    expect(find.textContaining('non può gestirla'), findsOneWidget);
    FilledButton open() => tester.widget<FilledButton>(find.byKey(const Key('impcl-open')));
    expect(open().onPressed, isNull);
    await tap(tester, 'impcl-node-fp-laptop-00002');
    expect(open().onPressed, isNull);
    await tap(tester, 'impcl-node-fp-desktop-0001');
    expect(open().onPressed, isNotNull);
    await tap(tester, 'impcl-open');
    expect(seen, contains('open {"kind":"node","node":"fp-desktop-0001"}'));
    expect(find.byKey(const Key('impcl-found')), findsOneWidget);
    await done(tester);
  });

  testWidgets('an archive is sent with its bar, then opened', (tester) async {
    ArchiveFile file() => (
      name: 'claude.zip',
      length: 300000,
      bytes: Stream.fromIterable([
        List.filled(100000, 1),
        List.filled(100000, 2),
        List.filled(100000, 3),
      ]),
    );
    await start(tester, pick: () async => file());
    await tap(tester, 'imp-way-claude');
    await tap(tester, 'impcl-place-archive');
    expect(find.textContaining('comprimi la cartella «.claude» della tua home'), findsOneWidget);
    await tap(tester, 'impcl-archive');
    expect(seen.first, 'archive 300000');
    expect(seen, contains('open {"kind":"archive","uploadId":"up_1"}'));
    expect(find.textContaining('Ho riconosciuto una cartella .claude'), findsOneWidget);
    await done(tester);
  });
}
