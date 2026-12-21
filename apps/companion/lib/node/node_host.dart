// This computer as a node (3.19, phase 1): the person's switch «Rasgeth can use this computer»
// (off until they switch it on) and, under it, commands and files. Switched on, the app pairs
// with every RedGiant it is signed in to (`POST /api/nodes/app` with its device token and a key
// of its own, kept in the system's keystore) and keeps a link to each one while the app runs.
// Switched off, it unpairs (`DELETE /api/nodes/app`) and closes the links. Phones and tablets
// (phase 3) follow the same path with what the system allows: Android lends files (all-files
// access), commands (the system shell) and the screen (the accessibility service); iPhone and iPad
// lend the folders the person chose, and only while the app is open.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import '../api/client.dart';
import '../api/servers.dart';
import '../api/setup_channel.dart';
import '../api/token_store.dart';
import '../api/transport.dart';
import '../api/types.dart';
import '../settings/api/system_api.dart';
import 'link_channel.dart';
import 'machine.dart';
import 'ops.dart';
import 'responder.dart';
import 'phone/abilities.dart';
import 'phone/bridge.dart';
import 'phone/folders.dart';
import 'screen/android_driver.dart';
import 'screen/driver.dart';
import 'screen/factory.dart';
import 'screen/guard.dart';
import 'screen/service.dart';
import 'screen/window.dart';
import 'runner.dart';

const nodeOnPref = 'node.on';

/// The name the person gave this machine (unset: the computer's own name).
const nodeNamePref = 'node.name';
const nodeExecPref = 'node.exec';
const nodeFilesPref = 'node.fs';
const nodeScreenPref = 'node.screen';

/// The three switches. Commands and files default to on once the main one is.
class NodeSwitches {
  const NodeSwitches({this.on = false, this.exec = true, this.fs = true, this.screen = true});

  final bool on;
  final bool exec;
  final bool fs;

  /// The screen, mouse and keyboard (3.19, phase 2).
  final bool screen;

  /// What is declared to the server and served: nothing while the main switch is off.
  Set<String> get abilities => {
    if (on && exec) 'exec',
    if (on && fs) 'fs',
    if (on && screen) 'screen',
  };

  NodeSwitches copyWith({bool? on, bool? exec, bool? fs, bool? screen}) => NodeSwitches(
    on: on ?? this.on,
    exec: exec ?? this.exec,
    fs: fs ?? this.fs,
    screen: screen ?? this.screen,
  );
}

typedef NodeClientFactory = RedGiantClient Function(SavedServer server, String token);

class NodeHost extends ChangeNotifier {
  NodeHost({
    required this.tokens,
    required this.prefs,
    required this.servers,
    required this.clientFor,
    required this.platform,
    required this.deviceName,
    String? home,
    this.delays = kReconnectDelays,
    ScreenDriver Function()? screenDriver,
    this.controlWindow,
    ControlGuard? guard,
    PhoneBridge? phone,
    MachineProbe? probe,
    this.networkChanges,
    this.idleLimit,
  }) : _probe = probe,
       home = home ?? _homeDir(platform),
       guard = guard ?? ControlGuard(),
       phone =
           phone ??
           (platform == DevicePlatform.android || platform == DevicePlatform.ios
               ? ChannelPhoneBridge()
               : null) {
    screen = NodeScreen(
      driver:
          screenDriver ??
          (platform == DevicePlatform.android && this.phone != null
              ? () => AndroidScreenDriver(this.phone!)
              : createScreenDriver),
      guard: this.guard,
    );
    this.guard.addListener(_guardChanged);
    final p = this.phone;
    if (p != null) p.onStop = this.guard.stop;
  }

  /// The device's network changes (connectivity_plus in the app); null in tests.
  final Stream<void> Function()? networkChanges;

  final MachineProbe? _probe;

  /// What this machine is (cached a minute): the facts `status` carries and «Questa macchina» shows.
  late final MachineProbe machine = _probe ?? MachineProbe(platform: platform, phone: phone);

  /// The name the person gave this machine on purpose (null: the computer's own name).
  String? customName;

