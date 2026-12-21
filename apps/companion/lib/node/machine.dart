// What this machine is (3.19.1): the facts the node's `status` carries so that Rasgeth, and every
// agent, knows the computer or phone behind the app without asking. Collected cheaply, cached for
// a minute. The parsers are pure functions (tested as tables); only [MachineProbe] touches the system.
//
// Numbers are integers only: the envelope signing prints numbers the way JavaScript does
// (see envelope.dart), and a double such as `100.0` would break the signature.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import '../api/types.dart' show DevicePlatform;
import 'phone/bridge.dart';

class MachineDisk {
  const MachineDisk(this.mount, this.totalGb, this.freeGb);

  final String mount;
  final int totalGb;
  final int freeGb;

  Map<String, Object?> toJson() => {'mount': mount, 'totalGb': totalGb, 'freeGb': freeGb};

  @override
  bool operator ==(Object other) =>
      other is MachineDisk &&
      other.mount == mount &&
      other.totalGb == totalGb &&
      other.freeGb == freeGb;

  @override
  int get hashCode => Object.hash(mount, totalGb, freeGb);

  @override
  String toString() => '$mount $freeGb/$totalGb GB';
}

class MachineAddress {
  const MachineAddress(this.kind, this.address, [this.name]);

  /// `lan`, `tailscale` or `other`.
  final String kind;
  final String address;
  final String? name;

  Map<String, Object?> toJson() => {'kind': kind, 'address': address, 'name': ?name};

  @override
  bool operator ==(Object other) =>
      other is MachineAddress &&
      other.kind == kind &&
      other.address == address &&
      other.name == name;

  @override
  int get hashCode => Object.hash(kind, address, name);

  @override
  String toString() => '$kind $address';
}

class MachineScreen {
  const MachineScreen(this.width, this.height, [this.scale]);

  final int width;
  final int height;
  final int? scale;

  Map<String, Object?> toJson() => {'width': width, 'height': height, 'scale': ?scale};
}

class MachineFacts {
  const MachineFacts({
    required this.hostname,
    required this.os,
    this.osVersion,
    this.arch,
    this.model,
    this.cpu,
    this.cores,
    this.ramMb,
    this.ramFreeMb,
    this.disks = const [],
    this.user,
    this.home,
    this.addresses = const [],
    this.screens = const [],
    this.batteryPercent,
    this.charging = false,
  });

  final String hostname;
  final String os;
  final String? osVersion;
  final String? arch;
  final String? model;
  final String? cpu;
  final int? cores;
  final int? ramMb;
  final int? ramFreeMb;
  final List<MachineDisk> disks;
  final String? user;
  final String? home;
  final List<MachineAddress> addresses;
  final List<MachineScreen> screens;
  final int? batteryPercent;
  final bool charging;

  /// The shape the server validates (`machine` in the node's status answer).
  Map<String, Object?> toJson() => {
    'hostname': hostname,
    'os': os,
    'osVersion': ?osVersion,
    'arch': ?arch,
    'model': ?model,
    'cpu': ?cpu,
    'cores': ?cores,
    'ramMb': ?ramMb,
    'ramFreeMb': ?ramFreeMb,
    if (disks.isNotEmpty) 'disks': [for (final d in disks) d.toJson()],
    'user': ?user,
    'home': ?home,
    if (addresses.isNotEmpty) 'addresses': [for (final a in addresses) a.toJson()],
    if (screens.isNotEmpty) 'screens': [for (final s in screens) s.toJson()],
    if (batteryPercent != null) 'battery': {'percent': batteryPercent, 'charging': charging},
  };

  MachineFacts copyWith({
    String? hostname,
    List<MachineAddress>? addresses,
    List<MachineScreen>? screens,
    String? user,
    String? home,
  }) => MachineFacts(
    hostname: hostname ?? this.hostname,
    os: os,
    osVersion: osVersion,
    arch: arch,
    model: model,
    cpu: cpu,
    cores: cores,
    ramMb: ramMb,
    ramFreeMb: ramFreeMb,
    disks: disks,
    user: user ?? this.user,
    home: home ?? this.home,
    addresses: addresses ?? this.addresses,
    screens: screens ?? this.screens,
    batteryPercent: batteryPercent,
    charging: charging,
  );
}

