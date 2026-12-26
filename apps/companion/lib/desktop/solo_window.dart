// A conversation in a window of its own (p3.20.0, computers only). The app is one copy per person
// (single_instance.dart), so a second window is a second process started with
// `--conversation <serverId>:<sessionId>`: it does not ask the running copy for the lock (it would
// be told to show itself and end), has no tray and no notifications, and never writes what the
// main copy keeps (the saved servers, the tokens, the preferences): it only reads them. Closing it
// ends only this process.
import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:window_manager/window_manager.dart';

import '../api/conversation.dart' show SessionRow;
import '../api/servers.dart';
import '../api/token_store.dart';
import '../api/types.dart';
import '../app_state.dart';
import '../brand.dart';
import '../l10n/app_localizations.dart';
import '../mascot/mascot_source.dart';
import '../screens/conversation_screen.dart';
import '../theme/text_size.dart' show RgTextScale;
import '../theme/theme.dart';
import '../ui/conversation_menu.dart' show sessionTitle;
import 'reasoning_window.dart' show ReasoningHome;

/// The conversation a window of its own shows.
class SoloTarget {
  const SoloTarget(this.serverId, this.sessionId);

  final String serverId;
  final String sessionId;

  /// The value after `--conversation`.
  String get argument => '$serverId:$sessionId';

  @override
  bool operator ==(Object other) =>
      other is SoloTarget && other.serverId == serverId && other.sessionId == sessionId;

  @override
  int get hashCode => Object.hash(serverId, sessionId);
}

/// `--conversation <serverId>:<sessionId>` (or `--conversation=…`) among the arguments: null when
/// absent or malformed. The session id is what follows the last colon.
SoloTarget? parseSoloTarget(List<String> args) {
  String? value;
  for (var i = 0; i < args.length; i++) {
    final a = args[i];
    if (a == '--conversation') {
      value = i + 1 < args.length ? args[i + 1] : null;
      break;
    }
    if (a.startsWith('--conversation=')) {
      value = a.substring('--conversation='.length);
      break;
    }
  }
  if (value == null) return null;
  final at = value.lastIndexOf(':');
  if (at <= 0 || at == value.length - 1) return null;
  final server = value.substring(0, at);
  final session = value.substring(at + 1);
  final ok = RegExp(r'^[\w.-]{1,120}$');
  if (!ok.hasMatch(session) || server.length > 300) return null;
  return SoloTarget(server, session);
}

/// Whether this platform can open a conversation in a window of its own (computers, not phones).
bool canOpenConversationWindow(DevicePlatform p) =>
    p == DevicePlatform.windows || p == DevicePlatform.macos || p == DevicePlatform.linux;

/// Starts another copy of the app for [t] (tests give their own).
typedef WindowSpawner = Future<bool> Function(SoloTarget t);

Future<bool> _spawnWith(String flag, String value) async {
  try {
    await Process.start(Platform.resolvedExecutable, [
      flag,
      value,
    ], mode: ProcessStartMode.detached);
    return true;
  } on Object {
    return false;
  }
}

Future<bool> _spawn(SoloTarget t) => _spawnWith('--conversation', t.argument);

/// The reasoning of a conversation in a window of its own (p3.20.6): the value after
/// `--reasoning` is `serverId:sessionId[:seq]`. Without [seq] it follows the newest answer's reasoning live;
/// with it, that stored answer's, until the person asks to follow live again.
class ReasoningTarget {
  const ReasoningTarget(this.serverId, this.sessionId, [this.seq]);

  final String serverId;
  final String sessionId;
  final int? seq;

  /// The value after `--reasoning`.
  String get argument => seq == null ? '$serverId:$sessionId' : '$serverId:$sessionId:$seq';

  @override
  bool operator ==(Object other) =>
      other is ReasoningTarget &&
      other.serverId == serverId &&
      other.sessionId == sessionId &&
      other.seq == seq;

  @override
  int get hashCode => Object.hash(serverId, sessionId, seq);
}