  /// The name on the server: the person's own, else the computer's name (the phone's model),
  /// else the app's default.
  Future<String> nodeName() async {
    final own = customName;
    if (own != null && own.trim().isNotEmpty) return own.trim();
    return await machine.name() ?? deviceName;
  }

  /// The person renames this machine here: kept, told to every Rasgeth it is paired with
  /// (`PUT /api/nodes/label`) and used by the links from now on. Throws what the server refused.
  Future<void> rename(String name) async {
    final n = name.trim();
    if (n.isEmpty) return;
    customName = n;
    await prefs.set(nodeNamePref, n);
    for (final r in _runners.values) {
      r.responder.name = n;
    }
    notifyListeners();
    Object? failed;
    for (final s in servers()) {
      final token = await tokens.read(s.id);
      if (token == null || await prefs.get('node.paired.${s.id}') != '1') continue;
      try {
        final id = await _identity(s.id);
        await clientFor(s, token).setNodeLabel(id.fingerprint, n);
      } on Object catch (e) {
        failed = e;
      }
    }
    if (failed != null) throw failed;
  }

  /// The phone's own system code (null on a computer).
  final PhoneBridge? phone;

  /// What the person granted this phone (all-files access, the accessibility service).
  PhoneGrants grants = PhoneGrants.none;

  /// iPhone and iPad: the folders the person chose are the file system.
  final FolderFiles folderFiles = FolderFiles();

  /// The words of the over-everything bar while an agent drives an Android phone (the screen
  /// that is up sets them in the person's language).
  String Function(String agent) overlayText = (a) => '$a is using the phone';
  String overlayStop = 'Stop';

  final TokenStore tokens;
  final AppPrefs prefs;
  final List<SavedServer> Function() servers;
  final NodeClientFactory clientFor;
  final DevicePlatform platform;
  final String deviceName;
  final String home;

  /// Close a link that received nothing for this long (null: only the WebSocket pings decide).
  final Duration? idleLimit;
  final List<Duration> delays;

  /// The person's hand on the screen (banner, «Ferma», «Riprendi»).
  final ControlGuard guard;

  /// Makes the window a small always-on-top banner while an agent drives (computers only).
  ControlWindow? controlWindow;
  late final NodeScreen screen;
  bool _compact = false;

  /// True while the window is the small banner: the app shows only the banner then.
  bool get compactWindow => _compact;

  void _guardChanged() {
    if (platform == DevicePlatform.android && phone != null) {
      unawaited(
        (guard.driving
                ? phone!.showOverlay(text: overlayText(guard.agent), stop: overlayStop)
                : phone!.hideOverlay())
            .catchError((Object _) {}),
      );
    }
    final want = guard.driving && controlWindow != null;
    if (want != _compact) {
      _compact = want;
      final w = controlWindow;
      if (w != null) unawaited((want ? w.compact() : w.restore()).catchError((Object _) {}));
    }
    notifyListeners();
  }

  NodeSwitches switches = const NodeSwitches();
  final Map<String, NodeRunner> _runners = {};
  final Map<String, NodeLinkState> states = {};
  final Set<String> _paired = {};
  bool _loaded = false;
  bool _grantsRead = false;

  /// Computers, and phones and tablets with a system bridge.
  bool get supported => isComputer || isPhone;

  bool get isComputer =>
      platform == DevicePlatform.windows ||
      platform == DevicePlatform.macos ||
      platform == DevicePlatform.linux;

  bool get isPhone =>
      phone != null && (platform == DevicePlatform.android || platform == DevicePlatform.ios);

  /// What is declared to the server and served: the switches, cut by what the system granted.
  Set<String> get abilities => abilitiesFor(
    platform: platform,
    on: switches.on,
    exec: switches.exec,
    fs: switches.fs,
    screen: switches.screen,
    grants: grants,
  );

  /// Reads what the person granted (all-files access, the accessibility service, the chosen
  /// folders): at the start, when the app comes back to the front and when Settings opens. Links
  /// and the declared abilities follow when it changed.
  Future<void> refreshGrants() async {
    final p = phone;
    if (p == null || !isPhone) return;
    if (!_loaded) await load();
    final before = abilities;
    await _readGrants();
    notifyListeners();
    final after = abilities;
    if (switches.on && (before.length != after.length || !before.containsAll(after))) {
      await sync();
    }
  }

