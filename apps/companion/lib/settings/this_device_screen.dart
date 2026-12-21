// Settings › This device (3.19, phase 1): the person lends this computer to Rasgeth. One switch
// (off until they switch it on), commands and files under it, and where each link stands.
// Phones and tablets (phase 3) show what the system allows: Android files, commands and screen with
// the guidance to the system pages that grant them; iPhone and iPad the chosen folders.
import 'dart:async';

import 'package:flutter/material.dart';

import '../api/types.dart' show DevicePlatform;
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../node/machine.dart';
import '../node/node_host.dart' show NodeHost;
import '../node/runner.dart';
import '../theme/colors.dart';
import '../ui/dialogs.dart' show askText;
import '../ui/icons.dart';
import '../ui/settings_kit.dart';
import 'knowledge_kit.dart' show KbSwitchRow;

/// The link's error as words the person understands (the raw text is English and technical).
String nodeErrorWords(AppLocalizations l, String? raw) {
  final r = raw ?? '';
  if (r.contains('(404)')) return l.thisDeviceOldServer;
  if (r.contains('Plain http')) return l.thisDeviceOpenFirst;
  if (r.contains('SocketException') ||
      r.contains('ApiException(0)') ||
      r.contains('refused') ||
      r.contains('rifiutato')) {
    return l.thisDeviceNoAnswer;
  }
  return l.thisDeviceError(r);
}

class ThisDeviceScreen extends StatefulWidget {
  const ThisDeviceScreen({super.key});

  @override
  State<ThisDeviceScreen> createState() => _ThisDeviceScreenState();
}

class _ThisDeviceScreenState extends State<ThisDeviceScreen> {
  @override
  void initState() {
    super.initState();
    // What the person granted may have changed since the app last looked.
    final host = AppScope.read(context).nodes;
    if (host.isPhone) unawaited(host.refreshGrants().catchError((Object _) {}));
  }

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
        final ios = n.platform == DevicePlatform.ios;
        final phone = n.isPhone;
        final android = phone && !ios;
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
                child: Text(
                  ios
                      ? l.thisDeviceIosLead
                      : phone
                      ? l.thisDevicePhoneLead
                      : l.thisDeviceLead,
                  style: TextStyle(color: c.dim, fontSize: 12.5),
                ),
              ),
              SettingsCard(
                key: const Key('this-device-switches'),
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: KbSwitchRow(
                      key: const Key('this-device-use'),
                      title: ios
                          ? l.thisDeviceUseIos
                          : phone
                          ? l.thisDeviceUsePhone
                          : l.thisDeviceUse,
                      help: ios
                          ? l.thisDeviceUseIosHelp
                          : phone
                          ? l.thisDeviceUsePhoneHelp
                          : l.thisDeviceUseHelp,
                      on: sw.on,
                      onChanged: (v) => n.setOn(v),
                    ),
                  ),
                  if (sw.on) ...[
                    if (!ios)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: KbSwitchRow(
                          key: const Key('this-device-commands'),
                          title: l.thisDeviceCommands,
                          help: phone ? l.thisDeviceCommandsPhoneHelp : l.thisDeviceCommandsHelp,
                          on: sw.exec,
                          onChanged: (v) => n.setExec(v),
                        ),
                      ),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: KbSwitchRow(
                        key: const Key('this-device-files'),
                        title: l.thisDeviceFiles,
                        help: ios
                            ? l.thisDeviceIosFilesHelp
                            : phone
                            ? l.thisDeviceFilesPhoneHelp
                            : l.thisDeviceFilesHelp,
                        on: sw.fs,
                        onChanged: (v) => n.setFiles(v),
                      ),
                    ),
                    if (android && sw.fs && !n.grants.allFiles)
                      _Guide(
                        key: const Key('this-device-allfiles'),
                        text: l.thisDeviceAllFilesNeeded,
                        button: l.thisDeviceAllFilesOpen,
                        onPressed: () => unawaited(n.phone!.openAllFilesAccess()),
                      ),
                    if (ios && sw.fs) ...[
                      for (final name in n.folderFiles.folders.keys)
                        _FolderLine(
                          name: name,
                          remove: l.thisDeviceRemoveFolder,
                          onRemove: () => unawaited(n.removeFolder(name)),
                        ),
                      if (n.folderFiles.folders.isEmpty)
                        NoteLine(
                          key: const Key('this-device-no-folders'),
                          icon: RgIcons.folder,
                          text: l.thisDeviceNoFolders,
                        ),
                      _Guide(
                        key: const Key('this-device-pick'),
                        text: l.thisDeviceFolders,
                        button: l.thisDevicePickFolders,
                        onPressed: () => unawaited(n.pickFolder()),
                      ),
                    ],
                    if (!ios)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: KbSwitchRow(
                          key: const Key('this-device-screen'),
                          title: l.thisDeviceScreen,
                          help: phone ? l.thisDeviceScreenPhoneHelp : l.thisDeviceScreenHelp,
                          on: sw.screen,
                          onChanged: (v) => n.setScreen(v),
                        ),
                      ),
                    if (android && sw.screen && !n.grants.canShoot && n.grants.sdk > 0)
                      NoteLine(
                        key: const Key('this-device-screen-old'),
                        icon: RgIcons.alert,
                        text: l.thisDeviceScreenOldAndroid,
                      )
                    else if (android && sw.screen && !n.grants.accessibility)
                      _Guide(
                        key: const Key('this-device-a11y'),
                        text: l.thisDeviceA11yNeeded,
                        button: l.thisDeviceA11yOpen,
                        onPressed: () => unawaited(n.phone!.openAccessibilitySettings()),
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
              SectionHead(l.thisMachineTitle),
              MachineCard(key: const Key('this-machine'), host: n),
            ],
          ],
        );
      },
    );
  }
}

