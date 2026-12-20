// The banner of the person's control (3.19, phase 2): «<name> sta usando il computer · Ferma» while
// an agent drives the mouse and keyboard; after the person stopped it, «Hai ripreso il controllo ·
// Riprendi». On computers the window itself is the banner while an agent drives (ControlWindow);
// otherwise (and after a stop) it sits at the top of the app.
import 'package:flutter/material.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/colors.dart';
import '../../ui/icons.dart';
import '../node_host.dart';
import 'guard.dart';

class ScreenControlLayer extends StatelessWidget {
  const ScreenControlLayer({super.key, required this.host, required this.child});

  final NodeHost host;
  final Widget child;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: host.guard,
    builder: (context, _) {
      final g = host.guard;
      if (g.state == ControlState.idle) return child;
      final banner = ControlBanner(guard: g);
      // The window is the banner: nothing else is shown in it.
      if (host.compactWindow) return Material(child: SizedBox.expand(child: banner));
      return Stack(
        children: [
          child,
          Positioned(top: 0, left: 0, right: 0, child: SafeArea(bottom: false, child: banner)),
        ],
      );
    },
  );
}

class ControlBanner extends StatelessWidget {
  const ControlBanner({super.key, required this.guard});

  final ControlGuard guard;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final driving = guard.driving;
    final color = driving ? c.warnText : c.dim;
    return Material(
      color: c.panel2,
      elevation: 4,
      child: Container(
        key: const Key('control-banner'),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(border: Border.all(color: color, width: 1.5)),
        child: Row(
          spacing: 10,
          children: [
            RgIcon(driving ? RgIcons.spinner : RgIcons.alert, size: 18, color: color),
            Expanded(
              child: Text(
                driving ? l.screenDriving(guard.agent) : l.screenTookBack,
                style: TextStyle(color: c.text, fontWeight: FontWeight.w700, fontSize: 13),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            TextButton(
              key: Key(driving ? 'control-stop' : 'control-resume'),
              onPressed: driving ? guard.stop : guard.resume,
              child: Text(driving ? l.screenStop : l.screenResume),
            ),
          ],
        ),
      ),
    );
  }
}