// ---------------------------------------------------------------------------------------------
// Pure parsers
// ---------------------------------------------------------------------------------------------

String? _clean(Object? v) {
  final s = '${v ?? ''}'.trim();
  return s.isEmpty || s == 'null' ? null : s;
}

int? _int(Object? v) {
  if (v is num) return v.round();
  return int.tryParse('${v ?? ''}'.trim());
}

/// «Ubuntu 24.04» from `/etc/os-release`, with `VERSION_ID` as the second result.
({String os, String? version}) parseOsRelease(String text) {
  final m = <String, String>{};
  for (final line in const LineSplitter().convert(text)) {
    final i = line.indexOf('=');
    if (i <= 0 || line.startsWith('#')) continue;
    var v = line.substring(i + 1).trim();
    if (v.length >= 2 &&
        (v.startsWith('"') && v.endsWith('"') || v.startsWith("'") && v.endsWith("'"))) {
      v = v.substring(1, v.length - 1);
    }
    m[line.substring(0, i).trim()] = v;
  }
  final name = m['NAME'] ?? m['ID'] ?? 'Linux';
  final version = m['VERSION_ID'];
  if (version != null && version.isNotEmpty) return (os: '$name $version', version: version);
  final pretty = m['PRETTY_NAME'];
  return (os: pretty ?? name, version: null);
}

/// `/proc/meminfo` → total and available RAM in MB.
({int? totalMb, int? freeMb}) parseMeminfo(String text) {
  int? kb(String key) {
    final m = RegExp('^$key:\\s+(\\d+)', multiLine: true).firstMatch(text);
    return m == null ? null : int.parse(m.group(1)!);
  }

  final total = kb('MemTotal');
  final avail = kb('MemAvailable') ?? kb('MemFree');
  return (
    totalMb: total == null ? null : total ~/ 1024,
    freeMb: avail == null ? null : avail ~/ 1024,
  );
}

/// The CPU's name from `/proc/cpuinfo` (the first «model name», or «Hardware» on ARM boards).
String? parseCpuinfo(String text) {
  for (final key in const ['model name', 'Hardware', 'Model']) {
    final m = RegExp('^$key\\s*:\\s*(.+)\$', multiLine: true).firstMatch(text);
    if (m != null) return m.group(1)!.trim();
  }
  return null;
}

/// `df -kP` → the real disks: devices under `/dev/`, once each, system volumes left out.
List<MachineDisk> parseDf(String text) {
  final out = <MachineDisk>[];
  final seen = <String>{};
  for (final line in const LineSplitter().convert(text).skip(1)) {
    final p = line.trim().split(RegExp(r'\s+'));
    if (p.length < 6) continue;
    final dev = p[0];
    final mount = p.sublist(5).join(' ');
    if (!dev.startsWith('/dev/') || dev.startsWith('/dev/loop')) continue;
    if (mount.startsWith('/System/Volumes') ||
        mount.startsWith('/private') ||
        mount.startsWith('/snap') ||
        mount.startsWith('/boot/efi') ||
        mount.startsWith('/var/lib/docker')) {
      continue;
    }
    final total = int.tryParse(p[1]);
    final avail = int.tryParse(p[3]);
    if (total == null || avail == null || total <= 0 || !seen.add(dev)) continue;
    out.add(MachineDisk(mount, _gb(total * 1024), _gb(avail * 1024)));
  }
  return out;
}

int _gb(num bytes) => (bytes / (1024 * 1024 * 1024)).round();

/// `sw_vers` → «macOS 15.2».
({String os, String? version}) parseSwVers(String text) {
  String? field(String key) {
    final m = RegExp('^$key:\\s*(.+)\$', multiLine: true).firstMatch(text);
    return m?.group(1)?.trim();
  }

  final name = field('ProductName') ?? 'macOS';
  final v = field('ProductVersion');
  return (os: v == null ? name : '${name == 'Mac OS X' ? 'macOS' : name} $v', version: v);
}

