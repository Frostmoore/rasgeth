// The app's own short list of commands it never runs, whoever asks. The server (the person's own
// authority, pinned and signed) already read the command with `criticalOf` and asked the person
// about the truly dangerous ones before sending it; that full check is NOT ported to Dart. This
// is the small last guard for what wrecks a computer: wiping a disk or the system's folders.
// It is a table (test/node_refusals_test.dart): change the table first.

/// Folders whose recursive removal leaves the system or the person's data gone.
const _unixTargets = {
  '/',
  '/*',
  '~',
  '~/',
  '~/*',
  r'$home',
  r'$home/',
  r'$home/*',
  r'${home}',
  r'${home}/*',
  '/home',
  '/home/*',
  '/users',
  '/users/*',
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/var',
  '/boot',
  '/opt',
  '/dev',
  '/system',
  '/library',
  '/applications',
};

final _winTargets = RegExp(
  r'^(?:[a-z]:[\\/]?\*?|[a-z]:[\\/](?:windows|users|program files(?: \(x86\))?|programdata)[\\/]?\*?|'
  r'%(?:systemroot|windir|systemdrive|userprofile|homedrive)%[\\/]?\*?|'
  r'\$env:(?:systemroot|windir|systemdrive|userprofile)[\\/]?\*?|\$home[\\/]?\*?|~[\\/]?\*?)$',
);

/// Splits a command into statements and each into words (quotes dropped); lower case.
List<List<String>> _statements(String command) {
  final out = <List<String>>[];
  for (final part in command.split(RegExp(r'[;&|\n\r]+|\$\(|`|\(|\)'))) {
    final words = <String>[];
    for (final m in RegExp(r'''"([^"]*)"|'([^']*)'|(\S+)''').allMatches(part)) {
      words.add((m.group(1) ?? m.group(2) ?? m.group(3) ?? '').toLowerCase());
    }
    if (words.isNotEmpty) out.add(words);
  }
  return out;
}

/// Drops `sudo`, `doas`, `env`, `command`, `nohup`, `time` and the like in front of a command.
List<String> _bare(List<String> words) {
  var i = 0;
  while (i < words.length &&
      const {
        'sudo',
        'doas',
        'env',
        'command',
        'nohup',
        'time',
        'nice',
        'exec',
        'builtin',
      }.contains(words[i])) {
    i++;
    while (i < words.length && words[i].startsWith('-')) {
      i++;
    }
  }
  return words.sublist(i);
}

String? _statement(List<String> raw) {
  final w = _bare(raw);
  if (w.isEmpty) return null;
  final cmd = w.first.split(RegExp(r'[\\/]')).last.replaceAll(RegExp(r'\.(exe|com)$'), '');
  final args = w.sublist(1);
  final flags = args.where((a) => a.startsWith('-') || a.startsWith('/')).toList();
  final targets = args.where((a) => !a.startsWith('-')).toList();
  bool flag(Pattern p) => flags.any((f) => f.contains(p));

  // rm -rf / (any order of the letters, split or long flags).
  if (cmd == 'rm' || cmd == 'rmdir' || cmd == 'unlink' || cmd == 'shred') {
    final recursive =
        args.any((a) => RegExp(r'^-[a-z]*r[a-z]*$').hasMatch(a)) || flag('--recursive');
    if (flag('--no-preserve-root') && targets.any((t) => t == '/' || t == '/*')) {
      return 'removing the root folder';
    }
    if (recursive && targets.any((t) => _unixTargets.contains(t))) {
      return 'removing the system\'s or the home folder for good';
    }
  }
  // Windows: Remove-Item / rd / del on a drive's root or the system folders.
  if ({'remove-item', 'ri', 'rd', 'rmdir', 'del', 'erase', 'rm'}.contains(cmd)) {
    final recursive = flags.any(
      (f) =>
          f == '/s' ||
          f.startsWith('-recurse') ||
          f == '-r' ||
          RegExp(r'^-[a-z]*r[a-z]*$').hasMatch(f),
    );
    final named = <String>[
      ...targets.map((t) => t.replaceAll('"', '')),
      for (var i = 0; i < args.length - 1; i++)
        if (const {'-path', '-literalpath'}.contains(args[i])) args[i + 1],
    ];
    if (recursive && named.any(_winTargets.hasMatch)) {
      return 'removing a drive, the system folders or the home folder for good';
    }
  }
  if (cmd == 'mkfs' || cmd.startsWith('mkfs.') || cmd == 'mke2fs' || cmd == 'wipefs') {
    return 'formatting a disk';
  }
  if (cmd == 'dd' &&
      args.any((a) => RegExp(r'^of=/dev/(sd|hd|vd|xvd|nvme|mmcblk|disk|rdisk)').hasMatch(a))) {
    return 'writing over a disk';
  }
  if (cmd == 'format' && targets.any((t) => RegExp(r'^[a-z]:').hasMatch(t))) {
    return 'formatting a disk';
  }
  if (cmd == 'diskutil' && args.any((a) => a.startsWith('erase') || a == 'partitiondisk')) {
    return 'erasing a disk';
  }
  if (cmd == 'format-volume' ||
      cmd == 'clear-disk' ||
      cmd == 'remove-partition' ||
      cmd == 'initialize-disk') {
    return 'wiping a disk';
  }
  if (cmd == 'diskpart') return 'partitioning disks';
  if (cmd == 'bcdedit' && args.contains('/delete')) return 'removing the boot entries';
  if ((cmd == 'chmod' || cmd == 'chown') &&
      args.any((a) => a == '-r' || a == '--recursive') &&
      targets.any((t) => t == '/' || t == '/*')) {
    return 'changing the rights of the whole system';
  }
  if (cmd == 'reg' &&
      args.contains('delete') &&
      args.any((a) => RegExp(r'^hk(lm|ey_local_machine)').hasMatch(a))) {
    return 'deleting the system registry';
  }
  return null;
}

/// Why [command] is never run here (the app's own guard, whoever asks), or null.
String? hardRefusal(String command) {
  final c = command.toLowerCase();
  if (RegExp(r':\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:').hasMatch(c)) return 'a fork bomb';
  if (RegExp(r'>\s*/dev/(sd|hd|vd|nvme|mmcblk|disk)').hasMatch(c)) return 'writing over a disk';
  for (final s in _statements(command)) {
    final why = _statement(s);
    if (why != null) return why;
  }
  return null;
}
