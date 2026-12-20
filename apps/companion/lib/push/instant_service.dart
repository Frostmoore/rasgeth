// The phone's always-open link (3.17.6): an Android foreground service (`flutter_foreground_task`,
// type `remoteMessaging`) that keeps the [InboxLoop] alive with the app closed, so a notice
// reaches the phone the moment the server queues it. Like ntfy: a small permanent notification
// (low importance, its own channel) is the price Android asks. It starts with the app, restarts
// after a reboot and after an update, and survives the app being swiped away. WorkManager
// (`inbox_work.dart`) stays as the fallback when the person switches it off or the system kills
// it; both write to the same «already shown» store, so nothing shows twice.
import 'dart:async';
import 'dart:io' show Platform;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/widgets.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import '../api/servers.dart';
import '../l10n/app_localizations.dart';
import 'background.dart';
import 'inbox_loop.dart';
import 'push_center.dart';

/// The person's switch (Settings › Notifications): saved as `instant.notices`, on unless `0`.
const instantPref = 'instant.notices';

/// Asked once about the battery's optimization (never nagging): saved as `instant.battery`.
const instantBatteryPref = 'instant.battery';

Future<bool> instantWanted(AppPrefs prefs) async => await prefs.get(instantPref) != '0';

/// What the app needs of the always-open link (a fake in the tests).
abstract class InstantLink {
  /// Whether this system has it (Android only).
  bool get supported;

  Future<bool> get isRunning;

  /// Starts the service, or changes what its notification says when it already runs.
  Future<void> start({required String text, required AppLocalizations l});

  Future<void> stop();

  /// True when the system may stop the app in the background to save the battery.
  Future<bool> batteryRestricted();

  /// The system's own window asking to leave the app out of the battery's optimization.
  Future<void> askBatteryExemption();
}

class NoInstantLink implements InstantLink {
  @override
  bool get supported => false;

  @override
  Future<bool> get isRunning async => false;

  @override
  Future<void> start({required String text, required AppLocalizations l}) async {}

  @override
  Future<void> stop() async {}

  @override
  Future<bool> batteryRestricted() async => false;

  @override
  Future<void> askBatteryExemption() async {}
}

/// The Android service ([FlutterForegroundTask]).
class ForegroundInstantLink implements InstantLink {
  static const _serviceId = 3176;

  @override
  bool get supported => !kIsWeb && Platform.isAndroid;

  @override
  Future<bool> get isRunning => FlutterForegroundTask.isRunningService;

  @override
  Future<void> start({required String text, required AppLocalizations l}) async {
    if (!supported) return;
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'rg_link',
        channelName: l.instantChannelName,
        channelDescription: l.instantChannelHelp,
        channelImportance: NotificationChannelImportance.LOW,
        priority: NotificationPriority.LOW,
      ),
      iosNotificationOptions: const IOSNotificationOptions(showNotification: false),
      foregroundTaskOptions: ForegroundTaskOptions(
        eventAction: ForegroundTaskEventAction.nothing(),
        autoRunOnBoot: true,
        autoRunOnMyPackageReplaced: true,
        allowWakeLock: true,
        allowWifiLock: true,
        allowAutoRestart: true,
        stopWithTask: false,
      ),
    );
    if (await isRunning) {
      await FlutterForegroundTask.updateService(
        notificationTitle: l.instantTitle,
        notificationText: text,
      );
      return;
    }
    await FlutterForegroundTask.startService(
      serviceId: _serviceId,
      serviceTypes: [ForegroundServiceTypes.remoteMessaging],
      notificationTitle: l.instantTitle,
      notificationText: text,
      notificationIcon: const NotificationIcon(metaDataName: 'rg.link_icon'),
      callback: instantServiceCallback,
    );
  }

  @override
  Future<void> stop() async {
    if (!supported) return;
    if (await isRunning) await FlutterForegroundTask.stopService();
  }

  @override
  Future<bool> batteryRestricted() async =>
      supported && !await FlutterForegroundTask.isIgnoringBatteryOptimizations;

  @override
  Future<void> askBatteryExemption() async {
    if (supported) await FlutterForegroundTask.requestIgnoreBatteryOptimization();
  }
}

/// The always-open link stopped by the system (a phone that saves battery hard, 3.18.5): the periodic work
/// (`inbox_work.dart`, every 15 minutes) starts it again when the person wants it and a server is saved. Android lets
/// an app exempt from the battery's optimization start it from the background; without the exemption the try fails
/// and the periodic work alone brings the notices.
Future<bool> reviveInstantLink(PushCenter center, {InstantLink? link}) async {
  final l = link ?? ForegroundInstantLink();
  if (!l.supported || await l.isRunning) return false;
  if (!await instantWanted(center.prefs)) return false;
  final names = <String>[
    for (final s in await ServerBook(center.prefs).load())
      if (await center.tokens.read(s.id) != null) s.label,
  ];
  if (names.isEmpty) return false;
  final lang = await center.prefs.get('locale') ?? Platform.localeName.split(RegExp('[_-]')).first;
  final words = lookupAppLocalizations(Locale(lang == 'it' ? 'it' : 'en'));
  final unique = names.toSet().toList();
  try {
    await l.start(
      text: words.instantText(
        unique.length > 2 ? words.instantServers(unique.length) : unique.join(', '),
      ),
      l: words,
    );
    return true;
  } on Object {
    return false;
  }
}

/// The service's own isolate starts here.
@pragma('vm:entry-point')
void instantServiceCallback() => FlutterForegroundTask.setTaskHandler(InstantTaskHandler());

class InstantTaskHandler extends TaskHandler {
  InboxLoop? _loop;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    WidgetsFlutterBinding.ensureInitialized();
    final center = backgroundCenter();
    // After a reboot or an update the service may start with nothing to do: the person switched
    // it off, or has no server any more.
    final book = ServerBook(center.prefs);
    if (!await instantWanted(center.prefs) || (await book.load()).isEmpty) {
      await FlutterForegroundTask.stopService();
      return;
    }
    await center.notifier.init();
    final net = Connectivity();
    bool up(List<ConnectivityResult> r) => r.any((x) => x != ConnectivityResult.none);
    final loop = InboxLoop(
      servers: () async => [
        if (await instantWanted(center.prefs))
          for (final s in await book.load())
            if (await center.tokens.read(s.id) != null) s.id,
      ],
      poll: (id, wait) => center.pollInboxWait(id, waitSeconds: wait),
      online: () async => up(await net.checkConnectivity()),
      onlineChanges: net.onConnectivityChanged.map(up),
    );
    _loop = loop;
    unawaited(loop.run());
  }

  @override
  void onRepeatEvent(DateTime timestamp) {}

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async => _loop?.stop();

  @override
  void onNotificationPressed() => FlutterForegroundTask.launchApp();
}
