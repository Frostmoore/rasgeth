// Settings › This device (3.19, phase 1): the person lends this computer to Rasgeth. One switch
// (off until they switch it on), commands and files under it, and where each link stands.
// Computers only; phones and tablets get a line saying so.
import 'package:flutter/material.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../node/runner.dart';
import '../theme/colors.dart';
import '../ui/icons.dart';
import '../ui/settings_kit.dart';
import 'knowledge_kit.dart' show KbSwitchRow;

class ThisDeviceScreen extends StatelessWidget {
  const ThisDeviceScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return ListenableBuilder(
      listenable: app.nodes,
      builder: (context, _) {
        final n = app.nodes;
        final sw = n.switches;
        return SettingsScaffold(
          title: l.thisDeviceTitle,
          backKey: const Key('this-device-back'),
          backLabel: l.back,
          listKey: const Key('this-device-list'),
          children: [
            if (!n.supported)
              NoteLine(
                key: const Key('this-device-not-here'),
                icon: RgIcons.alert,
                text: l.thisDeviceNotHere,
              )
            else ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                child: Text(l.thisDeviceLead, style: TextStyle(color: c.dim, fontSize: 12.5)),
              ),
              SettingsCard(
                key: const Key('this-device-switches'),
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: KbSwitchRow(
                      key: const Key('this-device-use'),
                      title: l.thisDeviceUse,
                      help: l.thisDeviceUseHelp,
                      on: sw.on,
                      onChanged: (v) => n.setOn(v),
                    ),
                  ),
                  if (sw.on) ...[
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: KbSwitchRow(
                        key: const Key('this-device-commands'),
                        title: l.thisDeviceCommands,
                        help: l.thisDeviceCommandsHelp,
                        on: sw.exec,
                        onChanged: (v) => n.setExec(v),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: KbSwitchRow(
                        key: const Key('this-device-files'),
                        title: l.thisDeviceFiles,
                        help: l.thisDeviceFilesHelp,
                        on: sw.fs,
                        onChanged: (v) => n.setFiles(v),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: KbSwitchRow(
                        key: const Key('this-device-screen'),
                        title: l.thisDeviceScreen,
                        help: l.thisDeviceScreenHelp,
                        on: sw.screen,
                        onChanged: (v) => n.setScreen(v),
                      ),
                    ),
                    if (sw.screen && n.guard.stopped)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: Row(
                          key: const Key('this-device-screen-stopped'),
                          children: [
                            Expanded(
                              child: Text(
                                l.thisDeviceScreenStopped,
                                style: TextStyle(color: c.dim, fontSize: 12.5),
                              ),
                            ),
                            TextButton(
                              key: const Key('this-device-screen-resume'),
                              onPressed: n.guard.resume,
                              child: Text(l.screenResume),
                            ),
                          ],
                        ),
                      ),
                    if (sw.abilities.isEmpty)
                      NoteLine(
                        key: const Key('this-device-both-off'),
                        icon: RgIcons.alert,
                        text: l.thisDeviceBothOff,
                      ),
                  ],
                ],
              ),
              if (sw.on) ...[
                SectionHead(l.thisDeviceLinks),
                SettingsCard(
                  key: const Key('this-device-links'),
                  children: [
                    if (app.servers.isEmpty)
                      NoteLine(icon: RgIcons.alert, text: l.thisDeviceNoServers)
                    else
                      for (final s in app.servers)
                        _LinkLine(
                          key: Key('this-device-link-${s.id}'),
                          name: s.label,
                          state: n.states[s.id] ?? const NodeLinkState(NodeLinkPhase.off),
                          l: l,
                        ),
                  ],
                ),
              ],
            ],
          ],
        );
      },
    );
  }
}

class _LinkLine extends StatelessWidget {
  const _LinkLine({super.key, required this.name, required this.state, required this.l});

  final String name;
  final NodeLinkState state;
  final AppLocalizations l;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final (icon, color, text) = switch (state.phase) {
      NodeLinkPhase.linked => (RgIcons.check, c.ok, l.thisDeviceLinked),
      NodeLinkPhase.connecting => (RgIcons.spinner, c.dim, l.thisDeviceConnecting),
      NodeLinkPhase.error => (RgIcons.alert, c.err, l.thisDeviceError(state.message ?? '')),
      NodeLinkPhase.off => (RgIcons.alert, c.dim, l.thisDeviceNotLinked),
    };
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Row(
        spacing: 10,
        children: [
          RgIcon(icon, size: 18, color: color),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
                ),
                Text(text, style: TextStyle(color: color, fontSize: 12.5)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
