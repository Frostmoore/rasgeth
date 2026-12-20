// 3.19: the app's own short list of commands it never runs (lib/node/hard_refusals.dart).
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/node/hard_refusals.dart';

void main() {
  const refused = [
    'rm -rf /',
    'rm -rf /*',
    'sudo rm -rf /',
    'rm -fr /',
    'rm -r -f /',
    'rm --recursive --force /',
    'rm -rf --no-preserve-root /',
    'cd /tmp && rm -rf ~',
    'rm -rf ~/',
    'rm -rf \$HOME',
    'rm -rf "\$HOME"',
    'rm -rf /home',
    'rm -rf /etc',
    'echo hi; rm -rf /usr',
    'ls | rm -rf /',
    'mkfs.ext4 /dev/sda1',
    'sudo mkfs -t ext4 /dev/sdb',
    'dd if=/dev/zero of=/dev/sda bs=1M',
    'dd if=/dev/urandom of=/dev/nvme0n1',
    'cat x > /dev/sda',
    'wipefs -a /dev/sda',
    ':(){ :|:& };:',
    'chmod -R 000 /',
    'diskutil eraseDisk JHFS+ x disk2',
    'format C:',
    'format d: /q',
    'Format-Volume -DriveLetter D',
    'Clear-Disk -Number 1 -RemoveData',
    'Remove-Partition -DriveLetter D',
    'diskpart',
    r'Remove-Item -Recurse -Force C:\',
    r'Remove-Item -Recurse -Force -Path "C:\Windows"',
    r'Remove-Item C:\Users -Recurse',
    r'ri -r -fo C:\',
    r'del /f /s /q C:\',
    r'rd /s /q C:\',
    r'rmdir /s /q C:\Windows',
    r'Remove-Item -Recurse $env:USERPROFILE',
    r'Remove-Item -Recurse -Force $HOME',
    r'reg delete HKLM\SOFTWARE /f',
    'bcdedit /delete {current}',
  ];
  const allowed = [
    'ls -la /',
    'echo hello',
    'rm -rf ./build',
    'rm -rf build node_modules',
    'rm -rf /tmp/rg-test',
    'rm file.txt',
    'rm -rf ~/projects/old',
    'rm -rf \$HOME/.cache/thing',
    'echo format c:',
    'git clean -fdx',
    'dd if=/dev/zero of=./disk.img bs=1M count=10',
    'chmod -R 755 ./site',
    'cat /etc/hosts',
    r'Remove-Item -Recurse -Force .\build',
    r'Remove-Item C:\Temp\x.txt',
    r'Remove-Item -Recurse C:\Temp\work',
    r'del C:\Temp\x.txt',
    r'rd /s /q build',
    'Get-ChildItem C:\\',
    'dir C:\\',
    'diskutil list',
    'reg query HKLM\\SOFTWARE',
    'mkdir /tmp/x',
    'npm run format',
  ];
  for (final c in refused) {
    test('refused: $c', () => expect(hardRefusal(c), isNotNull));
  }
  for (final c in allowed) {
    test('allowed: $c', () => expect(hardRefusal(c), isNull));
  }
}
