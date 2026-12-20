// 3.19: the computer's answers to `fs` and `exec` (lib/node/ops.dart), on a throwaway home.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/node/ops.dart';

void main() {
  late Directory home;
  late NodeFiles files;
  late NodeExec exec;

  setUp(() async {
    home = await Directory.systemTemp.createTemp('rg-node-home');
    files = NodeFiles(home: home.path);
    exec = NodeExec(files: files, outputCap: 200);
  });
  tearDown(() => home.delete(recursive: true));

  group('fs', () {
    test('root is the home; relative paths start there, absolute ones are allowed', () async {
      expect((await files.run({'action': 'root'}))['root'], home.path);
      await files.run({'action': 'write', 'path': 'a/b/c.txt', 'content': 'ciao è\n'});
      expect(File('${home.path}/a/b/c.txt').readAsStringSync(), 'ciao è\n');
      expect((await files.run({'action': 'read', 'path': 'a/b/c.txt'}))['text'], 'ciao è\n');
      expect((await files.run({'action': 'read', 'path': '~/a/b/c.txt'}))['text'], 'ciao è\n');
      expect(
        (await files.run({'action': 'read', 'path': '${home.path}/a/b/c.txt'}))['text'],
        'ciao è\n',
      );
      // Outside the home, by absolute path.
      final out = await Directory.systemTemp.createTemp('rg-node-out');
      addTearDown(() => out.delete(recursive: true));
      await files.run({'action': 'write', 'path': '${out.path}/x.txt', 'content': 'x'});
      expect(File('${out.path}/x.txt').existsSync(), isTrue);
    });

    test('exists, isFile, missing files and bad requests', () async {
      await files.run({'action': 'write', 'path': 'f.txt', 'content': ''});
      Directory('${home.path}/d').createSync();
      Future<Object?> v(String a, String p) async =>
          (await files.run({'action': a, 'path': p}))['value'];
      expect(await v('exists', 'f.txt'), isTrue);
      expect(await v('exists', 'd'), isTrue);
      expect(await v('exists', 'nope'), isFalse);
      expect(await v('isFile', 'f.txt'), isTrue);
      expect(await v('isFile', 'd'), isFalse);
      await expectLater(
        files.run({'action': 'read', 'path': 'nope'}),
        throwsA(isA<NodeOpError>().having((e) => e.code, 'code', 'not-found')),
      );
      await expectLater(files.run({'action': 'write', 'path': 'x'}), throwsA(isA<NodeOpError>()));
      await expectLater(files.run({'action': 'burn'}), throwsA(isA<NodeOpError>()));
    });

    test('glob: files only, sorted, relative to the home, no node_modules or .git', () async {
      for (final p in [
        'src/a.ts',
        'src/deep/b.ts',
        'src/c.js',
        'node_modules/x/y.ts',
        '.git/z.ts',
        'top.ts',
      ]) {
        await files.run({'action': 'write', 'path': p, 'content': ''});
      }
      Future<List<Object?>> g(String pat, [String? under]) async =>
          (await files.run({'action': 'glob', 'pattern': pat, 'under': under}))['files']!
              as List<Object?>;
      expect(await g('**/*.ts'), ['src/a.ts', 'src/deep/b.ts', 'top.ts']);
      expect(await g('*.ts'), ['top.ts']);
      expect(await g('**/*.ts', 'src'), ['src/a.ts', 'src/deep/b.ts']);
      expect(await g('src/*'), ['src/a.ts', 'src/c.js']);
      expect(await g('**/*.nothing'), isEmpty);
    });
  });

  group('exec', () {
    test('a command: output, exit code, the home as folder, a cwd', () async {
      Directory('${home.path}/sub').createSync();
      final r = await exec.run({'command': 'pwd; echo err >&2; exit 3'}, CancelToken());
      expect((r['stdout']! as String).trim(), home.path);
      expect((r['stderr']! as String).trim(), 'err');
      expect(r['exitCode'], 3);
      expect(r['timedOut'], false);
      expect(r['root'], home.path);
      final s = await exec.run({'command': 'pwd', 'cwd': 'sub'}, CancelToken());
      expect((s['stdout']! as String).trim(), '${home.path}/sub');
    }, skip: Platform.isWindows);

    test('a file with arguments runs without a shell', () async {
      final r = await exec.run({
        'file': 'echo',
        'args': ['a b', r'$HOME'],
      }, CancelToken());
      expect((r['stdout']! as String).trim(), r'a b $HOME');
    }, skip: Platform.isWindows);

    test('the timeout stops it and says so', () async {
      final t = Stopwatch()..start();
      final r = await exec.run({
        'command': 'echo before; sleep 30',
        'timeoutMs': 1000,
      }, CancelToken());
      expect(r['timedOut'], true);
      expect(r['exitCode'], isNull);
      expect(r['stdout'], contains('before'));
      expect(t.elapsed, lessThan(const Duration(seconds: 10)));
    }, skip: Platform.isWindows);

    test('output beyond the cap is cut and says it was', () async {
      final r = await exec.run({'command': 'head -c 5000 /dev/zero | tr "\\0" a'}, CancelToken());
      final out = r['stdout']! as String;
      expect(out, contains('[stdout cut: 5000 bytes, the first 200 kept]'));
      expect(out.indexOf('a' * 200), 0);
      expect(out.contains('a' * 201), isFalse);
    }, skip: Platform.isWindows);

    test('cancel kills the command and what it started', () async {
      final pidFile = '${home.path}/child.pid';
      final cancel = CancelToken();
      final run = exec.run({
        'command': 'sleep 60 & echo \$! > $pidFile; wait',
        'timeoutMs': 120000,
      }, cancel);
      for (var i = 0; i < 50 && !File(pidFile).existsSync(); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
      final child = int.parse(File(pidFile).readAsStringSync().trim());
      cancel.cancel();
      final r = await run.timeout(const Duration(seconds: 10));
      expect(r['exitCode'], isNull);
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(
        Process.runSync('kill', ['-0', '$child']).exitCode,
        isNot(0),
        reason: 'the child is gone',
      );
    }, skip: Platform.isWindows);

    test('a refused command never starts; bad requests are said', () async {
      await expectLater(
        exec.run({'command': 'rm -rf /'}, CancelToken()),
        throwsA(isA<NodeOpError>().having((e) => e.code, 'code', 'refused')),
      );
      await expectLater(exec.run({'command': '  '}, CancelToken()), throwsA(isA<NodeOpError>()));
      await expectLater(exec.run({}, CancelToken()), throwsA(isA<NodeOpError>()));
      await expectLater(
        exec.run({'command': 'echo', 'cwd': 'missing'}, CancelToken()),
        throwsA(isA<NodeOpError>()),
      );
    });

    test('the shell is PowerShell on Windows and /bin/sh elsewhere', () {
      final w = NodeExec(files: NodeFiles(home: r'C:\Users\x', windows: true), windows: true);
      final (exe, args) = w.shellFor('Get-Date');
      expect(exe, 'powershell');
      expect(args.take(3), ['-NoProfile', '-NonInteractive', '-Command']);
      expect(args.last, endsWith('Get-Date'));
      final p = NodeExec(files: files, windows: false);
      final (pe, pa) = p.shellFor('ls');
      expect(pe, '/bin/sh');
      expect(pa, ['-c', 'ls']);
      expect(NodeFiles(home: r'C:\Users\x', windows: true).resolve('a/b'), r'C:\Users\x\a/b');
      expect(NodeFiles(home: r'C:\Users\x', windows: true).resolve(r'D:\z'), r'D:\z');
      expect(NodeFiles(home: r'C:\Users\x', windows: true).root, 'C:/Users/x');
    });
  });
}
