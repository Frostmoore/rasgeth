// 2026-12-22: the keychain as a tree in the app, as the page's keychain-tree.test.tsx: the pure tree
// (services, groups, sub-groups, counts, suggestions, derived names), the list drawn as a tree that
// collapses, and the actions of a whole group (move, who may use it, delete after our window)
// against the fake server that answers as the real one (test/fake_vault.dart).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/settings/api/keychain_api.dart';
import 'package:rgcompanion/settings/extensions/ext_catalog.dart' show vaultNameRe;
import 'package:rgcompanion/settings/vault/keychain_screen.dart';
import 'package:rgcompanion/settings/vault/keychain_tree.dart';

import 'fake_server.dart';
import 'fake_vault.dart' show FakeVault;

Future<void> _settle(WidgetTester tester, [int rounds = 14]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

Map<String, dynamic> _e(String id, String service, String group, String label) => {
  'id': id,
  'name': '$service-$label'.toLowerCase().replaceAll(RegExp('[^a-z0-9]+'), '-'),
  'service': service,
  'group': group,
  'label': label,
  'category': 'login',
  'tags': <String>[],
  'username': 'admin',
  'url': '',
  'hosts': <String>[],
  'notes': '',
  'expires': null,
  'ask': 'session',
  'allow': {
    'allAgents': true,
    'god': true,
    'agents': <String>[],
    'tools': <String>[],
    'automations': <String>[],
  },
  'inject': {'header': 'Authorization', 'format': 'Bearer {value}'},
  'length': 10,
  'createdAt': '2026-12-22T00:00:00.000Z',
  'updatedAt': '2026-12-22T00:00:00.000Z',
  'lastUsedAt': null,
  'uses': 0,
};

void main() {
  final all = [
    VaultEntry(_e('k1', 'Cliente Rossi', 'Server', 'NAS')),
    VaultEntry(_e('k2', 'Cliente Rossi', 'PC/Ufficio', 'PC03')),
    VaultEntry(_e('k3', 'Cliente Rossi', 'PC/Ufficio', 'PC04')),
    VaultEntry(_e('k4', 'Cliente Rossi', '', 'Sito')),
    VaultEntry(_e('k5', 'Bianchi', '', 'Router')),
  ];

  test('the tree: services, groups, sub-groups with counts, suggestions and derived names', () {
    final tree = buildVaultTree(all);
    expect([for (final s in tree) (s.service, s.count)], [('Bianchi', 1), ('Cliente Rossi', 4)]);
    final rossi = tree[1];
    expect([for (final e in rossi.entries) e.label], ['Sito']);
    expect([for (final g in rossi.children) (g.path, g.count)], [('PC', 2), ('Server', 1)]);
    expect(rossi.children[0].children[0].path, 'PC/Ufficio');
    expect(vaultGroupPaths(all, 'cliente rossi'), ['PC', 'PC/Ufficio', 'Server']);

    final taken = <String>{};
    String mk() {
      final n = vaultNameFor('Cliente Rossi', 'PC/Ufficio', 'PC03', taken.contains);
      taken.add(n);
      return n;
    }

    expect(mk(), 'cliente-rossi-pc-ufficio-pc03');
    expect(mk(), 'cliente-rossi-pc-ufficio-pc03-2');
    expect(mk(), 'cliente-rossi-pc-ufficio-pc03-3');
    expect(vaultNameRe.hasMatch(vaultNameFor('Società è ù', '', 'x', (_) => false)), isTrue);
    expect(vaultNameRe.hasMatch(vaultNameFor('!!!', '', '', (_) => false)), isTrue);
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeVault vault;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      vault = FakeVault();
      vault.entries
        ..clear()
        ..addAll([
          _e('k1', 'Cliente Rossi', 'Server', 'NAS'),
          _e('k2', 'Cliente Rossi', 'PC/Ufficio', 'PC03'),
          _e('k3', 'Cliente Rossi', 'PC/Ufficio', 'PC04'),
          _e('k4', 'Cliente Rossi', '', 'Sito'),
          _e('k5', 'Bianchi', '', 'Router'),
        ]);
      server.vault = vault;
    });
    tearDown(() => server.close());

    Future<void> open(WidgetTester tester) async {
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
      tester.view.physicalSize = const Size(420, 9000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
      nav.push(MaterialPageRoute<void>(builder: (_) => const KeychainScreen(poll: false))).ignore();
      await _settle(tester);
    }

    Future<void> tap(WidgetTester tester, String key) async {
      final f = find.byKey(Key(key));
      await tester.ensureVisible(f.first);
      await tester.pump();
      await tester.tap(f.first);
      await _settle(tester);
    }

    Future<void> done(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    }

    testWidgets('draws the tree, collapses a service, opens everything on a search', (
      tester,
    ) async {
      await open(tester);
      expect(find.byKey(const Key('kc-tree')), findsOneWidget);
      expect(find.text('4 credenziali'), findsOneWidget);
      expect(find.byKey(const Key('kc-item-k2')), findsOneWidget);
      await tap(tester, 'kc-node-s:Cliente Rossi');
      expect(find.byKey(const Key('kc-item-k2')), findsNothing);
      expect(find.byKey(const Key('kc-item-k5')), findsOneWidget);
      await tester.enterText(find.byKey(const Key('kc-search')), 'pc04');
      await _settle(tester);
      expect(find.byKey(const Key('kc-item-k3')), findsOneWidget);
      expect(find.byKey(const Key('kc-item-k1')), findsNothing);
      await done(tester);
    });

    testWidgets('deletes a group after our confirmation', (tester) async {
      await open(tester);
      await tap(tester, 'kc-del-g:Cliente Rossi\u0000Server');
      expect(find.byKey(const Key('kc-confirm')), findsOneWidget);
      await tap(tester, 'kc-confirm-yes');
      expect(vault.bodies['POST /api/vault-group'], {
        'action': 'delete',
        'service': 'Cliente Rossi',
        'group': 'Server',
      });
      expect(vault.entries.where((e) => e['id'] == 'k1'), isEmpty);
      expect(find.byKey(const Key('kc-item-k1')), findsNothing);
      await done(tester);
    });

    testWidgets('moves a group to another service and path', (tester) async {
      await open(tester);
      await tap(tester, 'kc-move-g:Cliente Rossi\u0000PC');
      expect(find.byKey(const Key('kc-move-window')), findsOneWidget);
      await tester.enterText(find.byKey(const Key('kc-move-service')), 'Bianchi');
      await tester.enterText(find.byKey(const Key('kc-move-group')), 'Postazioni');
      await tester.pump();
      await tap(tester, 'kc-move-go');
      expect(vault.bodies['POST /api/vault-group'], {
        'action': 'move',
        'service': 'Cliente Rossi',
        'group': 'PC',
        'toService': 'Bianchi',
        'toGroup': 'Postazioni',
      });
      final moved = vault.entries.firstWhere((e) => e['id'] == 'k2');
      expect([moved['service'], moved['group']], ['Bianchi', 'Postazioni/Ufficio']);
      await done(tester);
    });

    testWidgets('applies who may use a whole service', (tester) async {
      await open(tester);
      await tap(tester, 'kc-allow-s:Bianchi');
      expect(find.byKey(const Key('kc-allow-window')), findsOneWidget);
      await tap(tester, 'kc-group-all-agents');
      await tap(tester, 'kc-allow-go');
      final b = vault.bodies['POST /api/vault-group'] as Map;
      expect(b['action'], 'allow');
      expect(b['service'], 'Bianchi');
      expect((b['allow'] as Map)['allAgents'], false);
      expect(
        (vault.entries.firstWhere((e) => e['id'] == 'k5')['allow'] as Map)['allAgents'],
        false,
      );
      await done(tester);
    });
  });
}