/// `vm_stat` → free RAM in MB (free + inactive + speculative pages).
int? parseVmStat(String text) {
  final size = RegExp(r'page size of (\d+) bytes').firstMatch(text);
  if (size == null) return null;
  int pages(String key) {
    final m = RegExp('^Pages $key:\\s+(\\d+)', multiLine: true).firstMatch(text);
    return m == null ? 0 : int.parse(m.group(1)!);
  }

  final n = pages('free') + pages('inactive') + pages('speculative');
  return n * int.parse(size.group(1)!) ~/ (1024 * 1024);
}

/// `pmset -g batt` → percent and charging.
({int percent, bool charging})? parsePmset(String text) {
  final m = RegExp(r'(\d+)%;\s*([A-Za-z ]+)').firstMatch(text);
  if (m == null) return null;
  final state = m.group(2)!.trim().toLowerCase();
  return (
    percent: int.parse(m.group(1)!),
    charging: state == 'charging' || state == 'charged' || state == 'finishing charge',
  );
}

/// The Windows script's JSON (see [windowsScript]) → facts. `Caption` is «Microsoft Windows 10
/// Pro»; with the feature release («22H2») it becomes «Windows 10 Pro 22H2».
MachineFacts? parseWindowsJson(String text, {required String hostname}) {
  final Object? j;
  try {
    j = jsonDecode(text.trim());
  } on FormatException {
    return null;
  }
  if (j is! Map) return null;
  var caption = _clean(j['caption']) ?? 'Windows';
  caption = caption.replaceFirst(RegExp(r'^Microsoft\s+'), '');
  final display = _clean(j['display']);
  final disks = <MachineDisk>[];
  final raw = j['disks'];
  for (final d in raw is List ? raw : (raw is Map ? [raw] : const [])) {
    if (d is! Map) continue;
    final total = _int(d['size']);
    final free = _int(d['free']);
    final id = _clean(d['id']);
    if (id == null || total == null || free == null || total <= 0) continue;
    disks.add(MachineDisk('$id\\', _gb(total), _gb(free)));
  }
  final maker = _clean(j['maker']);
  final model = _clean(j['model']);
  final modelName = [?maker, ?model].join(' ').trim();
  final totalKb = _int(j['totalKb']);
  final freeKb = _int(j['freeKb']);
  final battery = _int(j['battery']);
  return MachineFacts(
    hostname: hostname,
    os: display == null ? caption : '$caption $display',
    osVersion: _clean(j['version']),
    arch: _clean(j['arch']),
    model: modelName.isEmpty ? null : modelName,
    cpu: _clean(j['cpu']),
    cores: _int(j['cores']),
    ramMb: totalKb == null ? null : totalKb ~/ 1024,
    ramFreeMb: freeKb == null ? null : freeKb ~/ 1024,
    disks: disks,
    batteryPercent: battery,
    // Win32_Battery.BatteryStatus: 2 = on mains, 6..9 = charging.
    charging: const {2, 6, 7, 8, 9}.contains(_int(j['batteryStatus'])),
  );
}

/// One PowerShell call for everything Windows knows about itself.
const String windowsScript = r'''
$ErrorActionPreference = 'SilentlyContinue'
$o = Get-CimInstance Win32_OperatingSystem
$c = Get-CimInstance Win32_Processor | Select-Object -First 1
$s = Get-CimInstance Win32_ComputerSystem
$b = Get-CimInstance Win32_Battery | Select-Object -First 1
$v = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion')
$d = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { @{ id = $_.DeviceID; size = $_.Size; free = $_.FreeSpace } })
@{
  caption = $o.Caption; version = $o.Version; display = $v.DisplayVersion; arch = $env:PROCESSOR_ARCHITECTURE
  maker = $s.Manufacturer; model = $s.Model; cpu = $c.Name; cores = $s.NumberOfLogicalProcessors
  totalKb = $o.TotalVisibleMemorySize; freeKb = $o.FreePhysicalMemory
  battery = $b.EstimatedChargeRemaining; batteryStatus = $b.BatteryStatus; disks = $d
} | ConvertTo-Json -Depth 4 -Compress
''';

