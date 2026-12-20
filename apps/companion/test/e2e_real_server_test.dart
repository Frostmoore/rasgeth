// 3.19, phase 1: the app as a node against the REAL TypeScript server. Skipped unless
// `RG_E2E_URL` is set: the server side, packages/server/test/app-node-dart.docker.test.ts, starts a
// server, creates a device, runs this test and then asks the app for commands and files.
//   RG_E2E_URL    the server's http://127.0.0.1:<port>
//   RG_E2E_TOKEN  the device's token (rgd_…)
//   RG_E2E_DONE   a file the server side creates when it has finished asking
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/client.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/node/node_host.dart';
import 'package:rgcompanion/node/runner.dart';

void main() {
  final url = Platform.environment['RG_E2E_URL'];
  final token = Platform.environment['RG_E2E_TOKEN'] ?? '';
  final done = Platform.environment['RG_E2E_DONE'] ?? '';
  test(
    'pairs, links, serves the server, unpairs',
    () async {
      final home = await Directory.systemTemp.createTemp('rg-e2e-home');
      addTearDown(() => home.delete(recursive: true));
      final tokens = MemoryTokenStore();
      await tokens.write('srv', token);
      final saved = SavedServer(id: 'srv', label: 'Test', address: url!);
      final host = NodeHost(
        tokens: tokens,
        prefs: MemoryAppPrefs(),
        servers: () => [saved],
        clientFor: (s, t) => RedGiantClient(s.base, token: t),
        platform: DevicePlatform.linux,
        deviceName: 'E2E app',
        home: home.path,
      );
      await host.load();
      await host.setOn(true);
      final end = DateTime.now().add(const Duration(seconds: 30));
      while (host.states['srv']?.phase != NodeLinkPhase.linked) {
        if (DateTime.now().isAfter(end)) {
          fail('not linked: ${host.states['srv']?.phase} ${host.states['srv']?.message}');
        }
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      // The server side asks now; it creates the file when it has finished.
      final wait = DateTime.now().add(const Duration(seconds: 150));
      while (!File(done).existsSync()) {
        if (DateTime.now().isAfter(wait)) fail('the server side never finished');
        await Future<void>.delayed(const Duration(milliseconds: 200));
      }
      await host.setOn(false);
      expect(host.states, isEmpty);
    },
    skip: url == null ? 'RG_E2E_URL not set (run by app-node-dart.docker.test.ts)' : null,
    timeout: const Timeout(Duration(minutes: 4)),
  );
}