/// A line of guidance with the button that opens the system page that fixes it.
class _Guide extends StatelessWidget {
  const _Guide({super.key, required this.text, required this.button, required this.onPressed});

  final String text;
  final String button;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 10),
      child: Row(
        spacing: 10,
        children: [
          Expanded(
            child: Text(text, style: TextStyle(color: c.dim, fontSize: 12.5)),
          ),
          OutlinedButton(onPressed: onPressed, child: Text(button)),
        ],
      ),
    );
  }
}

class _FolderLine extends StatelessWidget {
  const _FolderLine({required this.name, required this.remove, required this.onRemove});

  final String name;
  final String remove;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Padding(
      key: Key('this-device-folder-$name'),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: Row(
        spacing: 10,
        children: [
          RgIcon(RgIcons.folder, size: 18, color: c.dim),
          Expanded(
            child: Text(
              name,
              style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
            ),
          ),
          TextButton(onPressed: onRemove, child: Text(remove)),
        ],
      ),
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
      NodeLinkPhase.error => (RgIcons.alert, c.err, nodeErrorWords(l, state.message)),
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

/// «123 GB» for a size given in MB (RAM) or GB (disks), as the person reads it.
String _gbText(int gb) => '$gb GB';

String _ramText(AppLocalizations l, int? freeMb, int? totalMb) {
  if (totalMb == null) return '';
  final total = _gbText((totalMb / 1024).round());
  if (freeMb == null) return total;
  return l.thisMachineFreeOf(_gbText((freeMb / 1024).round()), total);
}

/// «Questa macchina»: what Rasgeth knows about this computer or phone, and its name on Rasgeth
/// with «Rinomina» (the person's own name, told to every Rasgeth this machine is paired with).
class MachineCard extends StatefulWidget {
  const MachineCard({super.key, required this.host});

  final NodeHost host;

  @override
  State<MachineCard> createState() => _MachineCardState();
}

class _MachineCardState extends State<MachineCard> {
  late final Future<MachineFacts> _facts = widget.host.machine.get(fresh: true);
  late Future<String> _name = widget.host.nodeName();
  String? _error;

  Future<void> _rename(String current) async {
    final l = AppLocalizations.of(context);
    final name = await askText(
      context,
      title: l.thisMachineRenameTitle,
      initial: current,
      yes: l.thisMachineRenameSave,
      fieldKey: const Key('this-machine-rename-field'),
    );
    if (name == null || name.trim().isEmpty || !mounted) return;
    String? error;
    try {
      await widget.host.rename(name);
    } on Object catch (e) {
      error = l.thisMachineRenameFailed('$e');
    }
    if (!mounted) return;
    setState(() {
      _error = error;
      _name = widget.host.nodeName();
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return SettingsCard(
      children: [
        FutureBuilder<MachineFacts>(
          future: _facts,
          builder: (context, snap) {
            final f = snap.data;
            if (f == null) {
              return NoteLine(
                key: const Key('this-machine-loading'),
                icon: RgIcons.spinner,
                text: l.thisMachineLoading,
              );
            }
            final rows = <(String, String)>[
              (l.thisMachineHostname, f.hostname),
              (l.thisMachineSystem, f.os),
              if (f.model != null) (l.thisMachineModel, f.model!),
              if (f.cpu != null)
                (
                  l.thisMachineProcessor,
                  f.cores == null ? f.cpu! : '${f.cpu} (${l.thisMachineCores(f.cores!)})',
                ),
              if (f.ramMb != null) (l.thisMachineMemory, _ramText(l, f.ramFreeMb, f.ramMb)),
              if (f.disks.isNotEmpty)
                (
                  l.thisMachineDisks,
                  [
                    for (final d in f.disks)
                      '${d.mount}  ${l.thisMachineFreeOf(_gbText(d.freeGb), _gbText(d.totalGb))}',
                  ].join('\n'),
                ),
              if (f.addresses.isNotEmpty)
                (
                  l.thisMachineAddresses,
                  [
                    for (final a in f.addresses)
                      switch (a.kind) {
                        'lan' => '${a.address}  (${l.thisMachineLan})',
                        'tailscale' => '${a.address}  (${l.thisMachineTailscale})',
                        _ => a.address,
                      },
                  ].join('\n'),
                ),
              if (f.screens.isNotEmpty)
                (
                  l.thisMachineScreens,
                  [for (final s in f.screens) '${s.width} x ${s.height}'].join('\n'),
                ),
              if (f.batteryPercent != null)
                (
                  l.thisMachineBattery,
                  f.charging ? l.thisMachineCharging(f.batteryPercent!) : '${f.batteryPercent}%',
                ),
              if (f.user != null) (l.thisMachineUser, f.user!),
            ];
            return Column(
              key: const Key('this-machine-facts'),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                  child: Row(
                    spacing: 10,
                    children: [
                      RgIcon(
                        widget.host.isPhone ? RgIcons.phone : RgIcons.monitor,
                        size: 20,
                        color: c.dim,
                      ),
                      Expanded(
                        child: FutureBuilder<String>(
                          future: _name,
                          builder: (context, n) => Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.thisMachineName, style: TextStyle(color: c.dim, fontSize: 12)),
                              Text(
                                n.data ?? '',
                                key: const Key('this-machine-name'),
                                style: TextStyle(color: c.text, fontWeight: FontWeight.w700),
                              ),
                            ],
                          ),
                        ),
                      ),
                      FutureBuilder<String>(
                        future: _name,
                        builder: (context, n) => OutlinedButton(
                          key: const Key('this-machine-rename'),
                          onPressed: n.hasData ? () => unawaited(_rename(n.data!)) : null,
                          child: Text(l.thisMachineRename),
                        ),
                      ),
                    ],
                  ),
                ),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        _error!,
                        key: const Key('this-machine-error'),
                        style: TextStyle(color: c.err, fontSize: 12.5),
                      ),
                    ),
                  ),
                for (final (label, value) in rows)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 118,
                          child: Text(label, style: TextStyle(color: c.dim, fontSize: 12.5)),
                        ),
                        Expanded(
                          child: SelectableText(
                            value,
                            style: TextStyle(color: c.text, fontSize: 13),
                          ),
                        ),
                      ],
                    ),
                  ),
                const SizedBox(height: 8),
              ],
            );
          },
        ),
      ],
    );
  }
}
