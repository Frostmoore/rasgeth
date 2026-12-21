// The machine's facts (3.19.1): the parsers as tables, the probe on fake machines, and the real
// probe on whatever runs the test (printed, so a human can read it).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/node/machine.dart';

import 'node_phone_test.dart' show FakeBridge;

void main() {
  group('parsers', () {
    test('os-release', () {
      const ubuntu =
          'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n';
      expect(parseOsRelease(ubuntu), (os: 'Ubuntu 24.04', version: '24.04'));
      const arch = 'NAME="Arch Linux"\nPRETTY_NAME="Arch Linux"\nID=arch\n';
      expect(parseOsRelease(arch), (os: 'Arch Linux', version: null));
      expect(parseOsRelease('').os, 'Linux');
    });

    test('meminfo and cpuinfo', () {
      const mem =
          'MemTotal:       16384000 kB\nMemFree:         1000000 kB\nMemAvailable:    8192000 kB\n';
      expect(parseMeminfo(mem), (totalMb: 16000, freeMb: 8000));
      expect(parseMeminfo('MemTotal: 2048 kB\nMemFree: 1024 kB\n'), (totalMb: 2, freeMb: 1));
      expect(parseMeminfo('nothing'), (totalMb: null, freeMb: null));
      expect(
        parseCpuinfo('processor\t: 0\nmodel name\t: AMD Ryzen 7 5800X\n'),
        'AMD Ryzen 7 5800X',
      );
      expect(parseCpuinfo('Hardware\t: BCM2711\n'), 'BCM2711');
      expect(parseCpuinfo('x'), isNull);
    });

    test('df keeps real disks once, not system volumes', () {
      const df = '''
Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/nvme0n1p2 499963174 100000000 375000000 21% /
tmpfs 8000000 0 8000000 0% /dev/shm
/dev/nvme0n1p2 499963174 100000000 375000000 21% /var/lib/docker/overlay
/dev/nvme0n1p1 524252 5000 519252 1% /boot/efi
/dev/sdb1 3906887168 1000000000 2906887168 26% /mnt/data disk
/dev/loop3 100 100 0 100% /snap/core/1
''';
      expect(parseDf(df), [
        const MachineDisk('/', 477, 358),
        const MachineDisk('/mnt/data disk', 3726, 2772),
      ]);
      const mac = '''
Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk3s1s1 971350180 11000000 600000000 2% /
/dev/disk3s6 971350180 6000000 600000000 1% /System/Volumes/VM
/dev/disk3s5 971350180 300000000 600000000 34% /System/Volumes/Data
''';
      expect(parseDf(mac), [const MachineDisk('/', 926, 572)]);
    });

    test('macOS: sw_vers, vm_stat, pmset', () {
      expect(
        parseSwVers('ProductName:\t\tmacOS\nProductVersion:\t\t15.2\nBuildVersion:\t\t24C101\n'),
        (os: 'macOS 15.2', version: '15.2'),
      );
      expect(parseSwVers('ProductName: Mac OS X\nProductVersion: 10.15.7\n').os, 'macOS 10.15.7');
      const vm =
          'Mach Virtual Memory Statistics: (page size of 16384 bytes)\n'
          'Pages free:                               1000.\n'
          'Pages inactive:                           63000.\n'
          'Pages speculative:                        0.\n';
      expect(parseVmStat(vm), 1000);
      expect(parseVmStat('nope'), isNull);
      expect(
        parsePmset(' -InternalBattery-0 (id=1)\t85%; charging; 1:02 remaining present: true'),
        (percent: 85, charging: true),
      );
      expect(
        parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0\t40%; discharging; 3:00"),
        (percent: 40, charging: false),
      );
      expect(parsePmset('Now drawing from AC Power'), isNull);
    });

    test('Windows JSON', () {
      final json = jsonEncode({
        'caption': 'Microsoft Windows 10 Pro',
        'version': '10.0.19045',
        'display': '22H2',
        'arch': 'AMD64',
        'maker': 'ASUS',
        'model': 'System Product Name',
        'cpu': 'AMD Ryzen 7 5800X 8-Core Processor',
        'cores': 16,
        'totalKb': 33489920,
        'freeKb': 20971520,
        'battery': null,
        'disks': {'id': 'C:', 'size': 511724875776, 'free': 128849018880},
      });
      final f = parseWindowsJson(json, hostname: 'DESKTOP-DH869G4')!;
      expect(f.os, 'Windows 10 Pro 22H2');
      expect(f.osVersion, '10.0.19045');
      expect(f.model, 'ASUS System Product Name');
      expect(f.ramMb, 32705);
      expect(f.ramFreeMb, 20480);
      expect(f.disks, [const MachineDisk('C:\\', 477, 120)]);
      expect(f.batteryPercent, isNull);
      expect(f.toJson().containsKey('battery'), isFalse);
      // A laptop: several disks as a list, a battery on the mains.
      final lap = parseWindowsJson(
        jsonEncode({
          'caption': 'Microsoft Windows 11 Home',
          'disks': [
            {'id': 'C:', 'size': 1073741824 * 100, 'free': 1073741824 * 10},
            {'id': 'D:', 'size': 1073741824 * 200, 'free': 1073741824 * 50},
          ],
          'battery': 90,
          'batteryStatus': 2,
        }),
        hostname: 'LAPTOP',
      )!;
      expect(lap.os, 'Windows 11 Home');
      expect(lap.disks, hasLength(2));
      expect((lap.toJson()['battery'] as Map)['charging'], isTrue);
      expect(parseWindowsJson('garbage', hostname: 'x'), isNull);
    });

    test('addresses: lan, tailscale, other, none', () {
      expect(
        classifyAddress('Ethernet', '192.168.1.53'),
        const MachineAddress('lan', '192.168.1.53', 'Ethernet'),
      );
      expect(classifyAddress('en0', '10.0.0.4')!.kind, 'lan');
      expect(classifyAddress('en0', '172.20.1.1')!.kind, 'lan');
      expect(classifyAddress('en0', '172.32.1.1')!.kind, 'other');
      expect(classifyAddress('tailscale0', '100.101.102.103')!.kind, 'tailscale');
      expect(classifyAddress('utun4', '100.64.0.1')!.kind, 'tailscale');
      expect(classifyAddress('Tailscale', '10.1.1.1')!.kind, 'tailscale');
      expect(classifyAddress('eth0', '100.128.0.1')!.kind, 'other');
      expect(classifyAddress('lo', '127.0.0.1'), isNull);
      expect(classifyAddress('eth0', '169.254.3.3'), isNull);
      expect(classifyAddress('eth0', 'fe80::1'), isNull);
      expect(isTailscaleAddress('100.127.255.255'), isTrue);
      expect(isTailscaleAddress('100.63.0.1'), isFalse);
    });

    test('Xiaomi system names and the phone name', () {
      expect(xiaomiSystemName(hyperOs: 'OS2.0.4.0.VOKEUXM'), 'HyperOS 2');
      expect(xiaomiSystemName(hyperOs: 'OS1.0'), 'HyperOS 1');
      expect(xiaomiSystemName(miui: 'V140'), 'MIUI 14');
      expect(xiaomiSystemName(miui: 'V12'), 'MIUI 12');
      expect(xiaomiSystemName(), isNull);
      expect(phoneModelName({'marketName': 'POCO F7 Pro', 'model': '24122RKC7G'}), 'POCO F7 Pro');
      expect(phoneModelName({'model': 'Pixel 8', 'manufacturer': 'Google'}), 'Google Pixel 8');
      expect(phoneModelName({'model': 'Pixel 8', 'manufacturer': 'pixel'}), 'Pixel 8');
      expect(phoneModelName({}), 'Phone');
    });

    test('phone facts, Android and iOS', () {
      final a = phoneFacts(
        {
          'model': '24122RKC7G',
          'manufacturer': 'Xiaomi',
          'marketName': 'POCO F7 Pro',
          'release': '15',
          'sdk': 35,
          'hyperOs': 'OS2.0.3',
          'abi': 'arm64-v8a',
          'hardware': 'qcom',
          'cores': 8,
          'totalMb': 11800,
          'freeMb': 4200,
          'diskTotalBytes': 256 * 1073741824,
          'diskFreeBytes': 100 * 1073741824,
          'width': 1440,
          'height': 3200,
          'density': 3.5,
          'batteryPercent': 77,
          'charging': true,
        },
        ios: false,
        hostname: 'POCO F7 Pro',
      );
      expect(a.os, 'Android 15 (HyperOS 2)');
      expect(a.model, 'POCO F7 Pro');
      expect(a.disks, [const MachineDisk('/', 256, 100)]);
      final j = a.toJson();
      expect(j['screens'], [
        {'width': 1440, 'height': 3200, 'scale': 4},
      ]);
      expect(j['battery'], {'percent': 77, 'charging': true});
      final i = phoneFacts(
        {'model': 'iPhone16,1', 'systemName': 'iOS', 'release': '18.2', 'manufacturer': 'Apple'},
        ios: true,
        hostname: 'iPhone',
      );
      expect(i.os, 'iOS 18.2');
    });
  });

  group('the shape the server validates', () {
    test('only strings, ints and bools: the envelope prints numbers like JavaScript', () {
      final f = MachineFacts(
        hostname: 'h',
        os: 'Linux',
        cores: 8,
        ramMb: 100,
        disks: const [MachineDisk('/', 10, 5)],
        addresses: const [MachineAddress('lan', '192.168.1.2', 'eth0')],
        screens: const [MachineScreen(1920, 1080, 1)],
        batteryPercent: 50,
      );
      bool noDouble(Object? v) => switch (v) {
        double() => false,
        Map() => v.values.every(noDouble),
        List() => v.every(noDouble),
        _ => true,
      };
      expect(noDouble(f.toJson()), isTrue);
      expect(
        f.toJson().keys,
        containsAll(['hostname', 'os', 'disks', 'addresses', 'screens', 'battery']),
      );
      expect(const MachineFacts(hostname: 'h', os: 'o').toJson(), {'hostname': 'h', 'os': 'o'});
    });
  });

  group('the probe', () {
    test('a fake Linux machine, cached for a minute', () async {
      var runs = 0;
      var clock = DateTime(2026, 12, 21, 10);
      final p = MachineProbe(
        platform: DevicePlatform.linux,
        hostname: 'pve',
        environment: {'USER': 'root', 'HOME': '/root'},
        now: () => clock,
        readFile: (path) async => switch (path) {
          '/etc/os-release' => 'NAME="Ubuntu"\nVERSION_ID="24.04"\n',
          '/proc/meminfo' => 'MemTotal: 2097152 kB\nMemAvailable: 1048576 kB\n',
          '/proc/cpuinfo' => 'processor : 0\nprocessor : 1\nmodel name : Fake CPU\n',
          _ => null,
        },
        run: (exe, args) async {
          runs++;
          if (exe == 'uname') return 'x86_64\n';
          return 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 104857600 0 52428800 0% /\n';
        },
        addresses: () async => const [MachineAddress('lan', '192.168.1.13', 'eth0')],
        screens: () => const [],
      );
      final f = await p.get();
      expect(f.toJson(), {
        'hostname': 'pve',
        'os': 'Ubuntu 24.04',
        'osVersion': '24.04',
        'arch': 'x86_64',
        'cpu': 'Fake CPU',
        'cores': 2,
        'ramMb': 2048,
        'ramFreeMb': 1024,
        'disks': [
          {'mount': '/', 'totalGb': 100, 'freeGb': 50},
        ],
        'user': 'root',
        'home': '/root',
        'addresses': [
          {'kind': 'lan', 'address': '192.168.1.13', 'name': 'eth0'},
        ],
      });
      final before = runs;
      await p.get();
      expect(runs, before, reason: 'cached');
      clock = clock.add(const Duration(seconds: 61));
      await p.get();
      expect(runs, greaterThan(before), reason: 'refreshed after a minute');
      expect(await p.name(), 'pve');
    });

    test('a phone takes its name and facts from the bridge', () async {
      final b = FakeBridge()
        ..machineFacts = {'marketName': 'POCO F7 Pro', 'model': 'x', 'release': '15'};
      final p = MachineProbe(
        platform: DevicePlatform.android,
        phone: b,
        hostname: 'localhost',
        addresses: () async => const [],
        screens: () => const [],
      );
      expect(await p.name(), 'POCO F7 Pro');
      expect((await p.get()).os, 'Android 15');
      // A bridge with nothing to say: no name (the app's default stays).
      b.machineFacts = {};
      expect(await MachineProbe(platform: DevicePlatform.android, phone: b).name(), isNull);
    });

    test('a failing probe still answers hostname and os', () async {
      final p = MachineProbe(
        platform: DevicePlatform.windows,
        hostname: 'PC',
        run: (e, a) async => null,
        addresses: () async => const [],
        screens: () => const [],
      );
      final f = await p.get();
      expect(f.hostname, 'PC');
      expect(f.os, 'Windows');
    });

    test('the real probe on this machine', () async {
      final p = MachineProbe(platform: DevicePlatform.linux, screens: () => const []);
      final f = await p.get();
      // ignore: avoid_print
      print(const JsonEncoder.withIndent('  ').convert(f.toJson()));
      expect(f.hostname, isNotEmpty);
      expect(f.os, isNotEmpty);
    });
  });
}
