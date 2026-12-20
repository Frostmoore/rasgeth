// While an agent drives the mouse and keyboard the app's window becomes a small banner, always on
// top, in a corner of the screen: «<name> sta usando il computer · Ferma». One window is all the
// app has, so the same window shrinks and is given back as it was afterwards (its size, place and
// whether it was visible at all, since the app may live in the tray). Nothing is drawn over the
// agent's work except that corner.
import 'dart:ui';

import 'package:window_manager/window_manager.dart';

abstract class ControlWindow {
  Future<void> compact();
  Future<void> restore();
}

/// The banner's size in logical pixels.
const Size kBannerSize = Size(380, 60);

class SystemControlWindow implements ControlWindow {
  Rect? _was;
  bool _wasVisible = true;
  bool _wasMaximized = false;

  @override
  Future<void> compact() async {
    if (_was != null) return;
    _wasVisible = await windowManager.isVisible();
    _wasMaximized = await windowManager.isMaximized();
    if (_wasMaximized) await windowManager.unmaximize();
    if (await windowManager.isMinimized()) await windowManager.restore();
    _was = await windowManager.getBounds();
    await windowManager.setMinimumSize(const Size(200, 40));
    await windowManager.setAlwaysOnTop(true);
    await windowManager.setSize(kBannerSize);
    // The top right corner of the screen the window was on.
    final screen =
        PlatformDispatcher.instance.views.first.display.size /
        PlatformDispatcher.instance.views.first.display.devicePixelRatio;
    await windowManager.setPosition(Offset(screen.width - kBannerSize.width - 16, 16));
    await windowManager.show(inactive: true);
  }

  @override
  Future<void> restore() async {
    final was = _was;
    if (was == null) return;
    _was = null;
    await windowManager.setAlwaysOnTop(false);
    await windowManager.setBounds(was);
    if (_wasMaximized) await windowManager.maximize();
    if (!_wasVisible) await windowManager.hide();
  }
}
