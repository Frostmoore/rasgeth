import 'package:flutter/material.dart';

import '../../api/attachments.dart';
import '../../api/pasted.dart';
import '../../l10n/app_localizations.dart';
import '../../screens/talk_button.dart';
import '../../theme/colors.dart';
import '../dialogs.dart';
import '../icons.dart';
import '../paste_files.dart';
import '../send_keys.dart';

/// The composer, as Officina's: one rounded box (the accent's border while it has focus) with the text
/// on the whole width, growing up to a limit and then scrolling, and under it, inside the same box,
/// the row of buttons: attach and «…» on the left, the microphone and send on the right. The chips
/// of the attachments sit at the top of the box.
class Composer extends StatefulWidget {
  const Composer({
    super.key,
    required this.controller,
    required this.sending,
    required this.onAttach,
    required this.onFiles,
    required this.onSend,
    required this.onMore,
    required this.onTalkStart,
    required this.onTalkEnd,
    required this.onTalkCancel,
    required this.onTalkTap,
    this.attachments,
    this.changed = false,
    this.running = false,
    this.onStop,
    this.hint,
    this.mentions,
    this.keyPrefix = 'composer',
  });

  /// Prefix of the keys inside: a screen with two composers (the quick chat's one under a
  /// conversation) tells them apart.
  final String keyPrefix;

  /// The agent works: «Stop» beside «Send», and a message sent waits in line.
  final bool running;
  final VoidCallback? onStop;

  /// «Scrivi a …» / «Scrivi a … mentre lavora» (the page's placeholder).
  final String? hint;

  /// Names to suggest after «@» (group chats).
  final List<String>? mentions;

  /// «Press and talk»: held down it records, let go it writes down (G40.10).
  final VoidCallback onTalkStart;
  final VoidCallback onTalkEnd;
  final VoidCallback onTalkCancel;

  /// A short tap: how to use it.
  final VoidCallback onTalkTap;

  /// The «…»: mode, model, meanwhile, summarise, add an agent.
  final VoidCallback onMore;

  /// Something is not as it starts: a mark on the «…».
  final bool changed;

  /// The chips of the attached files, inside the box above the text (null: none).
  final Widget? attachments;

  final TextEditingController controller;
  final bool sending;
  final VoidCallback onAttach;

  /// Files or an image pasted into the field.
  final ValueChanged<List<PickedFile>> onFiles;
  final VoidCallback onSend;

  @override
  State<Composer> createState() => ComposerState();
}

class ComposerState extends State<Composer> {
  final _focus = FocusNode(debugLabel: 'composer');

  @override
  void initState() {
    super.initState();
    _focus.addListener(_changed);
    if (widget.mentions != null) widget.controller.addListener(_changed);
  }

  void _changed() => setState(() {});

