// Android's periodic work (P.1, 3.16): every 15 minutes (the system's minimum) with a network, the
// app wakes without its window, asks every saved RedGiant for its inbox of notices with the device
// token and shows local notifications. No distributor app is needed; UnifiedPush stays the instant
// path for whoever has one, and what it showed is not shown again ([PushCenter.markShown]). It also starts the
// always-open link again when the system stopped it (3.18.5).
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/widgets.dart';
import 'package:workmanager/workmanager.dart';

import 'background.dart';
import 'instant_service.dart';

const inboxWorkName = 'rg.inbox';
const inboxEvery = Duration(minutes: 15);

/// The system starts this in its own isolate at each wake.
@pragma('vm:entry-point')
void inboxCallbackDispatcher() {
  Workmanager().executeTask((task, input) async {
    WidgetsFlutterBinding.ensureInitialized();
    try {
      final center = backgroundCenter();
      await center.notifier.init();
      await center.pollAll();
      // The always-open link, if the system stopped it, starts again (3.18.5).
      await reviveInstantLink(center);
    } on Object {
      // The next wake asks again.
    }
    return true;
  });
}

/// What the app needs of the system's scheduler (a fake in the tests).
abstract class InboxScheduler {
  /// Makes sure the periodic work is scheduled (kept if it already is).
  Future<void> ensure();
}

class NoInboxScheduler implements InboxScheduler {
  @override
  Future<void> ensure() async {}
}

/// Android's WorkManager through the `workmanager` plugin; nothing elsewhere (the computers poll
/// from the tray while the app runs).
class WorkInboxScheduler implements InboxScheduler {
  @override
  Future<void> ensure() async {
    if (kIsWeb || !Platform.isAndroid) return;
    final w = Workmanager();
    await w.initialize(inboxCallbackDispatcher);
    await w.registerPeriodicTask(
      inboxWorkName,
      inboxWorkName,
      frequency: inboxEvery,
      constraints: Constraints(networkType: NetworkType.connected),
      existingWorkPolicy: ExistingPeriodicWorkPolicy.keep,
    );
  }
}
