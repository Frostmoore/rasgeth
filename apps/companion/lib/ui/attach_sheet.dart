// «Attach» (3.15.3): on a phone our own sheet with two big choices, Camera (the capture screen:
// a tap is a photo, a hold is a video) and File (the system picker); on a computer the picker
// directly, as before. The composers feed what comes back through the same upload path.
import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../api/attachments.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import 'capture_screen.dart';
import 'icons.dart';

/// Whether the device is a phone (Android or iOS); tests change it.
bool Function() attachOnPhone = () => !kIsWeb && (Platform.isAndroid || Platform.isIOS);

/// Opens the capture screen and gives back what it took; tests give their own.
Future<CapturedFile?> Function(BuildContext context) captureForAttach = openCapture;

/// The system's picker: a file with a place on the disk stays there and is sent in pieces; one
/// without (the web) comes as its bytes. Nothing is read whole here.
Future<List<PickedFile>> pickFilesForAttach() async {
  final files = await FilePicker.pickFiles();
  return [
    for (final f in files)
      if (!kIsWeb && f.path != null && f.path!.isNotEmpty)
        PickedFile.disk(f.name, f.path!, await File(f.path!).length())
      else
        PickedFile.bytes(f.name, await f.readAsBytes()),
  ];
}

enum AttachChoice { camera, file }

/// Asks what to attach and gives back the files: [pickFiles] is the system picker's.
Future<List<PickedFile>> chooseAttachments(
  BuildContext context,
  Future<List<PickedFile>> Function() pickFiles,
) async {
  if (!attachOnPhone()) return pickFiles();
  final choice = await showModalBottomSheet<AttachChoice>(
    context: context,
    showDragHandle: true,
    builder: (_) => const AttachSheet(),
  );
  if (choice == null || !context.mounted) return const [];
  switch (choice) {
    case AttachChoice.file:
      return pickFiles();
    case AttachChoice.camera:
      final f = await captureForAttach(context);
      return f == null ? const [] : [PickedFile.bytes(f.$1, f.$2)];
  }
}

class AttachSheet extends StatelessWidget {
  const AttachSheet({super.key});

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return SafeArea(
      child: Padding(
        key: const Key('attach-sheet'),
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              l.attachSheetTitle,
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 12),
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: _Choice(
                      key: const Key('attach-camera'),
                      icon: RgIcons.camera,
                      title: l.attachCamera,
                      hint: l.attachCameraHint,
                      gradient: const [Color(0xFFFF8A3D), Color(0xFFE5483F)],
                      ink: Colors.white,
                      onTap: () => Navigator.of(context).pop(AttachChoice.camera),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _Choice(
                      key: const Key('attach-file'),
                      icon: RgIcons.file,
                      title: l.attachFile,
                      hint: l.attachFileHint,
                      onTap: () => Navigator.of(context).pop(AttachChoice.file),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Choice extends StatelessWidget {
  const _Choice({
    super.key,
    required this.icon,
    required this.title,
    required this.hint,
    required this.onTap,
    this.gradient,
    this.ink,
  });

  final RgIcons icon;
  final String title;
  final String hint;
  final VoidCallback onTap;

  /// The icon's background when it is not the theme's soft accent (the camera's orange to red).
  final List<Color>? gradient;
  final Color? ink;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Material(
      color: c.panel,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(14, 18, 14, 18),
          decoration: BoxDecoration(
            border: Border.all(color: c.line),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 52,
                height: 52,
                decoration: BoxDecoration(
                  color: gradient == null ? c.accentSoft : null,
                  gradient: gradient == null ? null : LinearGradient(colors: gradient!),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Center(child: RgIcon(icon, size: 28, color: ink ?? c.accent)),
              ),
              const SizedBox(height: 12),
              Text(
                title,
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: c.text),
              ),
              const SizedBox(height: 4),
              Text(hint, style: TextStyle(fontSize: 12, color: c.dim, height: 1.35)),
            ],
          ),
        ),
      ),
    );
  }
}