/// The tailscale range, 100.64.0.0/10.
bool isTailscaleAddress(String address) {
  final p = address.split('.');
  if (p.length != 4) return false;
  final a = int.tryParse(p[0]);
  final b = int.tryParse(p[1]);
  return a == 100 && b != null && b >= 64 && b <= 127;
}

/// `lan` for a private address, `tailscale` for the tailscale range (or a tailscale-named
/// interface), `other` for the rest. Null for addresses that are no use (loopback, link-local).
MachineAddress? classifyAddress(String interfaceName, String address) {
  if (address.startsWith('127.') || address.startsWith('169.254.') || address.contains(':')) {
    return null;
  }
  final n = interfaceName.toLowerCase();
  final p = address.split('.').map(int.tryParse).toList();
  if (p.length != 4 || p.any((x) => x == null)) return null;
  if (isTailscaleAddress(address)) return MachineAddress('tailscale', address, interfaceName);
  if (n.contains('tailscale')) return MachineAddress('tailscale', address, interfaceName);
  final private =
      p[0] == 10 || (p[0] == 172 && p[1]! >= 16 && p[1]! <= 31) || (p[0] == 192 && p[1] == 168);
  return MachineAddress(private ? 'lan' : 'other', address, interfaceName);
}

/// «HyperOS 2» from `ro.mi.os.version.name` («OS2.0.4.0»), «MIUI 14» from `ro.miui.ui.version.name`
/// («V140»); null when the phone is not a Xiaomi one.
String? xiaomiSystemName({String? hyperOs, String? miui}) {
  final h = RegExp(r'^OS(\d+)').firstMatch((hyperOs ?? '').trim());
  if (h != null) return 'HyperOS ${h.group(1)}';
  final m = RegExp(r'^V(\d{2,3})').firstMatch((miui ?? '').trim());
  if (m != null) {
    final n = m.group(1)!;
    return 'MIUI ${n.length == 3 ? n.substring(0, 2) : n}';
  }
  return null;
}

/// The phone's name as the person knows it («POCO F7 Pro»): the marketing name, else the model,
/// with the maker in front when the model does not already say it.
String phoneModelName(Map<String, Object?> f) {
  final market = _clean(f['marketName']);
  if (market != null) return market;
  final model = _clean(f['model']) ?? 'Phone';
  final maker = _clean(f['manufacturer']);
  if (maker == null || model.toLowerCase().startsWith(maker.toLowerCase())) return model;
  final cap = maker[0].toUpperCase() + maker.substring(1);
  return '$cap $model';
}

/// The phone's raw facts (Kotlin or Swift) → [MachineFacts].
MachineFacts phoneFacts(Map<String, Object?> f, {required bool ios, required String hostname}) {
  final release = _clean(f['release']);
  final String os;
  if (ios) {
    os = '${_clean(f['systemName']) ?? 'iOS'} ${release ?? ''}'.trim();
  } else {
    final vendor = xiaomiSystemName(hyperOs: _clean(f['hyperOs']), miui: _clean(f['miui']));
    os = ['Android', ?release, if (vendor != null) '($vendor)'].join(' ');
  }
  final total = _int(f['diskTotalBytes']);
  final free = _int(f['diskFreeBytes']);
  final w = _int(f['width']);
  final h = _int(f['height']);
  final density = f['density'];
  final percent = _int(f['batteryPercent']);
  return MachineFacts(
    hostname: hostname,
    os: os,
    osVersion: release,
    arch: _clean(f['abi']),
    model: phoneModelName(f),
    cpu: _clean(f['hardware']),
    cores: _int(f['cores']),
    ramMb: _int(f['totalMb']),
    ramFreeMb: _int(f['freeMb']),
    disks: total == null || total <= 0 ? const [] : [MachineDisk('/', _gb(total), _gb(free ?? 0))],
    screens: w == null || h == null || w <= 0
        ? const []
        : [MachineScreen(w, h, density is num ? density.round() : null)],
    batteryPercent: percent,
    charging: f['charging'] == true,
  );
}

// ---------------------------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------------------------

/// Runs a program and returns its standard output (null when it failed).
typedef RunProgram = Future<String?> Function(String exe, List<String> args);