/// `--reasoning serverId:sessionId[:seq]` (or `--reasoning=…`): null when absent or
/// malformed. A trailing `:<digits>` after a server and a session is the answer's seq (a session
/// id is never all digits).
ReasoningTarget? parseReasoningTarget(List<String> args) {
  String? value;
  for (var i = 0; i < args.length; i++) {
    final a = args[i];
    if (a == '--reasoning') {
      value = i + 1 < args.length ? args[i + 1] : null;
      break;
    }
    if (a.startsWith('--reasoning=')) {
      value = a.substring('--reasoning='.length);
      break;
    }
  }
  if (value == null) return null;
  int? seq;
  var rest = value;
  final m = RegExp(r'^(.+):([^:]+):(\d+)$').firstMatch(value);
  if (m != null) {
    rest = '${m.group(1)}:${m.group(2)}';
    seq = int.tryParse(m.group(3)!);
  }
  final t = parseSoloTarget(['--conversation', rest]);
  if (t == null) return null;
  return ReasoningTarget(t.serverId, t.sessionId, seq);
}

/// Starts another copy of the app for the reasoning of [t] (tests give their own).
typedef ReasoningSpawner = Future<bool> Function(ReasoningTarget t);

/// How «Apri il ragionamento in una finestra» starts the second copy.
ReasoningSpawner reasoningWindowSpawner = (t) => _spawnWith('--reasoning', t.argument);

/// Opens the reasoning of [sessionId] (of answer [seq] when given) in a window of its own: false
/// when it cannot (a phone, no server, or the second copy did not start).
Future<bool> openReasoningWindow(AppController app, String sessionId, {int? seq}) async {
  final server = app.server;
  if (!canOpenConversationWindow(app.platform) || server == null) return false;
  return reasoningWindowSpawner(ReasoningTarget(server.id, sessionId, seq));
}

/// How «Apri in una nuova finestra» starts the second copy.
WindowSpawner conversationWindowSpawner = _spawn;

/// How the window of its own names itself in the taskbar (tests give their own).
Future<void> Function(String title) soloWindowTitleSetter = windowManager.setTitle;

/// The taskbar's name for the window: the conversation's title, or its agent's name while it has
/// none, so the person tells the windows apart at a glance (p3.20.5); the app's name until known.
String soloWindowTitle(AppLocalizations l, SessionRow? row, Agent? agent) {
  if (row != null && (row.task != null || row.title?.isNotEmpty == true)) {
    return sessionTitle(l, row);
  }
  return agent?.name ?? kAppName;
}

/// Opens conversation [sessionId] of the server the app is on in a window of its own: false when
/// it cannot (a phone, no server, or the second copy did not start).
Future<bool> openConversationWindow(AppController app, String sessionId) async {
  final server = app.server;
  if (!canOpenConversationWindow(app.platform) || server == null) return false;
  return conversationWindowSpawner(SoloTarget(server.id, sessionId));
}

/// Preferences the second window may read but never write (the main copy keeps them).
class ReadOnlyPrefs implements AppPrefs {
  ReadOnlyPrefs(this.inner);

  final AppPrefs inner;

  @override
  Future<String?> get(String key) => inner.get(key);

  @override
  Future<void> set(String key, String? value) async {}
}

/// Tokens the second window may read but never write: two copies writing the keystore broke its
/// file on Windows (3.10.2).
class ReadOnlyTokenStore implements TokenStore {
  ReadOnlyTokenStore(this.inner);

  final TokenStore inner;

  @override
  Future<String?> read(String server) => inner.read(server);

  @override
  Future<void> write(String server, String token) async {}

  @override
  Future<void> delete(String server) async {}
}

/// This process is the second window: its controller, then its compact window and the app.
Future<void> runSoloWindow(SoloTarget t) => _runWindow(
  (c) => SoloConversationApp(controller: c, target: t),
  onlyServer: t.serverId,
);