  @override
  void didUpdateWidget(Composer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_changed);
      widget.controller.addListener(_changed);
    }
  }

  @override
  void dispose() {
    _focus.removeListener(_changed);
    widget.controller.removeListener(_changed);
    _focus.dispose();
    super.dispose();
  }

  /// «@» then the start of a name: the participants it may be.
  List<String> _mentionOptions() {
    final names = widget.mentions;
    if (names == null) return const [];
    final m = RegExp(r'(?:^|\s)@([^@\n]{0,30})$').firstMatch(widget.controller.text);
    if (m == null) return const [];
    final part = m.group(1)!.toLowerCase();
    return names.where((n) => n.toLowerCase().startsWith(part)).toList();
  }

  void _mention(String name) {
    final t = widget.controller.text;
    final m = RegExp(r'(?:^|\s)@([^@\n]{0,30})$').firstMatch(t)!;
    final text = '${t.substring(0, t.length - m.group(1)!.length)}$name ';
    widget.controller.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    _focus.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final w = widget;
    final focused = _focus.hasFocus;
    return Container(
      color: c.bg,
      padding: const EdgeInsets.fromLTRB(10, 6, 10, 10),
      child: GestureDetector(
        // A tap on the box (not on a button) puts the cursor in the text.
        onTap: _focus.requestFocus,
        behavior: HitTestBehavior.translucent,
        child: AnimatedContainer(
          key: Key('${w.keyPrefix}-box'),
          duration: const Duration(milliseconds: 120),
          decoration: BoxDecoration(
            color: c.panel2,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: focused ? c.accent : c.line, width: 1.5),
          ),
          padding: const EdgeInsets.fromLTRB(4, 4, 6, 6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (w.attachments != null)
                Padding(padding: const EdgeInsets.only(top: 4), child: w.attachments),
              if (_mentionOptions() case final options when options.isNotEmpty)
                Padding(
                  key: const Key('mention-list'),
                  padding: const EdgeInsets.fromLTRB(6, 4, 6, 0),
                  child: Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      for (final n in options)
                        ActionChip(
                          key: Key('mention-$n'),
                          label: Text('@$n'),
                          onPressed: () => _mention(n),
                        ),
                    ],
                  ),
                ),
              SendKeys(
                onSend: w.sending ? null : w.onSend,
                child: PasteFiles(
                  onFiles: w.onFiles,
                  child: TextField(
                    key: Key('${w.keyPrefix}-text'),
                    controller: w.controller,
                    focusNode: _focus,
                    minLines: 1,
                    maxLines: 8,
                    textInputAction: TextInputAction.newline,
                    contentInsertionConfiguration: contentInsertion(w.onFiles),
                    style: TextStyle(color: c.text, fontSize: 15.5, height: 1.35),
                    decoration: InputDecoration(
                      hintText: w.hint ?? l.composerAgentHint,
                      isDense: true,
                      filled: false,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      contentPadding: const EdgeInsets.fromLTRB(10, 10, 10, 8),
                    ),
                  ),
                ),
              ),
              Row(
                key: Key('${w.keyPrefix}-buttons'),
                children: [
                  IconButton(
                    key: Key('${w.keyPrefix}-attach'),
                    tooltip: l.attach,
                    visualDensity: VisualDensity.compact,
                    onPressed: w.onAttach,
                    icon: RgIcon(RgIcons.paperclip, size: 20, color: c.dim),
                  ),
                  Stack(
                    clipBehavior: Clip.none,
                    children: [
                      IconButton(
                        key: Key('${w.keyPrefix}-more'),
                        tooltip: w.changed ? l.moreChanged : l.more,
                        visualDensity: VisualDensity.compact,
                        onPressed: w.onMore,
                        icon: RgIcon(RgIcons.more, size: 22, color: c.dim, filled: true),
                      ),
                      if (w.changed)
                        Positioned(
                          right: 6,
                          top: 6,
                          child: Container(
                            key: Key('${w.keyPrefix}-more-mark'),
                            width: 8,
                            height: 8,
                            decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
                          ),
                        ),
                    ],
                  ),
                  const Spacer(),
                  TalkButton(
                    onStart: w.onTalkStart,
                    onEnd: w.onTalkEnd,
                    onCancel: w.onTalkCancel,
                    onTap: w.onTalkTap,
                  ),
                  const SizedBox(width: 6),
                  if (w.running && w.onStop != null) ...[
                    Tooltip(
                      message: l.cvInterrupt,
                      child: Material(
                        color: c.panel,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(10),
                          side: BorderSide(color: c.line),
                        ),
                        child: InkWell(
                          key: Key('${w.keyPrefix}-stop'),
                          borderRadius: BorderRadius.circular(10),
                          onTap: w.onStop,
                          child: SizedBox(
                            width: 38,
                            height: 38,
                            child: Center(child: RgIcon(RgIcons.stop, size: 16, color: c.text)),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                  ],
                  Semantics(
                    button: true,
                    label: w.running ? l.cvSendQueued : l.composerSend,
                    child: Tooltip(
                      message: w.running ? l.cvSendQueued : l.composerSend,
                      child: Material(
                        color: w.sending ? c.dim : c.accent,
                        borderRadius: BorderRadius.circular(10),
                        child: InkWell(
                          key: Key('${w.keyPrefix}-send'),
                          borderRadius: BorderRadius.circular(10),
                          onTap: w.sending ? null : w.onSend,
                          child: const SizedBox(
                            width: 38,
                            height: 38,
                            child: Center(
                              child: RgIcon(RgIcons.send, size: 18, color: Colors.white),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A long paste beside the message (the page's `PastedCard`): its name, lines and characters;
/// open it, put it back in the box as text, or take it away.
class PastedChip extends StatelessWidget {
  const PastedChip({super.key, required this.file, required this.onRemove, required this.onAsText});

  final AttachedPasted file;
  final VoidCallback onRemove;
  final VoidCallback onAsText;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final lines = file.content.replaceFirst(RegExp(r'\n$'), '').split('\n').length;
    return Container(
      padding: const EdgeInsets.only(left: 8),
      decoration: BoxDecoration(
        color: c.panel,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: c.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          RgIcon(RgIcons.file, size: 15, color: c.accent),
          const SizedBox(width: 6),
          InkWell(
            key: const Key('pasted-open'),
            onTap: () => showRgWindow<void>(
              context: context,
              builder: (context) => AlertDialog(
                title: Text(file.name),
                content: SizedBox(
                  width: 640,
                  child: SingleChildScrollView(
                    child: SelectableText(
                      file.content,
                      style: TextStyle(fontFamily: 'monospace', fontSize: 12.5, color: c.text),
                    ),
                  ),
                ),
                actions: [
                  TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cvClose)),
                ],
              ),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  file.name,
                  style: TextStyle(color: c.text, fontSize: 12, fontWeight: FontWeight.w600),
                ),
                Text(
                  l.cvPastedSize('$lines', '${file.content.length}'),
                  style: TextStyle(color: c.dim, fontSize: 11),
                ),
              ],
            ),
          ),
          IconButton(
            key: const Key('pasted-as-text'),
            tooltip: l.cvPastedAsText,
            visualDensity: VisualDensity.compact,
            onPressed: onAsText,
            icon: RgIcon(RgIcons.edit, size: 14, color: c.dim),
          ),
          IconButton(
            key: const Key('pasted-remove'),
            tooltip: l.cvRemove,
            visualDensity: VisualDensity.compact,
            onPressed: onRemove,
            icon: RgIcon(RgIcons.x, size: 14, color: c.dim),
          ),
        ],
      ),
    );
  }
}

/// The chips of the files attached to a message, above the text (shared by the conversation and the
/// quick chat). Removing a chip, or putting a long paste back in the box as text, edits [attached]
/// in place and tells [onChanged]; [onTextBack] gets the text the box then holds.
class AttachmentStrip extends StatelessWidget {
  const AttachmentStrip({
    super.key,
    required this.attached,
    required this.controller,
    required this.onChanged,
    this.onTextBack,
    this.keyPrefix = 'composer',
  });

  final String keyPrefix;

  final List<Attached> attached;
  final TextEditingController controller;
  final VoidCallback onChanged;
  final ValueChanged<String>? onTextBack;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return SizedBox(
      key: Key('$keyPrefix-attachments'),
      height: 40,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        children: [
          for (final (i, a) in attached.indexed)
            if (a is AttachedPasted)
              Padding(
                padding: const EdgeInsets.only(right: 6),
                child: PastedChip(
                  key: Key(keyPrefix == 'composer' ? 'pasted-$i' : '$keyPrefix-pasted-$i'),
                  file: a,
                  onRemove: () {
                    attached.removeAt(i);
                    onChanged();
                  },
                  onAsText: () {
                    attached.removeAt(i);
                    final now = controller.text;
                    final text =
                        '$now${now.isNotEmpty && !now.endsWith('\n') ? '\n' : ''}${a.content}';
                    onTextBack?.call(text);
                    controller.value = TextEditingValue(
                      text: text,
                      selection: TextSelection.collapsed(offset: text.length),
                    );
                    onChanged();
                  },
                ),
              )
            else
              Padding(
                padding: const EdgeInsets.only(right: 6),
                child: InputChip(
                  visualDensity: VisualDensity.compact,
                  avatar: a is AttachedImage
                      // A photo shows itself (the page's thumbnail).
                      ? ClipRRect(
                          borderRadius: BorderRadius.circular(4),
                          child: Image.memory(
                            a.bytes,
                            width: 22,
                            height: 22,
                            fit: BoxFit.cover,
                            errorBuilder: (_, _, _) =>
                                RgIcon(RgIcons.image, size: 16, color: c.dim),
                          ),
                        )
                      : RgIcon(RgIcons.file, size: 16, color: c.dim),
                  label: Text(a.name, overflow: TextOverflow.ellipsis),
                  deleteButtonTooltipMessage: l.attachmentRemove,
                  deleteIcon: RgIcon(RgIcons.x, size: 14, color: c.dim),
                  onDeleted: () {
                    discardAttached([a]);
                    attached.removeAt(i);
                    onChanged();
                  },
                ),
              ),
        ],
      ),
    );
  }
}

/// A long text just pasted (or dropped) into [controller], whose text was [before] a moment ago,
/// becomes a card beside the message, as the page does (`pastedAttachment`): the box gets back
/// what was there and the card is returned. Null when the change was not a long paste.
Attached? takeLongPaste(TextEditingController controller, String before) {
  final now = controller.text;
  // Only a big insertion (many characters or many lines) can be a long paste.
  if (now.length - before.length < 2 || now.length - before.length < kPasteLines) return null;
  var start = 0;
  while (start < before.length && start < now.length && before[start] == now[start]) {
    start++;
  }
  var end = 0;
  while (end < before.length - start &&
      end < now.length - start &&
      before[before.length - 1 - end] == now[now.length - 1 - end]) {
    end++;
  }
  final inserted = now.substring(start, now.length - end);
  if (before.length - end < start) return null;
  final card = pastedAttachment(inserted);
  if (card == null) return null;
  controller.value = TextEditingValue(
    text: before,
    selection: TextSelection.collapsed(offset: start.clamp(0, before.length)),
  );
  return card;
}
