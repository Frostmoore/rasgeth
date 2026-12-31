// G42.11: Settings › Extensions native, against the fake server that answers as the real one
// (test/fake_extensions.dart): the catalog's settings checked with the protocol's own vectors, the
// agents' proposals read and decided (also from the bell), the catalog with its search and a key,
// a service that signs in on its page (the system's browser), a server's window, the hand-made
// skill, server and .zip (asked before replacing), the generation's steps, and a magic
// integration whose missing key is added in its window.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/screens/server_settings_screen.dart';
import 'package:rgcompanion/settings/extensions/ext_catalog.dart';
import 'package:rgcompanion/settings/extensions/ext_kit.dart';
import 'package:rgcompanion/settings/extensions/extensions_screen.dart';
import 'package:rgcompanion/settings/extensions/proposals_block.dart';

import 'fake_extensions.dart' show FakeExtensions;
import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 14]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  test('the catalog\'s settings are the protocol\'s own (catalogConfig, every service)', () {
    final file = jsonDecode(File('test/fixtures/ext_vectors.json').readAsStringSync()) as Map;
    final vectors = (file['vectors'] as List).cast<Map<String, dynamic>>();
    expect(vectors.length, mcpCatalog.length * 2);
    for (final v in vectors) {
      final e = catalogEntry(v['id'] as String)!;
      final i = v['input'] as Map<String, dynamic>;
      final app = i['app'] as Map<String, dynamic>? ?? const {};
      final input = CatalogInput(
        key: i['key'] as String? ?? '',
        url: i['url'] as String? ?? '',
        fields: {
          for (final f in (i['fields'] as Map? ?? const {}).entries) '${f.key}': '${f.value}',
        },
        clientId: app['clientId'] as String? ?? '',
        clientSecret: app['clientSecret'] as String? ?? '',
      );
      if (v.containsKey('ok')) {
        expect(catalogConfig(e, input), v['ok'], reason: e.id);
      } else {
        expect(
          () => catalogConfig(e, input),
          throwsA(isA<FormatException>().having((x) => x.message, 'message', v['error'])),
          reason: e.id,
        );
      }
    }
    expect(catalogCategories.first, 'code');
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeExtensions ext;
    final opened = <String>[];
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      ext = FakeExtensions(server.setup);
      server.extensions = ext;
      opened.clear();
      debugOpenOutside = (url) async => opened.add(url);
    });
    tearDown(() {
      debugOpenOutside = null;
      return server.close();
    });

    Future<AppController> start(WidgetTester tester, {Size size = const Size(420, 14000)}) async {
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.android,
              liveEnabled: false,
            )
            ..locale = const Locale('it')
            ..reduceMotion = true;
      await tester.runAsync(() async {
        await app.connect(server.base.toString(), 'secret');
      });
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      return app;
    }

    Future<void> push(WidgetTester tester, Widget screen) async {
      final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
      nav.push(MaterialPageRoute<void>(builder: (_) => screen)).ignore();
      await _settle(tester);
    }

    Future<void> tap(WidgetTester tester, String key) async {
      final f = find.byKey(Key(key));
      await tester.ensureVisible(f.first);
      await tester.pump();
      await tester.tap(f.first);
      await _settle(tester);
    }

    Future<void> type(WidgetTester tester, String key, String text) async {
      await tester.ensureVisible(find.byKey(Key(key)).first);
      await tester.enterText(find.byKey(Key(key)).first, text);
      await tester.pump();
    }

    Future<void> done(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    }

    Future<void> pushPage(WidgetTester tester, ExtPage page, {PickZip? pickZip}) =>
        push(tester, ExtensionsScreen(page: page, pickZip: pickZip));

    testWidgets('Connections: the strip, the magic card, filters, programs, services, MCP', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      expect(find.byKey(const Key('extensions-connections')), findsOneWidget);
      expect(find.byKey(const Key('xt-magic-integration')), findsOneWidget);
      expect(find.text('Collega un servizio'), findsOneWidget);
      expect(find.byKey(const Key('xt-magic-mx1')), findsOneWidget);
      // What waits: the integration God wrote, as a strip on top.
      expect(find.byKey(const Key('xt-strip')), findsOneWidget);
      expect(find.byKey(const Key('xt-strip-mx1')), findsOneWidget);
      for (final f in ['all', 'linked', 'online', 'computer', 'mcp']) {
        expect(find.byKey(Key('xt-filter-$f')), findsOneWidget);
      }
      // The programs on the computer are among the connections.
      expect(find.byKey(const Key('xt-godot-tile')), findsOneWidget);
      expect(find.byKey(const Key('xt-pixel-tile')), findsOneWidget);
      expect(find.byKey(const Key('xt-mcp-docs')), findsOneWidget);
      expect(find.text('Devi accedere'), findsWidgets);
      expect(find.byKey(const Key('xt-cat-entry-github')), findsOneWidget);
      // The Godot logo's credit (CC BY 4.0).
      expect(find.byKey(const Key('xt-godot-credit')), findsOneWidget);
      // «Sul computer»: the programs only.
      await tap(tester, 'xt-filter-computer');
      expect(find.byKey(const Key('xt-godot-tile')), findsOneWidget);
      expect(find.byKey(const Key('xt-cat-entry-github')), findsNothing);
      // The tests that failed only behind their link.
      expect(find.byKey(const Key('xt-prop-p_failed')), findsNothing);
      await tap(tester, 'xt-failed-open');
      expect(find.byKey(const Key('xt-prop-p_failed')), findsOneWidget);
      await done(tester);
    });

    testWidgets('Skills: the strip, the magic card, the pack and the skills installed', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.skills);
      expect(find.byKey(const Key('extensions-skills')), findsOneWidget);
      expect(find.byKey(const Key('xt-magic-extension')), findsOneWidget);
      expect(find.text('Nuova skill'), findsWidgets);
      expect(find.byKey(const Key('xt-strip-p_skill')), findsOneWidget);
      expect(find.byKey(const Key('xt-strip-p_tool')), findsNothing);
      expect(find.byKey(const Key('xt-pack-tile-design')), findsOneWidget);
      expect(find.byKey(const Key('xt-inst-platform-skill-release-notes')), findsOneWidget);
      await done(tester);
    });

    testWidgets('Skills: a switch for each skill saves the list switched off', (tester) async {
      await start(tester);
      await pushPage(tester, ExtPage.skills);
      expect(find.text('Attiva'), findsOneWidget);
      await tap(tester, 'xt-skill-sw-release-notes');
      expect(ext.bodies['PUT /api/skills/off'], {
        'off': ['release-notes'],
      });
      expect(find.text('Disattivata'), findsOneWidget);
      await tap(tester, 'xt-skill-sw-release-notes');
      expect(ext.bodies['PUT /api/skills/off'], {'off': <String>[]});
      expect(find.text('Attiva'), findsOneWidget);
      await done(tester);
    });

    testWidgets('Generation: the media as tiles; the voice is the synthetic one', (tester) async {
      await start(tester);
      await pushPage(tester, ExtPage.generation);
      expect(find.byKey(const Key('extensions-generation')), findsOneWidget);
      expect(find.byKey(const Key('xt-media-tile-image')), findsOneWidget);
      expect(find.text('Voce sintetica'), findsOneWidget);
      await done(tester);
    });

    testWidgets('the Design pack: a card, installed with one click, removed after asking', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.skills);
      expect(find.byKey(const Key('xt-pack-tile-design')), findsOneWidget);
      expect(find.text('Non installato'), findsOneWidget);
      await tap(tester, 'xt-pack-tile-design');
      expect(find.byKey(const Key('xt-pack-skill-design-landing')), findsOneWidget);
      expect(find.text('About design-md'), findsOneWidget);
      expect(find.byKey(const Key('xt-pack-remove')), findsNothing);
      await tap(tester, 'xt-pack-install');
      expect(ext.calls, contains('POST /api/extensions/packs/design/install'));
      expect(find.byKey(const Key('xt-pack-said')), findsOneWidget);
      expect(find.text('8 skill installate. Valgono dalle conversazioni nuove.'), findsOneWidget);
      expect(find.byKey(const Key('xt-pack-install')), findsNothing);
      // Removing asks first: nothing is sent until the person says yes.
      await tap(tester, 'xt-pack-remove');
      expect(ext.calls.where((c) => c.startsWith('DELETE')), isEmpty);
      await tap(tester, 'dialog-yes');
      expect(ext.calls, contains('DELETE /api/extensions/packs/design'));
      expect(find.text('Il pacchetto è stato rimosso.'), findsOneWidget);
      expect(find.byKey(const Key('xt-pack-install')), findsOneWidget);
      await done(tester);
    });

    testWidgets('a new version of a skill: its reason, its scripts, compared, approved', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.skills);
      await tap(tester, 'xt-strip-p_skill');
      expect(find.byKey(const Key('xt-proposal-p_skill')), findsOneWidget);
      expect(find.byKey(const Key('xt-update-line')), findsOneWidget);
      expect(find.textContaining('check.sh'), findsWidgets);
      await tap(tester, 'xt-proposal-compare');
      expect(find.textContaining('pull request'), findsWidgets);
      await tap(tester, 'xt-approve');
      expect(ext.bodies['POST /api/extensions/proposals/p_skill/decision'], {
        'decision': 'approve',
      });
      expect(find.byKey(const Key('xt-strip-p_skill')), findsNothing);
      await done(tester);
    });

    testWidgets('the catalog: a search, a key pasted, a service that signs in on its page', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      await type(tester, 'xt-search', 'github');
      await _settle(tester);
      expect(find.byKey(const Key('xt-cat-entry-github')), findsOneWidget);
      expect(find.byKey(const Key('xt-cat-entry-linear')), findsNothing);
      await tap(tester, 'xt-cat-entry-github');
      // The button waits for the key.
      expect(tester.widget<FilledButton>(find.byKey(const Key('xt-add'))).onPressed, isNull);
      await type(tester, 'xt-key', ' ghp_test123 ');
      await tap(tester, 'xt-add');
      final body = ext.bodies['PUT /api/extensions/mcp']! as Map<String, dynamic>;
      expect(body['name'], 'github');
      expect(body['projectId'], isNull);
      final want = catalogConfig(catalogEntry('github')!, const CatalogInput(key: 'ghp_test123'));
      expect(body['transport'], want['transport']);
      expect(body['secrets'], want['secrets']);
      expect(find.byKey(const Key('xt-mcp-github')), findsOneWidget);
      // A service that signs in: added, then its page in the system's browser.
      await type(tester, 'xt-search', 'linear');
      await _settle(tester);
      await tap(tester, 'xt-cat-entry-linear');
      await tap(tester, 'xt-add');
      expect(ext.calls, contains('POST /api/extensions/mcp/linear/login'));
      expect(opened.last, 'https://auth.example.com/authorize?server=linear');
      expect(find.byKey(const Key('xt-note')), findsOneWidget);
      await done(tester);
    });

    testWidgets('a service that accepts only localhost: the pasted address finishes the sign-in', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      await type(tester, 'xt-search', 'canva');
      await _settle(tester);
      await tap(tester, 'xt-cat-entry-canva');
      await tap(tester, 'xt-add');
      // Saved with the flag, then the service's page, then the paste step.
      expect(
        (ext.bodies['PUT /api/extensions/mcp'] as Map)['transport'],
        containsPair('loopback', true),
      );
      expect(opened.last, contains('server=canva'));
      expect(find.byKey(const Key('xt-paste-canva')), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byKey(const Key('xt-paste-go'))).onPressed, isNull);
      // A wrong address: the server's words, the step stays.
      await type(
        tester,
        'xt-paste-url',
        'http://localhost:7600/api/extensions/oauth/callback?code=c&state=bad',
      );
      await tap(tester, 'xt-paste-go');
      expect(find.byKey(const Key('xt-paste-error')), findsOneWidget);
      expect(find.textContaining('start the connection again'), findsOneWidget);
      // The right one finishes it and the step closes.
      await type(
        tester,
        'xt-paste-url',
        'http://localhost:7600/api/extensions/oauth/callback?code=c&state=good',
      );
      await tap(tester, 'xt-paste-go');
      expect(ext.calls, contains('POST /api/extensions/mcp/canva/finish'));
      expect(find.byKey(const Key('xt-paste-canva')), findsNothing);
      await done(tester);
    });

    testWidgets('a server\'s window: sign in again, remove', (tester) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      await tap(tester, 'xt-mcp-docs');
      expect(find.text('https://mcp.example.com/mcp'), findsWidgets);
      await tap(tester, 'xt-server-connect');
      expect(opened.last, contains('server=docs'));
      await tap(tester, 'xt-mcp-docs');
      await tap(tester, 'xt-server-remove');
      expect(ext.calls, contains('DELETE /api/extensions/mcp/docs'));
      expect(find.byKey(const Key('xt-mcp-docs')), findsNothing);
      await done(tester);
    });

    testWidgets('made by hand: a skill, a server by command, a .zip asked before replacing', (
      tester,
    ) async {
      await start(tester);
      var zips = 0;
      await pushPage(
        tester,
        ExtPage.skills,
        pickZip: () async {
          zips++;
          return ('ponytail.zip', [0x50, 0x4b, 3, 4]);
        },
      );
      await tap(tester, 'xt-own-skill');
      await type(tester, 'xt-skill-name', 'weekly-report');
      await type(tester, 'xt-skill-description', 'My weekly report, as I like it');
      await type(tester, 'xt-skill-body', 'Three parts: done, doing, blocked. One line each.');
      await tap(tester, 'xt-skill-create');
      final skill = ext.bodies['POST /api/extensions/proposals']! as Map<String, dynamic>;
      expect((skill['input'] as Map)['name'], 'weekly-report');
      expect((skill['input'] as Map)['kind'], 'skill');
      expect(find.byKey(const Key('xt-inst-platform-skill-weekly-report')), findsOneWidget);

      await tap(tester, 'xt-own-import');
      await tap(tester, 'xt-import-pick');
      expect(find.byKey(const Key('xt-imported')), findsOneWidget);
      // Again: the name is taken, our window asks, then it replaces.
      await tap(tester, 'xt-import-pick');
      expect(find.byKey(const Key('dialog-yes')), findsOneWidget);
      await tap(tester, 'dialog-yes');
      expect(zips, 2);
      expect(ext.calls.where((c) => c.contains('skills/import')).last, contains('replace=1'));
      expect(ext.imports.last, [0x50, 0x4b, 3, 4]);

      // An MCP server by command, on the Connections page.
      Navigator.of(tester.element(find.byType(ExtensionsScreen))).pop();
      await _settle(tester);
      await pushPage(tester, ExtPage.connections);
      await tap(tester, 'xt-own-server');
      await tap(tester, 'xt-transport-stdio');
      await type(tester, 'xt-server-name', 'files');
      await type(tester, 'xt-server-command', 'npx');
      await type(tester, 'xt-server-args', '-y @scope/files /data');
      await tap(tester, 'xt-server-add');
      final server2 = ext.bodies['PUT /api/extensions/mcp']! as Map<String, dynamic>;
      expect(server2['transport'], {
        'type': 'stdio',
        'command': 'npx',
        'args': ['-y', '@scope/files', '/data'],
      });

      await done(tester);
    });

    testWidgets('generation: who makes it, its key, its model', (tester) async {
      await start(tester);
      await pushPage(tester, ExtPage.generation);
      await tap(tester, 'xt-media-tile-image');
      final first = mediaProviders.firstWhere((p) => p.models('image').isNotEmpty);
      await tap(tester, 'xt-media-provider-${first.id}');
      final choice = ext.bodies['PUT /api/setup/media/image']! as Map<String, dynamic>;
      expect((choice['choice'] as Map)['provider'], first.id);
      expect((choice['choice'] as Map)['model'], first.models('image').first.id);
      // Step 2: its key.
      expect(find.byKey(const Key('xt-media-key')), findsOneWidget);
      await type(tester, 'xt-media-key', 'sk-abcdefghijkl');
      await tap(tester, 'xt-media-key-save');
      expect(ext.bodies['PUT /api/setup/media-keys/${first.id}'], {'key': 'sk-abcdefghijkl'});
      // Step 3: the model, and the key linked.
      expect(find.byKey(const Key('xt-media-model')), findsOneWidget);
      expect(find.byKey(const Key('xt-media-key-linked')), findsOneWidget);
      await done(tester);
    });

    testWidgets(
      'Connections: Blender, LibreOffice, ffmpeg and Scribus under Collegati / Da collegare',
      (tester) async {
        await start(tester);
        await pushPage(tester, ExtPage.connections);
        bool under(String grid, String tile) => find
            .descendant(of: find.byKey(Key(grid)), matching: find.byKey(Key(tile)))
            .evaluate()
            .isNotEmpty;
        // Blender is on the computer: linked, with its version; the others wait to be linked.
        expect(under('xt-catalog', 'xt-program-blender'), isTrue);
        expect(find.text('Collegato · 5.2.3'), findsOneWidget);
        for (final t in ['xt-program-libreoffice', 'xt-program-ffmpeg', 'xt-program-scribus']) {
          expect(under('xt-to-link', t), isTrue, reason: t);
        }
        expect(under('xt-to-link', 'xt-godot-tile'), isTrue);
        expect(under('xt-to-link', 'xt-pixel-tile'), isTrue);
        expect(find.text('Scarica e collega · 290-380 MB'), findsOneWidget);
        // Scribus cannot be downloaded on this computer: no button, and it says so.
        expect(find.byKey(const Key('xt-program-download-scribus')), findsNothing);
        expect(find.text('Non disponibile su questo computer'), findsOneWidget);
        // The button opens the window, which starts the download with its bar; then it moves up.
        await tap(tester, 'xt-program-download-ffmpeg');
        expect(ext.calls, contains('POST /api/programs/ffmpeg/install'));
        expect(find.byKey(const Key('xt-program-bar')), findsOneWidget);
        await tester.pump(const Duration(milliseconds: 1500));
        await _settle(tester);
        expect(find.byKey(const Key('xt-program-where')), findsOneWidget);
        expect(find.byKey(const Key('xt-program-install')), findsNothing);
        await done(tester);
      },
    );

    testWidgets('Godot: its state, the download with its bar, and the templates said (3.15.0)', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      expect(find.byKey(const Key('xt-godot-tile')), findsOneWidget);
      expect(find.text('Godot'), findsWidgets);
      // Godot and Pixelorama both start «not downloaded yet»: a button with the size on each card.
      expect(find.byKey(const Key('xt-godot-download')), findsOneWidget);
      expect(find.text('Scarica e collega · 78-170 MB'), findsOneWidget);
      expect(find.byKey(const Key('xt-pixel-download')), findsOneWidget);
      await tap(tester, 'xt-godot-tile');
      // What it is, from where, and that the 1.3 GB come only at the first export, after a yes.
      expect(find.textContaining('godotengine.org'), findsWidgets);
      expect(find.textContaining('solo se dici di sì'), findsOneWidget);
      expect(find.byKey(const Key('xt-godot-templates')), findsOneWidget);
      expect(find.textContaining('Modelli di esportazione: non ancora (1,3 GB'), findsOneWidget);
      expect(find.textContaining('Scarica Godot (circa 78-170 MB)'), findsOneWidget);
      await tap(tester, 'xt-godot-install');
      expect(ext.calls, contains('POST /api/godot/install'));
      // The job's bar: bytes, of how many, and the speed.
      expect(find.byKey(const Key('xt-godot-bar')), findsOneWidget);
      expect(find.byKey(const Key('xt-godot-bar-words')), findsOneWidget);
      expect(find.textContaining('50%'), findsOneWidget);
      // Once the job is done the window says it is there, and the download button is gone.
      await tester.pump(const Duration(milliseconds: 1500));
      await _settle(tester);
      expect(find.byKey(const Key('xt-godot-install')), findsNothing);
      expect(find.textContaining('Versione usata: 4.7.2'), findsWidgets);
      await done(tester);
    });

    testWidgets('the program card\'s «Scarica e collega» starts the download with its bar', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      await tap(tester, 'xt-godot-download');
      expect(ext.calls, contains('POST /api/godot/install'));
      expect(find.byKey(const Key('xt-godot-bar')), findsOneWidget);
      await done(tester);
    });

    testWidgets('Pixelorama: its state, Aseprite said, the download with its bar (3.15.0)', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      expect(find.byKey(const Key('xt-pixel-tile')), findsOneWidget);
      expect(find.text('Pixelorama'), findsWidgets);
      await tap(tester, 'xt-pixel-tile');
      // What it is, from where, and that Aseprite is only found, never downloaded.
      expect(find.textContaining('rilasci su GitHub'), findsOneWidget);
      expect(find.textContaining('lo sha256 che GitHub pubblica'), findsOneWidget);
      expect(find.byKey(const Key('xt-pixel-aseprite')), findsOneWidget);
      expect(find.text('Aseprite non trovato (non si scarica mai)'), findsOneWidget);
      expect(find.textContaining('Scarica Pixelorama (30-75 MB)'), findsOneWidget);
      await tap(tester, 'xt-pixel-install');
      expect(ext.calls, contains('POST /api/pixel/install'));
      expect(find.byKey(const Key('xt-pixel-bar')), findsOneWidget);
      expect(find.byKey(const Key('xt-pixel-bar-words')), findsOneWidget);
      expect(find.textContaining('50%'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 1500));
      await _settle(tester);
      expect(find.byKey(const Key('xt-pixel-install')), findsNothing);
      expect(find.textContaining('Versione usata: 1.2.4'), findsWidgets);
      await done(tester);
    });

    testWidgets('Pixelorama with the person\'s Aseprite: found, and the tile says it is ready', (
      tester,
    ) async {
      ext.pixelFound = true;
      ext.pixelAseprite = true;
      await start(tester);
      await pushPage(tester, ExtPage.connections);
      expect(find.text('Collegato · 1.2.4'), findsOneWidget);
      await tap(tester, 'xt-pixel-tile');
      expect(find.text('Aseprite trovato: si usa per i file .aseprite e .ase'), findsOneWidget);
      expect(find.byKey(const Key('xt-pixel-install')), findsNothing);
      await done(tester);
    });

    testWidgets(
      '3D models: TripoSR, the local engine: listed as local, its size, the download with its bar',
      (tester) async {
        await start(tester);
        await pushPage(tester, ExtPage.generation);
        await tap(tester, 'xt-media-tile-model');
        expect(find.byKey(const Key('xt-media-provider-triposr')), findsOneWidget);
        expect(find.text('TripoSR (locale)'), findsOneWidget);
        await tap(tester, 'xt-media-provider-triposr');
        final choice = ext.bodies['PUT /api/setup/media/model']! as Map<String, dynamic>;
        expect(choice['choice'], {'provider': 'triposr', 'model': 'triposr'});
        // Step 2 is the download, never a key.
        expect(find.byKey(const Key('xt-triposr-engine')), findsOneWidget);
        expect(find.byKey(const Key('xt-media-key')), findsNothing);
        expect(find.textContaining('Circa 5 GB da scaricare e 10 GB su disco'), findsOneWidget);
        expect(find.textContaining('Scarica TripoSR (circa 5 GB)'), findsOneWidget);
        await tap(tester, 'xt-triposr-install');
        expect(ext.calls, contains('POST /api/triposr/install'));
        // The answer of the server comes back through a real socket: wait for it (in real time,
        // so the job's poll, a second later, has not run yet).
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
        await tester.pump();
        expect(find.byKey(const Key('xt-triposr-bar')), findsOneWidget);
        expect(find.byKey(const Key('xt-triposr-step')), findsOneWidget);
        expect(find.text('Scarico i pesi del modello'), findsOneWidget);
        expect(find.textContaining('50%'), findsOneWidget);
        await tester.pump(const Duration(milliseconds: 1500));
        await _settle(tester);
        // Downloaded: ready, free and private, no key field.
        expect(find.byKey(const Key('xt-triposr-ready')), findsOneWidget);
        expect(find.byKey(const Key('xt-media-model-info')), findsOneWidget);
        expect(find.textContaining('Gratis e privato'), findsOneWidget);
        expect(find.byKey(const Key('xt-media-key-linked')), findsNothing);
        await done(tester);
      },
    );

    testWidgets('3D models: where TripoSR cannot run it says why and is not chosen', (
      tester,
    ) async {
      ext.triposrOffered = false;
      await start(tester);
      await pushPage(tester, ExtPage.generation);
      await tap(tester, 'xt-media-tile-model');
      expect(find.textContaining('4 GB di memoria e ne servono almeno 6 GB'), findsOneWidget);
      await tap(tester, 'xt-media-provider-triposr');
      expect(ext.bodies['PUT /api/setup/media/model'], isNull);
      expect(find.textContaining('Non disponibile su questo computer'), findsWidgets);
      await done(tester);
    });

    testWidgets('3D models: the engine, its key, then cost with its date and the licence', (
      tester,
    ) async {
      await start(tester);
      await pushPage(tester, ExtPage.generation);
      expect(find.byKey(const Key('xt-media-tile-model')), findsOneWidget);
      await tap(tester, 'xt-media-tile-model');
      expect(find.byKey(const Key('xt-media-provider-fal')), findsOneWidget);
      expect(find.byKey(const Key('xt-media-provider-meshy')), findsOneWidget);
      expect(find.byKey(const Key('xt-media-provider-tripo')), findsOneWidget);
      await tap(tester, 'xt-media-provider-fal');
      final choice = ext.bodies['PUT /api/setup/media/model']! as Map<String, dynamic>;
      expect(choice['choice'], {'provider': 'fal', 'model': 'fal-ai/trellis'});
      await type(tester, 'xt-media-key', 'key-abcdefghijkl');
      await tap(tester, 'xt-media-key-save');
      expect(find.byKey(const Key('xt-media-model')), findsOneWidget);
      expect(find.byKey(const Key('xt-media-model-info')), findsOneWidget);
      expect(find.textContaining('\$0.02'), findsOneWidget);
      expect(find.textContaining('2026\u201112\u201101'), findsOneWidget);
      expect(find.textContaining('commercial'), findsOneWidget);
      await done(tester);
    });

    testWidgets('a magic integration: the missing key added in its window, then installed', (
      tester,
    ) async {
      await start(tester, size: const Size(1280, 4000));
      await pushPage(tester, ExtPage.connections);
      await tap(tester, 'xt-magic-mx1');
      expect(find.byKey(const Key('xt-package')), findsOneWidget);
      expect(find.byKey(const Key('xt-part-notion-search')), findsOneWidget);
      expect(find.text('query'), findsOneWidget);
      expect(find.text('limit?'), findsOneWidget);
      expect(
        tester.widget<FilledButton>(find.byKey(const Key('xt-magic-approve'))).onPressed,
        isNull,
      );
      await tap(tester, 'xt-check-act-notion_api');
      await type(tester, 'xt-magic-key-value', 'secret_notion');
      await tap(tester, 'xt-magic-key-save');
      expect(ext.bodies['POST /api/magic-ext/mx1/credential'], {
        'name': 'notion_api',
        'value': 'secret_notion',
      });
      await tap(tester, 'xt-magic-approve');
      expect(ext.calls, contains('POST /api/magic-ext/mx1/approve'));
      expect(find.byKey(const Key('xt-installed-package')), findsOneWidget);
      await done(tester);
    });

    testWidgets('the bell\'s proposals: approved there; the way in from the settings', (
      tester,
    ) async {
      await start(tester);
      await push(tester, const Scaffold(body: ProposalsBlock()));
      expect(find.byKey(const Key('bell-proposal-p_tool')), findsOneWidget);
      await tap(tester, 'bell-proposal-approve-p_tool');
      expect(ext.bodies['POST /api/extensions/proposals/p_tool/decision'], {'decision': 'approve'});
      expect(find.byKey(const Key('bell-proposal-p_tool')), findsNothing);
      Navigator.of(tester.element(find.byType(ProposalsBlock))).pop();
      await _settle(tester);
      await push(tester, const ServerSettingsScreen());
      await tap(tester, 'settings-connections');
      expect(find.byKey(const Key('extensions-connections')), findsOneWidget);
      await done(tester);
    });
  });
}