/// This process is the reasoning window (p3.20.6): same rules as the conversation's.
Future<void> runReasoningWindow(ReasoningTarget t) => _runWindow(
  (c) => SoloShell(
    controller: c,
    home: ReasoningHome(target: t),
  ),
  onlyServer: t.serverId,
);

Future<void> _runWindow(Widget Function(AppController) app, {required String onlyServer}) async {
  final controller = AppController(
    tokens: ReadOnlyTokenStore(SecureTokenStore()),
    prefs: ReadOnlyPrefs(SharedAppPrefs()),
  );
  await windowManager.ensureInitialized();
  const options = WindowOptions(
    size: Size(520, 760),
    minimumSize: Size(380, 480),
    center: true,
    title: kAppName,
  );
  unawaited(
    windowManager.waitUntilReadyToShow(options, () async {
      await windowManager.show();
      await windowManager.focus();
    }),
  );
  runApp(app(controller));
  await controller.restore(onlyServer: onlyServer);
}

/// The app's look around one conversation: no shell, no tabs, no tray.
class SoloConversationApp extends StatelessWidget {
  const SoloConversationApp({super.key, required this.controller, required this.target});

  final AppController controller;
  final SoloTarget target;

  @override
  Widget build(BuildContext context) => SoloShell(
    controller: controller,
    home: SoloConversationHome(target: target),
  );
}

/// The look shared by the windows of their own: theme, language, mascots, text size.
class SoloShell extends StatelessWidget {
  const SoloShell({super.key, required this.controller, required this.home});

  final AppController controller;
  final Widget home;

  @override
  Widget build(BuildContext context) => AppScope(
    controller: controller,
    child: ListenableBuilder(
      listenable: controller,
      builder: (context, _) => MaterialApp(
        title: kAppName,
        debugShowCheckedModeBanner: false,
        theme: buildTheme(Brightness.light, controller.accent),
        darkTheme: buildTheme(Brightness.dark, controller.accent),
        themeMode: controller.themeMode,
        locale: controller.locale,
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        localeResolutionCallback: (locale, supported) => supported.firstWhere(
          (s) => s.languageCode == locale?.languageCode,
          orElse: () => const Locale('en'),
        ),
        builder: (context, child) => MascotScope(
          source: controller.mascots,
          reduceMotion: controller.reduceMotion,
          agentOf: controller.agentWithId,
          child: RgTextScale(size: controller.textSize, child: child!),
        ),
        home: home,
      ),
    ),
  );
}

/// The conversation once the server answers; a line saying why when it does not.
class SoloConversationHome extends StatelessWidget {
  const SoloConversationHome({super.key, required this.target});

  final SoloTarget target;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    if (!app.connected) {
      return Scaffold(
        key: const Key('solo-waiting'),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: app.connecting || app.server == null && app.error == null
                ? const CircularProgressIndicator()
                : Text(l.soloWindowNoServer, textAlign: TextAlign.center),
          ),
        ),
      );
    }
    return ListenableBuilder(
      listenable: app.live,
      builder: (context, _) {
        final row = app.live.sessions.where((r) => r.id == target.sessionId).firstOrNull;
        final agent = row == null ? null : app.agentWithId(row.agentId);
        return WindowTitle(
          title: soloWindowTitle(l, row, agent),
          child: ConversationScreen(
            key: ValueKey('solo-${target.sessionId}'),
            sessionId: target.sessionId,
            agent: agent,
          ),
        );
      },
    );
  }
}

/// Gives the window [title] in the taskbar, again whenever it changes (a conversation renamed).
class WindowTitle extends StatefulWidget {
  const WindowTitle({super.key, required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  State<WindowTitle> createState() => _WindowTitleState();
}

class _WindowTitleState extends State<WindowTitle> {
  String? _set;

  void _sync() {
    if (_set == widget.title) return;
    _set = widget.title;
    unawaited(soloWindowTitleSetter(widget.title).catchError((Object _) {}));
  }

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(WindowTitle old) {
    super.didUpdateWidget(old);
    _sync();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