Future<String?> runProgram(String exe, List<String> args) async {
  try {
    final r = await Process.run(
      exe,
      args,
      stdoutEncoding: const Utf8Codec(allowMalformed: true),
    ).timeout(const Duration(seconds: 20));
    return r.exitCode == 0 ? '${r.stdout}' : null;
  } on Object {
    return null;
  }
}

Future<String?> _readFile(String path) async {
  try {
    return await File(path).readAsString();
  } on Object {
    return null;
  }
}

List<MachineScreen> _flutterScreens() {
  try {
    return [
      for (final d in ui.PlatformDispatcher.instance.displays)
        if (d.size.width > 0)
          MachineScreen(d.size.width.round(), d.size.height.round(), d.devicePixelRatio.round()),
    ];
  } on Object {
    return const [];
  }
}

Future<List<MachineAddress>> _systemAddresses() async {
  try {
    final out = <MachineAddress>[];
    for (final i in await NetworkInterface.list(type: InternetAddressType.IPv4)) {
      for (final a in i.addresses) {
        final c = classifyAddress(i.name, a.address);
        if (c != null) out.add(c);
      }
    }
    // LAN first, then Tailscale, then the rest.
    const order = {'lan': 0, 'tailscale': 1, 'other': 2};
    out.sort((a, b) => order[a.kind]!.compareTo(order[b.kind]!));
    return out;
  } on Object {
    return const [];
  }
}

/// Collects [MachineFacts] for this machine and keeps them for [ttl]. Every system touch is
/// injectable, so tests run it on a fake machine.
class MachineProbe {
  MachineProbe({
    required this.platform,
    this.phone,
    RunProgram? run,
    Future<String?> Function(String path)? readFile,
    Map<String, String>? environment,
    String? hostname,
    Future<List<MachineAddress>> Function()? addresses,
    List<MachineScreen> Function()? screens,
    DateTime Function()? now,
    this.ttl = const Duration(seconds: 60),
  }) : _run = run ?? runProgram,
       _read = readFile ?? _readFile,
       _env = environment ?? Platform.environment,
       _hostname = hostname,
       _addresses = addresses ?? _systemAddresses,
       _screens = screens ?? _flutterScreens,
       _now = now ?? DateTime.now;

  final DevicePlatform platform;
  final PhoneBridge? phone;
  final Duration ttl;
  final RunProgram _run;
  final Future<String?> Function(String path) _read;
  final Map<String, String> _env;
  final String? _hostname;
  final Future<List<MachineAddress>> Function() _addresses;
  final List<MachineScreen> Function() _screens;
  final DateTime Function() _now;

  MachineFacts? _cached;
  DateTime? _at;
  Future<MachineFacts>? _running;

  bool get _isPhone => platform == DevicePlatform.android || platform == DevicePlatform.ios;

  String get _host {
    if (_hostname != null) return _hostname;
    try {
      return Platform.localHostname;
    } on Object {
      return '';
    }
  }

  /// The facts, at most [ttl] old.
  Future<MachineFacts> get({bool fresh = false}) {
    final c = _cached;
    final at = _at;
    if (!fresh && c != null && at != null && _now().difference(at) < ttl) return Future.value(c);
    return _running ??= _collect().whenComplete(() => _running = null);
  }

  /// The name this machine goes by on the server: the computer's name, or the phone's model.
  /// Null when it cannot be told (the caller keeps its own default).
  Future<String?> name() async {
    try {
      if (_isPhone && phone != null) {
        final f = await phone!.machine();
        if (f.isEmpty) return null;
        return phoneModelName(f);
      }
      final h = _host.trim();
      return h.isEmpty ? null : h;
    } on Object {
      return null;
    }
  }

  Future<MachineFacts> _collect() async {
    MachineFacts facts;
    try {
      facts = await _collectPlatform();
    } on Object {
      facts = MachineFacts(hostname: _host, os: _fallbackOs());
    }
    facts = facts.copyWith(
      addresses: await _addresses(),
      screens: facts.screens.isEmpty ? _screens() : facts.screens,
      user: facts.user ?? _env['USERNAME'] ?? _env['USER'],
      home: facts.home ?? (platform == DevicePlatform.windows ? _env['USERPROFILE'] : _env['HOME']),
    );
    _cached = facts;
    _at = _now();
    return facts;
  }

