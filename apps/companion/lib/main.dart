// RGCompanion (G40, 3.8): the RedGiant app for Android, iOS, Windows, macOS and Linux. One
// Flutter project; on computers the launchers stay the local server's keeper.
import 'dart:async';
import 'dart:io';

import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';

import 'api/discovery.dart';
import 'api/keystore_guard.dart';
import 'api/legacy_data.dart';
import 'api/servers.dart';
import 'api/token_store.dart';
import 'app.dart';
import 'app_state.dart';
import 'app_update/install.dart';
import 'app_update/start.dart';
import 'app_update/swap.dart' show UpdateStart;
import 'desktop/handoff.dart';
import 'desktop/single_instance.dart';
import 'desktop/solo_window.dart';
import 'desktop/tray.dart';
import 'node/screen/window.dart';
import 'push/background.dart';
import 'push/distributors.dart';
import 'push/inbox_work.dart';
import 'push/instant_service.dart';
import 'push/system_notifier.dart';
import 'share/share_intake.dart';

Future<void> main(List<String> args) async {
  // Android starts the app's code without its window for a UnifiedPush message (G40.10).
  if (args.contains('--unifiedpush-bg')) return runPushInBackground();
  WidgetsFlutterBinding.ensureInitialized();
  // The foreground service's channel with its own isolate (flutter_foreground_task), before runApp.
  if (Platform.isAndroid) FlutterForegroundTask.initCommunicationPort();
  final computer = Platform.isWindows || Platform.isMacOS || Platform.isLinux;
  // A conversation in a window of its own (p3.20.0): a second process that bypasses the single-copy
  // lock, with no tray, no notifications and nothing written of what the main copy keeps.
  final solo = computer ? parseSoloTarget(args) : null;
  if (solo != null) return runSoloWindow(solo);
  // The reasoning of a conversation in a window of its own (p3.20.6): the same kind of process.
  final reasoning = computer ? parseReasoningTarget(args) : null;
  if (reasoning != null) return runReasoningWindow(reasoning);
  // One copy per person (3.10.2): another one running comes to the front, and this one ends
  // before it touches the keystore (its launcher's handoff file is still taken and deleted).
  SingleInstance? instance;
  if (computer) {
    try {
      final support = (await getApplicationSupportDirectory()).path;
      if (Platform.isLinux &&
          dataIsProgramFolder(supportDir: support, exePath: Platform.resolvedExecutable)) {
        // Installed by an install-app.sh before p3.20.2: running from here works, but a
        // reinstall would wipe the settings. The new install-app.sh moves the program out.
        stderr.writeln(
          'rasgeth-app: data folder $support is also the program folder; '
          'run install-app.sh of this version to separate them',
        );
      }
      instance = SingleInstance(Directory(support));
      if (!await instance.claim()) {
        await takeLaunchHandoff().catchError((_) => null);
        exit(0);
      }
    } on Object {
      // Without the app's folder there is nothing to coordinate with.
    }
  }
  // Windows (3.9.8): the keystore's file kept aside, and not touched where DPAPI cannot open it.
  TokenStore? tokens;
  if (Platform.isWindows) {
    try {
      final g = await guardKeystore((await getApplicationSupportDirectory()).path);
      if (g == KeystoreGuardResult.noDpapi) tokens = UnavailableTokenStore();
    } on Object {
      // The keystore as it is.
    }
  }
  final controller = AppController(
    tokens: tokens,
    prefs: SharedAppPrefs(),
    discovery: BonsoirRedGiantDiscovery(),
    notifier: LocalSystemNotifier(background: notificationAnswerInBackground),
    distributors: UnifiedPushDistributors.start,
    inboxScheduler: WorkInboxScheduler(),
    // 3.17.7: the phone's always-open link (3.17.6 shipped without it wired: the app always had the
    // computers' «not here» link, so no switch, no service, no battery question on any phone).
    instantLink: ForegroundInstantLink(),
    share: SystemShareIntake.supported ? SystemShareIntake() : null,
    // Windows moved the app's folder with the name (3.9.0): the old one's data, carried once.
    legacy: Platform.isWindows ? WindowsLegacySource() : null,
  );
  // The computers notify only while the window is behind others.
  AppLifecycleListener(
    onStateChange: (s) {
      controller.setForeground(s == AppLifecycleState.resumed);
      // A phone: back from the system's pages (all-files access, accessibility) the node
      // declares what is now granted.
      if (s == AppLifecycleState.resumed && controller.nodes.isPhone) {
        unawaited(controller.nodes.refreshGrants().catchError((_) {}));
      }
    },
  );
  // Opened by RedGiant.exe or RedGiant.app (G40.12): the local server and a token for it, read
  // (and its file deleted) before anything else.
  final handoff = await takeLaunchHandoff();
  // The app on its own updates itself (G41.8b): where the person was before an update first.
  final updates = await prepareAppUpdater(controller, args);
  // The computers (G42.17): the window may close into the system tray, notifications still come.
  if (computer) await SystemDesktopWindow.prepare().catchError((_) {});
  if (computer) controller.nodes.controlWindow = SystemControlWindow();
  runApp(RGCompanionApp(controller: controller));
  if (computer) {
    final tray = TrayKeeper(controller, SystemDesktopWindow());
    unawaited(tray.start());
    // Another copy started (show), or an installer replacing the files (quit: for real).
    instance?.onCommand = (c) => unawaited(c == 'quit' ? tray.quit() : tray.open());
  }
  // The window is up: the update's helper may stop waiting (or the old version says why it is back).
  await WidgetsBinding.instance.endOfFrame;
  await updates?.started(UpdateStart.parse(args));
  updates?.startChecking();
  await controller.startSystems();
  await controller.restore(handoff: handoff);
  // 3.19: a computer, phone or tablet that the person lent to Rasgeth links up (while the app runs).
  unawaited(controller.nodes.sync().catchError((_) {}));
  unawaited(controller.takeLaunch());
}