  Future<void> _readGrants() async {
    final p = phone;
    if (p == null) return;
    _grantsRead = true;
    grants = await p.grants();
    if (platform == DevicePlatform.ios) {
      try {
        folderFiles.setFolders(await p.folders());
      } on Object {
        // Kept as they were.
      }
    }
  }

  /// iPhone and iPad: the system's folder picker; the chosen folder joins the file system.
  Future<void> pickFolder() async {
    final p = phone;
    if (p == null) return;
    final path = await p.pickFolder();
    if (path == null) return;
    await refreshGrants();
  }

  Future<void> removeFolder(String name) async {
    final path = folderFiles.folders[name];
    if (path == null) return;
    await phone?.removeFolder(path);
    await refreshGrants();
  }

  /// Android: the files live on the shared storage, whose root is the same for every app.
  static String _homeDir(DevicePlatform platform) {
    if (platform == DevicePlatform.android) return '/storage/emulated/0';
    if (platform == DevicePlatform.ios) return '/';
    final e = Platform.environment;
    return (Platform.isWindows ? e['USERPROFILE'] : e['HOME']) ?? Directory.current.path;
  }

  Future<void> load() async {
    switches = NodeSwitches(
      on: await prefs.get(nodeOnPref) == '1',
      exec: await prefs.get(nodeExecPref) != '0',
      fs: await prefs.get(nodeFilesPref) != '0',
      screen: await prefs.get(nodeScreenPref) != '0',
    );
    customName = await prefs.get(nodeNamePref);
    _loaded = true;
    notifyListeners();
  }

  /// At the app's start and whenever a RedGiant is added or removed: links and pairings follow the
  /// switches.
  Future<void> sync() async {
    if (!supported) return;
    if (!_loaded) await load();
    // A phone's first sync knows what the person granted (or it would unpair for nothing).
    if (isPhone && !_grantsRead) await _readGrants();
    final list = servers();
    final ids = {for (final s in list) s.id};
    for (final id in _runners.keys.toList()) {
      if (!ids.contains(id) || !switches.on || abilities.isEmpty) {
        await _runners.remove(id)?.stop();
        states.remove(id);
        _paired.remove(id);
      }
    }
    if (!switches.on || abilities.isEmpty) {
      await _unpairAll(list);
      notifyListeners();
      return;
    }
    for (final s in list) {
      if (await tokens.read(s.id) == null) continue;
      var runner = _runners[s.id];
      if (runner == null) {
        final made = runner = await _makeRunner(s);
        _runners[s.id] = made;
        made.state.addListener(() {
          states[s.id] = made.state.value;
          notifyListeners();
        });
        made.start();
      } else if (runner.state.value.phase == NodeLinkPhase.linked) {
        // Abilities changed under a link that stays up: declared again.
        unawaited(_pair(s).then<void>((_) {}, onError: (Object _) {}));
      }
    }
    notifyListeners();
  }

  Future<void> setOn(bool on) async {
    if (on) guard.resume();
    switches = switches.copyWith(on: on);
    await prefs.set(nodeOnPref, on ? '1' : '0');
    if (on && isPhone) await _readGrants();
    notifyListeners();
    await sync();
  }

  Future<void> setExec(bool on) async {
    switches = switches.copyWith(exec: on);
    await prefs.set(nodeExecPref, on ? '1' : '0');
    notifyListeners();
    await sync();
  }

  Future<void> setFiles(bool on) async {
    switches = switches.copyWith(fs: on);
    await prefs.set(nodeFilesPref, on ? '1' : '0');
    notifyListeners();
    await sync();
  }

  Future<void> setScreen(bool on) async {
    if (on) guard.resume();
    switches = switches.copyWith(screen: on);
    await prefs.set(nodeScreenPref, on ? '1' : '0');
    notifyListeners();
    await sync();
  }

  /// A RedGiant was removed from the app: best effort unpair, its key forgotten.
  Future<void> forget(SavedServer s) async {
    await _runners.remove(s.id)?.stop();
    states.remove(s.id);
    await _unpair(s);
    await tokens.delete(_keyOf(s.id)).catchError((Object _) {});
    notifyListeners();
  }

