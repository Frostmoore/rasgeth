// The driver of the system this app runs on.
import 'dart:io';

import 'driver.dart';
import 'mac_driver.dart';
import 'windows_driver.dart';
import 'x11_driver.dart';

/// Throws [ScreenUnavailable] where the screen cannot be driven (Wayland, a phone).
ScreenDriver createScreenDriver() {
  if (Platform.isWindows) return WindowsScreenDriver();
  if (Platform.isMacOS) return MacScreenDriver();
  if (Platform.isLinux) return X11ScreenDriver();
  throw const ScreenUnavailable('This device has no screen to lend yet');
}
