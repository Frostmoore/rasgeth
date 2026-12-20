// What a computer answers as a node: `fs` (files) and `exec` (commands). Shapes match
// packages/server/src/nodes/serve.ts and remote.ts: `fs` {action: root|read|write|exists|isFile|glob}
// and `exec` {command | file+args, cwd, timeoutMs} giving {stdout, stderr, exitCode, timedOut, root}.
// The root is the person's home; absolute paths are allowed (it is their computer and they switched
// the files on); relative ones start at the home.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'hard_refusals.dart';

/// A refusal or failure the server shows as such: `code` is a NodeError code.
class NodeOpError implements Exception {
  const NodeOpError(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => 'NodeOpError($code): $message';
}

/// Stops what runs for one operation (the server's `cancel`, or the app ending).
class CancelToken {
  final _done = Completer<void>();
  bool get cancelled => _done.isCompleted;
  Future<void> get whenCancelled => _done.future;

  void cancel() {
    if (!_done.isCompleted) _done.complete();
  }
}

const int kOutputCap = 1024 * 1024;
const int kReadCap = 10 * 1024 * 1024;
const int kGlobCap = 5000;
const Duration kDefaultExec = Duration(minutes: 2);
const Duration kLongestExec = Duration(hours: 1);

/// Folders a glob never goes into (the server's `IGNORED_DIRS`).
const _ignored = {'node_modules', '.git', '.hg', '.svn', '.dart_tool', '__pycache__', '.next'};

final _winAbsolute = RegExp(r'^(?:[A-Za-z]:[\\/]|\\\\)');

class NodeFiles {
  NodeFiles({required this.home, bool? windows}) : windows = windows ?? Platform.isWindows;

  final String home;
  final bool windows;

  String get _sep => windows ? r'\' : '/';

