// 3.20.10: the import into a project that exists already, native, against the fake Rasgeth: a project whose
// name is taken offers «new» or «in the one you have», says what happens to its files, and the choice
// goes with the import; conversations and memories can go to a project as a whole.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/settings/import_screen.dart';

import 'fake_server.dart';
import 'fake_setup.dart';

void main() {
  late FakeRedGiant server;
  late FakeSetup fake;
  setUp(() async {
    HttpOverrides.global = null;
    server = await FakeRedGiant.start();
    fake = FakeSetup(server);
    server.projectMadeElsewhere('site', 'site');
    final items = fake.preview['items'] as List;
    final site = items.firstWhere((i) => (i as Map)['id'] == 'itp') as Map<String, dynamic>;
    site['exists'] = 'taken';
    (site['project'] as Map<String, dynamic>)['existing'] = {
      'id': 'site',
      'name': 'site',
      'orchestrator': false,
      'folder': 'has-files',
    };
    items.add({
      'id': 'itc',
      'kind': 'conversation',
      'source': 'claude-code',
      'from': 'aaa.jsonl',
      'name': 'A talk',
      'preview': 'hi',
      'on': true,
      'notes': <dynamic>[],
      'conversation': {'messages': 2},
    });
  });
  tearDown(() => server.close());

  Future<void> settle(WidgetTester tester, [int rounds = 10]) async {
    for (var i = 0; i < rounds; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> tap(WidgetTester tester, String key) async {
    final f = find.byKey(Key(key));
    await tester.ensureVisible(f.first);
    await tester.pump();
    await tester.tap(f.first);
    await settle(tester);
  }

  testWidgets('a taken name: put it in the existing project, never over its files', (tester) async {
    final app = AppController(
      tokens: MemoryTokenStore(),
      prefs: MemoryAppPrefs(),
      platform: DevicePlatform.android,
      liveEnabled: false,
    )..locale = const Locale('it');
    await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
    tester.view.physicalSize = const Size(390, 3600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(RGCompanionApp(controller: app));
    await settle(tester);
    tester
        .state<NavigatorState>(find.byType(Navigator).first)
        .push(
          MaterialPageRoute<void>(
            builder: (_) => const ImportScreen(panel: false, poll: Duration(milliseconds: 10)),
          ),
        )
        .ignore();
    await settle(tester);
    await tap(tester, 'imp-way-scan');
    await tap(tester, 'imp-scan-go');
    await tap(tester, 'imp-item-itp');
    expect(find.textContaining('C\'è già un progetto che si chiama «site»'), findsOneWidget);
    // Today's way is the first choice; then the existing project, with what happens to its files.
    await tap(tester, 'imp-where-itp-existing');
    await tap(tester, 'imp-mode-itp-copy');
    expect(find.textContaining('nessuno viene copiato né sovrascritto'), findsOneWidget);
    expect(find.textContaining('si crea ora, non ne ha'), findsOneWidget);
    // Every conversation of this import into the same project.
    await tap(tester, 'imp-batch-project-site');
    await tap(tester, 'imp-do');
    final applied = fake.applied!;
    expect(applied.firstWhere((c) => c['id'] == 'itp')['intoProject'], 'site');
    expect(applied.firstWhere((c) => c['id'] == 'itc')['intoProject'], 'site');
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(minutes: 3));
  });
}