  String _fallbackOs() => switch (platform) {
    DevicePlatform.windows => 'Windows',
    DevicePlatform.macos => 'macOS',
    DevicePlatform.linux => 'Linux',
    DevicePlatform.android => 'Android',
    DevicePlatform.ios => 'iOS',
    DevicePlatform.other => 'Unknown',
  };

  Future<MachineFacts> _collectPlatform() async {
    if (_isPhone && phone != null) {
      final f = await phone!.machine();
      final host = await name() ?? _host;
      if (f.isNotEmpty) {
        return phoneFacts(f, ios: platform == DevicePlatform.ios, hostname: host);
      }
      return MachineFacts(hostname: host, os: _fallbackOs());
    }
    return switch (platform) {
      DevicePlatform.windows => await _windows(),
      DevicePlatform.macos => await _mac(),
      _ => await _linux(),
    };
  }

  Future<MachineFacts> _windows() async {
    final out = await _run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      windowsScript,
    ]);
    final facts = out == null ? null : parseWindowsJson(out, hostname: _host);
    if (facts == null)
      return MachineFacts(hostname: _host, os: 'Windows', arch: _env['PROCESSOR_ARCHITECTURE']);
    return facts;
  }

  Future<MachineFacts> _mac() async {
    Future<String?> sysctl(String key) async => (await _run('sysctl', ['-n', key]))?.trim();
    final sw = await _run('sw_vers', const []);
    final os = sw == null ? (os: 'macOS', version: null as String?) : parseSwVers(sw);
    final mem = int.tryParse(await sysctl('hw.memsize') ?? '');
    final vm = await _run('vm_stat', const []);
    final df = await _run('df', ['-kP']);
    final batt = await _run('pmset', ['-g', 'batt']);
    final b = batt == null ? null : parsePmset(batt);
    return MachineFacts(
      hostname: _host,
      os: os.os,
      osVersion: os.version,
      arch: (await _run('uname', ['-m']))?.trim(),
      model: await sysctl('hw.model'),
      cpu: await sysctl('machdep.cpu.brand_string'),
      cores: int.tryParse(await sysctl('hw.ncpu') ?? ''),
      ramMb: mem == null ? null : mem ~/ (1024 * 1024),
      ramFreeMb: vm == null ? null : parseVmStat(vm),
      disks: df == null ? const [] : parseDf(df),
      batteryPercent: b?.percent,
      charging: b?.charging ?? false,
    );
  }

  Future<MachineFacts> _linux() async {
    final rel = await _read('/etc/os-release') ?? await _read('/usr/lib/os-release');
    final os = rel == null ? (os: 'Linux', version: null as String?) : parseOsRelease(rel);
    final mem = await _read('/proc/meminfo');
    final m = mem == null ? null : parseMeminfo(mem);
    final cpuinfo = await _read('/proc/cpuinfo');
    final df = await _run('df', ['-kP']);
    final model = (await _read('/sys/devices/virtual/dmi/id/product_name'))?.trim();
    final capacity = int.tryParse(
      (await _read('/sys/class/power_supply/BAT0/capacity'))?.trim() ?? '',
    );
    final state = (await _read('/sys/class/power_supply/BAT0/status'))?.trim();
    return MachineFacts(
      hostname: _host,
      os: os.os,
      osVersion: os.version,
      arch: (await _run('uname', ['-m']))?.trim(),
      model: model == null || model.isEmpty ? null : model,
      cpu: cpuinfo == null ? null : parseCpuinfo(cpuinfo),
      cores: cpuinfo == null
          ? null
          : RegExp(r'^processor\s*:', multiLine: true).allMatches(cpuinfo).length.clamp(1, 100000),
      ramMb: m?.totalMb,
      ramFreeMb: m?.freeMb,
      disks: df == null ? const [] : parseDf(df),
      batteryPercent: capacity,
      charging: state == 'Charging' || state == 'Full',
    );
  }
}
