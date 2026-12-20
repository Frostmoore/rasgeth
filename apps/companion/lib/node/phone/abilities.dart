// What a device declares to the server (3.19): `exec`, `fs`, `screen` as the person's switches
// and what the system granted allow. Computers: the switches alone. Android: files only with
// «Accesso a tutti i file», the screen only with the accessibility service on (and Android 11+,
// for the screenshot). iPhone and iPad: files only (Apple forbids processes and screen control).
import '../../api/types.dart' show DevicePlatform;
import 'bridge.dart';

Set<String> abilitiesFor({
  required DevicePlatform platform,
  required bool on,
  required bool exec,
  required bool fs,
  required bool screen,
  PhoneGrants grants = PhoneGrants.none,
}) {
  if (!on) return const {};
  switch (platform) {
    case DevicePlatform.windows || DevicePlatform.macos || DevicePlatform.linux:
      return {if (exec) 'exec', if (fs) 'fs', if (screen) 'screen'};
    case DevicePlatform.android:
      return {
        if (exec) 'exec',
        if (fs && grants.allFiles) 'fs',
        if (screen && grants.accessibility && grants.canShoot) 'screen',
      };
    case DevicePlatform.ios:
      return {if (fs) 'fs'};
    case DevicePlatform.other:
      return const {};
  }
}