  /// The app ends: links closed, nothing unpaired (it pairs again at the next start).
  Future<void> stopAll() async {
    screen.dispose();
    for (final r in _runners.values) {
      await r.stop();
    }
    _runners.clear();
  }

  // ---- pairing ----

  static String _keyOf(String serverId) => 'node.identity.$serverId';

  Future<DeviceIdentity> _identity(String serverId) async {
    final seed = await tokens.read(_keyOf(serverId));
    if (seed != null) {
      try {
        return await DeviceIdentity.fromSeed(base64.decode(seed));
      } on FormatException {
        // A new one below.
      }
    }
    final made = await DeviceIdentity.create();
    await tokens.write(_keyOf(serverId), base64.encode(made.seed));
    return made.identity;
  }

  String get _platformName => switch (platform) {
    DevicePlatform.windows => 'windows',
    DevicePlatform.macos => 'macos',
    DevicePlatform.linux => 'linux',
    DevicePlatform.android => 'android',
    DevicePlatform.ios => 'ios',
    DevicePlatform.other => 'other',
  };

  /// Pairs (or declares again) this computer with [s]; returns the server's fingerprint.
  Future<String> _pair(SavedServer s) async {
    final token = await tokens.read(s.id);
    if (token == null) throw const ApiException(401, 'Not signed in to this Rasgeth');
    final id = await _identity(s.id);
    final r = await clientFor(s, token).pairThisApp(
      publicKey: base64.encode(id.raw),
      name: await nodeName(),
      platform: _platformName,
      abilities: abilities.toList()..sort(),
    );
    _paired.add(s.id);
    return r.fingerprint;
  }

  Future<void> _unpair(SavedServer s) async {
    final token = await tokens.read(s.id).then<String?>((v) => v, onError: (Object _) => null);
    if (token == null) return;
    try {
      await clientFor(s, token).unpairThisApp();
    } on Object {
      // Offline or already gone: the server forgets it with the device.
    }
  }

  Future<void> _unpairAll(List<SavedServer> list) async {
    for (final s in list) {
      if (await prefs.get('node.paired.${s.id}') == '1') {
        await _unpair(s);
        await prefs.set('node.paired.${s.id}', null);
      }
    }
  }

  Future<NodeRunner> _makeRunner(SavedServer s) async {
    final identity = await _identity(s.id);
    final NodeFiles files = platform == DevicePlatform.ios ? folderFiles : NodeFiles(home: home);
    final responder = NodeResponder(
      identity: identity,
      serverFingerprint: s.fingerprint ?? '',
      name: await nodeName(),
      files: files,
      exec: NodeExec(
        files: files,
        sh: platform == DevicePlatform.android ? '/system/bin/sh' : '/bin/sh',
      ),
      abilities: () => abilities,
      screen: screen,
      machine: () async => (await machine.get()).toJson(),
    );
    Future<LinkChannel> dial() async {
      if (!_paired.contains(s.id) || responder.serverFingerprint.isEmpty) {
        final fp = await _pair(s);
        // A saved fingerprint wins: another key answering the pairing is not this RedGiant.
        if (s.fingerprint != null && s.fingerprint != fp) {
          throw const SetupChannelException(
            SetupChannelErrorCode.fingerprintChanged,
            'This Rasgeth answered with another key than the one saved',
          );
        }
        responder.serverFingerprint = fp;
        await prefs.set('node.paired.${s.id}', '1');
      }
      final ca = s.caPem;
      final client = ca != null && s.base.scheme == 'https'
          ? HttpClient(context: pinnedContext(ca))
          : null;
      return LinkChannel.dial(
        nodeChannelUrl(s.base),
        identity: identity,
        expect: responder.serverFingerprint,
        httpClient: client,
        idleLimit: idleLimit,
      );
    }

    return NodeRunner(
      dial: dial,
      responder: responder,
      delays: delays,
      onRefused: () => _paired.remove(s.id),
      networkChanges: networkChanges?.call(),
    );
  }
}
