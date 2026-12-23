// Where the app runs from, and whether it updates itself (G41.8b). Only the app installed on its
// own updates itself: Windows' RGCompanion-Setup.exe (its folder has Inno Setup's uninstaller and
// no RedGiant.exe above it) and Linux's install-app.sh (`~/.local/lib/rasgeth-app`, or `$XDG_DATA_HOME/rasgeth-app` for installs before p3.20.2). The copy a
// launcher carries (RedGiant-Setup.exe's app\, RedGiant.app's Helpers) is updated with RedGiant,
// never here; the Mac's app comes only with RedGiant; phones update from their stores.
import '../brand.dart';

class InstallSpot {
  const InstallSpot({required this.system, required this.dir, required this.exe});

  /// 'windows' or 'linux'.
  final String system;

  /// The folder the app is in (replaced whole by an update).
  final String dir;

  /// The executable started after the update.
  final String exe;

  @override
  bool operator ==(Object other) =>
      other is InstallSpot && other.system == system && other.dir == dir && other.exe == exe;

  @override
  int get hashCode => Object.hash(system, dir, exe);

  @override
  String toString() => 'InstallSpot($system, $dir)';
}

String _parent(String path, String sep) {
  final i = path.lastIndexOf(sep);
  return i <= 0 ? path : path.substring(0, i);
}

String _trimEnd(String p, String sep) =>
    p.length > 1 && p.endsWith(sep) ? p.substring(0, p.length - 1) : p;

/// The install this app updates by itself, or null. [system]: `Platform.operatingSystem`;
/// [exePath]: `Platform.resolvedExecutable`; [env]: the process's environment; [exists]: whether a
/// file is there (the tests give a list).
InstallSpot? standaloneSpot({
  required String system,
  required String exePath,
  required Map<String, String> env,
  required bool Function(String path) exists,
}) {
  // Opened by a launcher (G40.12): RedGiant's own copy, whatever the folder.
  if ((env['RGCOMPANION_HANDOFF_FILE'] ?? '').isNotEmpty) return null;
  if ((env['RGCOMPANION_HANDOFF'] ?? '').isNotEmpty) return null;
  switch (system) {
    case 'windows':
      final dir = _parent(exePath, r'\');
      if (dir == exePath || !exePath.toLowerCase().endsWith('\\$kExeName.exe')) return null;
      // Rasgeth-Setup.exe's copy: <Rasgeth>\app\rasgeth-app.exe, Rasgeth.exe one folder up.
      if (exists('${_parent(dir, r'\')}\\Rasgeth.exe')) return null;
      // Rasgeth-App-Setup.exe's folder has its uninstaller.
      if (!exists('$dir\\unins000.exe')) return null;
      return InstallSpot(system: system, dir: dir, exe: exePath);
    case 'linux':
      final dir = _parent(exePath, '/');
      if (dir == exePath || !exePath.endsWith('/$kExeName')) return null;
      final home = env['HOME'] ?? '';
      final xdg = env['XDG_DATA_HOME'] ?? '';
      final data = _trimEnd(xdg.isNotEmpty ? xdg : '$home/.local/share', '/');
      if (!data.startsWith('/')) return null;
      // The program's own folder (p3.20.2), then the old one it shared with the app's data.
      if (home.startsWith('/') && dir == '${_trimEnd(home, '/')}/$kLinuxLibDir') {
        return InstallSpot(system: system, dir: dir, exe: exePath);
      }
      for (final name in kLinuxInstallDirs) {
        if (dir == '$data/$name') return InstallSpot(system: system, dir: dir, exe: exePath);
      }
      return null;
    default:
      return null;
  }
}

/// Whether the app's data folder is the folder the program runs from (installs before p3.20.2:
/// path_provider's `~/.local/share/rasgeth-app` was also where install-app.sh put the program, and
/// every reinstall wiped the settings). The app works the same; the caller logs it.
bool dataIsProgramFolder({required String supportDir, required String exePath}) {
  String trim(String p) => p.length > 1 && p.endsWith('/') ? p.substring(0, p.length - 1) : p;
  final i = exePath.lastIndexOf('/');
  if (i <= 0) return false;
  return trim(supportDir) == exePath.substring(0, i);
}