  /// The home as the server shows it (forward slashes, so it reads the same everywhere).
  String get root => home.replaceAll(r'\', '/');

  bool isAbsolute(String p) => p.startsWith('/') || _winAbsolute.hasMatch(p);

  /// [p] as a real path: `~` and relative paths start at the home.
  String resolve(String p) {
    var s = p.trim();
    if (s.isEmpty || s == '.' || s == '~') return home;
    if (s.startsWith('~/') || s.startsWith(r'~\')) s = s.substring(2);
    if (isAbsolute(s)) return s;
    return '${home.endsWith(_sep) ? home.substring(0, home.length - 1) : home}$_sep'
        '${s.replaceFirst(RegExp(r'^\.[\\/]'), '')}';
  }

  Future<Map<String, Object?>> run(Map<String, dynamic> b) async {
    final path = '${b['path'] ?? ''}';
    switch (b['action']) {
      case 'root':
        return {'root': root};
      case 'read':
        final f = File(resolve(path));
        if (!await f.exists()) throw NodeOpError('not-found', 'No such file: $path');
        if (await f.length() > kReadCap) {
          throw NodeOpError('invalid', 'The file is larger than ${kReadCap ~/ (1024 * 1024)} MB');
        }
        return {'text': utf8.decode(await f.readAsBytes(), allowMalformed: true)};
      case 'write':
        final content = b['content'];
        if (content is! String) throw const NodeOpError('invalid', 'No content');
        final f = File(resolve(path));
        await f.parent.create(recursive: true);
        await f.writeAsString(content, flush: true);
        return {'ok': true};
      case 'exists':
        final p = resolve(path);
        return {'value': await FileSystemEntity.type(p) != FileSystemEntityType.notFound};
      case 'isFile':
        return {'value': await FileSystemEntity.type(resolve(path)) == FileSystemEntityType.file};
      case 'glob':
        return {
          'files': await glob(
            '${b['pattern'] ?? '**/*'}',
            b['under'] is String ? b['under'] as String : null,
          ),
        };
      default:
        throw const NodeOpError('invalid', 'Unknown file action');
    }
  }

  /// Files under [under] (default: the home) matching [pattern] (`*`, `**`, `?`), sorted, with
  /// forward slashes: relative to the home inside it, absolute outside it.
  Future<List<String>> glob(String pattern, String? under) async {
    final base = Directory(resolve(under ?? ''));
    if (!await base.exists()) return const [];
    final re = globToRegExp(pattern.replaceAll(r'\', '/'));
    final out = <String>[];
    final basePath = base.path.replaceAll(r'\', '/').replaceFirst(RegExp(r'/+$'), '');
    final homePath = root.replaceFirst(RegExp(r'/+$'), '');
    Future<void> walk(Directory d) async {
      if (out.length >= kGlobCap) return;
      try {
        await for (final e in d.list(followLinks: false)) {
          final p = e.path.replaceAll(r'\', '/');
          final name = p.substring(p.lastIndexOf('/') + 1);
          if (e is Directory) {
            if (!_ignored.contains(name)) await walk(e);
          } else if (e is File) {
            final rel = p.substring(basePath.length + 1);
            if (re.hasMatch(rel)) {
              out.add(p.startsWith('$homePath/') ? p.substring(homePath.length + 1) : p);
            }
          }
          if (out.length >= kGlobCap) return;
        }
      } on FileSystemException {
        // A folder we may not read: skipped.
      }
    }

    await walk(base);
    out.sort();
    return out;
  }
}

/// `**` crosses folders, `*` and `?` do not; the rest is literal.
RegExp globToRegExp(String glob) {
  final b = StringBuffer('^');
  for (var i = 0; i < glob.length; i++) {
    final ch = glob[i];
    if (ch == '*') {
      if (i + 1 < glob.length && glob[i + 1] == '*') {
        i++;
        if (i + 1 < glob.length && glob[i + 1] == '/') {
          i++;
          b.write('(?:.*/)?');
        } else {
          b.write('.*');
        }
      } else {
        b.write('[^/]*');
      }
    } else if (ch == '?') {
      b.write('[^/]');
    } else {
      b.write(RegExp.escape(ch));
    }
  }
  return RegExp('$b\$');
}

/// How a command is started: the system's shell, or a program with its arguments (no shell).
typedef Spawn = Future<Process> Function(String exe, List<String> args, {String? cwd});

class NodeExec {
  NodeExec({
    required this.files,
    bool? windows,
    Spawn? spawn,
    this.outputCap = kOutputCap,
    this.sh = '/bin/sh',
  }) : windows = windows ?? Platform.isWindows,
       _spawn = spawn ?? _spawnDefault;

  final NodeFiles files;
  final bool windows;
  final int outputCap;
  final Spawn _spawn;

  /// The system's shell (Android has none at /bin/sh: `/system/bin/sh`, toybox).
  final String sh;

  static Future<Process> _spawnDefault(String exe, List<String> args, {String? cwd}) =>
      Process.start(exe, args, workingDirectory: cwd);

  (String, List<String>) shellFor(String command) => windows
      ? (
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $command',
          ],
        )
      : (sh, ['-c', command]);

  Future<Map<String, Object?>> run(Map<String, dynamic> b, CancelToken cancel) async {
    final String exe;
    final List<String> args;
    final String text;
    if (b['command'] is String) {
      text = b['command'] as String;
      if (text.trim().isEmpty) throw const NodeOpError('invalid', 'No command');
      (exe, args) = shellFor(text);
    } else if (b['file'] is String) {
      exe = b['file'] as String;
      args = [for (final a in (b['args'] is List ? b['args'] as List : const [])) '$a'];
      text = [exe, ...args].join(' ');
    } else {
      throw const NodeOpError('invalid', 'No command');
    }
    final why = hardRefusal(text);
    if (why != null) {
      throw NodeOpError('refused', 'Never done on this computer, whoever asks ($why): refused');
    }
    final cwd = b['cwd'] is String && (b['cwd'] as String).isNotEmpty
        ? files.resolve(b['cwd'] as String)
        : files.home;
    if (!await Directory(cwd).exists()) {
      throw NodeOpError('invalid', 'The folder does not exist: $cwd');
    }
    final ms = ((b['timeoutMs'] as num?)?.toInt() ?? kDefaultExec.inMilliseconds).clamp(
      1000,
      kLongestExec.inMilliseconds,
    );
    final Process p;
    try {
      p = await _spawn(exe, args, cwd: cwd);
    } on ProcessException catch (e) {
      throw NodeOpError('invalid', 'Could not start $exe: ${e.message}');
    }
    unawaited(p.stdin.close().catchError((Object _) {}));
    final out = _Capture(outputCap);
    final err = _Capture(outputCap);
    final drained = Future.wait([p.stdout.forEach(out.add), p.stderr.forEach(err.add)]);
    var timedOut = false;
    final timer = Timer(Duration(milliseconds: ms), () {
      timedOut = true;
      unawaited(killTree(p.pid, windows: windows));
    });
    unawaited(
      cancel.whenCancelled.then((_) {
        unawaited(killTree(p.pid, windows: windows));
      }),
    );
    final code = await p.exitCode;
    timer.cancel();
    // What the children keep open must not hold the answer: the pipes get a moment to drain.
    await drained
        .timeout(const Duration(seconds: 2), onTimeout: () => const [])
        .catchError((Object _) => const <void>[]);
    return {
      'stdout': out.text('stdout'),
      'stderr': err.text('stderr'),
      'exitCode': timedOut || cancel.cancelled ? null : code,
      'timedOut': timedOut,
      'root': files.root,
    };
  }
}

/// Keeps the first [cap] bytes of a stream, drains the rest, and says it was cut.
class _Capture {
  _Capture(this.cap);

  final int cap;
  final _bytes = BytesBuilder(copy: false);
  int _total = 0;

  void add(List<int> d) {
    _total += d.length;
    final room = cap - _bytes.length;
    if (room > 0) _bytes.add(d.length <= room ? d : d.sublist(0, room));
  }

  String text(String what) {
    final s = utf8.decode(_bytes.toBytes(), allowMalformed: true);
    return _total > cap ? '$s\n[$what cut: $_total bytes, the first $cap kept]' : s;
  }
}

/// Ends a process and everything it started: `taskkill /T` on Windows, the children found by
/// `pgrep -P` elsewhere (collected before the parent goes, so none is orphaned unseen).
Future<void> killTree(int pid, {required bool windows}) async {
  try {
    if (windows) {
      await Process.run('taskkill', ['/PID', '$pid', '/T', '/F']);
      return;
    }
    final all = <int>[pid];
    for (var i = 0; i < all.length && all.length < 500; i++) {
      final r = await Process.run('pgrep', ['-P', '${all[i]}']);
      if (r.exitCode == 0) {
        all.addAll('${r.stdout}'.split(RegExp(r'\s+')).map(int.tryParse).whereType<int>());
      }
    }
    for (final p in all) {
      Process.killPid(p, ProcessSignal.sigkill);
    }
  } on Object {
    Process.killPid(pid, ProcessSignal.sigkill);
  }
}
