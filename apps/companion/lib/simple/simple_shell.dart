// The simple interface (3.12, design «B · Assistente», the page's components/Simple.tsx): for
// everyday people who do not know what an agent is. «Oggi» (a greeting, one big box for God, the
// topics in progress with their state), a topic read as a clean document with its decisions in an
// evident box, a few settings in groups with «Vista completa» at the bottom, the archive with its
// search. Telephone and computer: one column, wider cards on a wide window.
import 'dart:async';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../api/artifacts.dart' show ArtifactInfo;
import '../api/attachments.dart';
import '../api/conversation.dart';
import '../api/echo_api.dart';
import '../api/image_shrink.dart' show prepareAttachment;
import '../api/metrics.dart' show usd;
import '../api/types.dart' show Agent;
import '../api/live_model.dart';
import '../api/topics.dart';
import '../app_state.dart';
import '../brand.dart';
import '../l10n/app_localizations.dart';
import '../screens/inbox_screen.dart' show CriticalRequestScreen;
import '../screens/notifications_screen.dart';
import '../settings/channels/telegram_screen.dart';
import '../theme/colors.dart';
import '../ui/accent_picker.dart';
import '../ui/text_size_picker.dart';
import '../ui/chat/following_list.dart';
import '../ui/chat/question_card.dart';
import '../ui/chat/request_cards.dart' show armDelay;
import '../ui/dialogs.dart';
import '../ui/send_keys.dart';
import '../ui/attach_sheet.dart';
import '../ui/icons.dart';
import '../ui/markdown.dart';
import '../ui/model_sheet.dart' show ChoiceRow;
import '../canvas/canvas_shell.dart' show showInCanvas;
import '../screens/board_screen.dart' show openBoard;
import '../screens/conversation_screen.dart'
    show ChatFileCard, TalkButton, formatBytes, isChatPicture;
import '../screens/canvas_screen.dart' show openCanvas;
import '../ui/artifact_frame_view.dart' show WidgetCard;
import '../ui/chat/chat_image.dart' show ChatImagePreview;
import '../ui/chat/chat_parts.dart' show CanvasLine, VariantsCard;
import '../ui/chat/file_download.dart' show saveChatFile;
import '../ui/found_widgets.dart';
import '../ui/product_cards.dart';
import '../ui/rg_menu.dart';
import '../screens/new_agent_screen.dart' show RgSwitch;
import '../mascot/mascot_view.dart';
import '../ui/words.dart' as words;
import '../god/god_today.dart';
import '../settings/god_screen.dart' show GodControls;
import 'nudge_controls.dart';
import 'simple_giant.dart';
import 'simple_strip.dart';
import 'simple_model.dart';

/// The widest the screens grow (the board's `.wrap`): wider windows keep it in the middle.
const double kSimpleWidth = 760;

/// The simple interface's home: «Oggi».
class SimpleShell extends StatelessWidget {
  const SimpleShell({super.key});

  @override
  Widget build(BuildContext context) => const TodayScreen();
}

/// The screens' background: a light wash of the accent (the board's gradient), the theme's bg in
/// the dark.
BoxDecoration _wash(BuildContext context) {
  final c = RgColors.of(context);
  final dark = Theme.of(context).brightness == Brightness.dark;
  return BoxDecoration(
    gradient: dark
        ? null
        : LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color.lerp(c.bg, c.accent, 0.04)!, c.panel],
          ),
    color: dark ? c.bg : null,
  );
}

List<BoxShadow> _shadow(BuildContext context, {bool big = false}) {
  if (Theme.of(context).brightness == Brightness.dark) return const [];
  final c = RgColors.of(context);
  return [
    BoxShadow(
      color: c.text.withValues(alpha: big ? 0.10 : 0.07),
      blurRadius: big ? 18 : 10,
      offset: Offset(0, big ? 4 : 2),
    ),
  ];
}

Border? _ring(BuildContext context) => Theme.of(context).brightness == Brightness.dark
    ? Border.all(color: RgColors.of(context).line)
    : null;

/// A centred column, as wide as the board's.
class _Column extends StatelessWidget {
  const _Column({required this.child, this.width = kSimpleWidth});

  final Widget child;
  final double width;

  @override
  Widget build(BuildContext context) => Align(
    alignment: Alignment.topCenter,
    child: ConstrainedBox(
      constraints: BoxConstraints(maxWidth: width),
      child: child,
    ),
  );
}

/// The box of the simple interface: one place to write. 3.12.2: an attach button (the full
/// composer's files and limits, chips to remove before sending) and, while the conversation it
/// writes to is working, a stop button (the same interruption).
class AskBox extends StatefulWidget {
  const AskBox({
    super.key,
    required this.hint,
    required this.onSend,
    this.big = false,
    this.onTyping,
    this.send,
    this.sessionId,
  });

  /// The send button's colour (Satellite's lilac for the Chat); default the accent.
  final Color? send;

  final String hint;

  /// The words (with the attachments written into them) and the pictures for the model.
  final Future<bool> Function(String text, List<Map<String, Object?>> images) onSend;
  final bool big;

  /// What is written, as it changes (3.12.1: the giant mascot listens).
  final void Function(String text)? onTyping;

  /// The conversation it writes to, for «Stop»; none: the one the big box sent to last.
  final String? sessionId;

  @override
  State<AskBox> createState() => _AskBoxState();
}

/// Picks the files: the system's picker (on a phone it offers the camera and the gallery, as the
/// composer's); tests give their own.
Future<List<(String, Uint8List)>> Function() pickFilesForSimple = () async {
  final files = await FilePicker.pickFiles();
  return [for (final f in files) (f.name, await f.readAsBytes())];
};

class _AskBoxState extends State<AskBox> {
  final _text = TextEditingController();
  final _attached = <Attached>[];
  String? _note;
  bool _busy = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final words = _text.text.trim();
    if ((words.isEmpty && _attached.isEmpty) || _busy) return;
    final l = AppLocalizations.of(context);
    final c = AppScope.read(context).client;
    // The box empties at once; what was written comes back only if it could not go (3.12.1).
    setState(() => _busy = true);
    _text.clear();
    widget.onTyping?.call('');
    final kept = List.of(_attached);
    setState(_attached.clear);
    var ok = false;
    try {
      final packed = await packMessage(
        words.isEmpty ? l.attachmentOnly : words,
        kept,
        upload: c == null ? null : (path, bytes) => c.writeFile('platform', path, bytes),
        notSent: l.attachmentNotSent,
      );
      ok = await widget.onSend(packed.text, packed.images);
    } on Object {
      ok = false;
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) {
      _text.text = words;
      setState(() => _attached.addAll(kept));
    }
  }

  // ---- the microphone: the full composer's «press and talk»; the words go into the box ----

  Future<void> _talkStart() async {
    final l = AppLocalizations.of(context);
    setState(() => _note = null);
    await AppScope.read(context).voice.startRecording(l);
  }

  Future<void> _talkEnd() async {
    final l = AppLocalizations.of(context);
    final app = AppScope.read(context);
    final lang = app.locale?.languageCode ?? Localizations.localeOf(context).languageCode;
    final heard = await app.voice.stopAndTranscribe(l, lang);
    if (!mounted || heard == null) return;
    final now = _text.text.trimRight();
    _text.text = now.isEmpty ? heard : '$now $heard';
    _text.selection = TextSelection.collapsed(offset: _text.text.length);
    widget.onTyping?.call(_text.text);
  }

  Future<void> _attach() async {
    final files = await chooseAttachments(context, pickFilesForSimple);
    for (final (name, bytes) in files) {
      await _add(name, bytes);
    }
  }

  /// The composer's own rules: a photo is redrawn when big, at most ten files, 25 MB each.
  Future<void> _add(String name, Uint8List bytes) async {
    final l = AppLocalizations.of(context);
    if (_attached.length >= kMaxAttached) {
      setState(() => _note = l.cvTooMany('$kMaxAttached'));
      return;
    }
    final a = await prepareAttachment(name, bytes);
    if (!mounted) return;
    if (a == null) {
      setState(() => _note = l.attachmentTooBig(name));
      return;
    }
    setState(() {
      _note = null;
      _attached.add(a);
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final app = AppScope.of(context);
    final target = widget.sessionId ?? app.simple.lastSent;
    final view = target == null ? null : app.live.views[target];
    return ListenableBuilder(
      listenable: Listenable.merge([app.live, ?view]),
      builder: (context, _) {
        final running = view?.running ?? false;
        // One line is as tall as the buttons, the text in the middle of it; more lines grow and
        // the buttons stay at the bottom (2026-12-05, as the page's `--smp-h`).
        final h = widget.big ? 46.0 : 42.0;
        const fontSize = 16.5, lineHeight = 1.4;
        return Container(
          margin: EdgeInsets.fromLTRB(16, 6, 16, widget.big ? 14 : 12),
          padding: EdgeInsets.fromLTRB(
            10,
            widget.big ? 10 : 6,
            widget.big ? 10 : 6,
            widget.big ? 10 : 6,
          ),
          decoration: BoxDecoration(
            color: c.panel,
            borderRadius: BorderRadius.circular(20),
            boxShadow: _shadow(context, big: true),
            border: _ring(context),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_attached.isNotEmpty || _note != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 0, 0, 4),
                  child: Wrap(
                    key: const Key('simple-attachments'),
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      for (final (i, a) in _attached.indexed)
                        InputChip(
                          key: Key('simple-attached-$i'),
                          visualDensity: VisualDensity.compact,
                          avatar: a is AttachedImage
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
                          onDeleted: () => setState(() => _attached.removeAt(i)),
                        ),
                      if (_note != null)
                        Text(_note!, style: TextStyle(color: c.err, fontSize: 12.5)),
                    ],
                  ),
                ),
              ListenableBuilder(
                listenable: app.voice,
                builder: (context, _) {
                  final v = app.voice;
                  final line = v.recording
                      ? l.voiceListening
                      : v.transcribing
                      ? l.voiceWriting
                      : v.problem;
                  if (line == null) return const SizedBox.shrink();
                  final bad = v.problem != null && !v.recording && !v.transcribing;
                  return Padding(
                    key: const Key('simple-voice-line'),
                    padding: const EdgeInsets.fromLTRB(8, 0, 0, 4),
                    child: Row(
                      children: [
                        if (!v.recording && v.transcribing)
                          RgSpinner(size: 15, color: c.dim)
                        else
                          RgIcon(
                            v.recording ? RgIcons.mic : RgIcons.alert,
                            size: 15,
                            color: v.recording || bad ? c.err : c.dim,
                          ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            line,
                            style: TextStyle(color: bad ? c.err : c.dim, fontSize: 13),
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  IconButton(
                    key: const Key('simple-attach'),
                    tooltip: l.attach,
                    padding: EdgeInsets.zero,
                    style: IconButton.styleFrom(
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      minimumSize: Size(h, h),
                      fixedSize: Size(h, h),
                    ),
                    onPressed: () => unawaited(_attach()),
                    icon: RgIcon(RgIcons.paperclip, size: 20, color: c.dim),
                  ),
                  Expanded(
                    child: SendKeys(
                      onSend: () => unawaited(_send()),
                      child: TextField(
                        key: Key(widget.big ? 'simple-ask' : 'simple-reply'),
                        controller: _text,
                        minLines: 1,
                        maxLines: 6,
                        // Enter is a new line everywhere (2026-12-04: the person could not go to a
                        // new line on the phone); the button sends, and Ctrl+Enter on a computer,
                        // as in the full conversation (SendKeys).
                        keyboardType: TextInputType.multiline,
                        textInputAction: TextInputAction.newline,
                        onChanged: widget.onTyping,
                        style: TextStyle(fontSize: fontSize, color: c.text, height: lineHeight),
                        decoration: InputDecoration(
                          hintText: widget.hint,
                          hintMaxLines: 1,
                          hintStyle: const TextStyle(overflow: TextOverflow.ellipsis),
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          filled: false,
                          isDense: true,
                          contentPadding: EdgeInsets.symmetric(
                            vertical: (h - fontSize * lineHeight) / 2,
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  TalkButton(
                    key: const Key('simple-talk'),
                    size: h,
                    onStart: () => unawaited(_talkStart()),
                    onEnd: () => unawaited(_talkEnd()),
                    onCancel: () => unawaited(app.voice.cancelRecording()),
                    onTap: () => setState(() => _note = l.voiceHoldToTalk),
                  ),
                  const SizedBox(width: 2),
                  if (running && target != null) ...[
                    Semantics(
                      button: true,
                      label: l.stop,
                      child: Material(
                        color: c.panel2,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                          side: BorderSide(color: c.accent, width: 1.5),
                        ),
                        child: InkWell(
                          key: const Key('simple-stop'),
                          borderRadius: BorderRadius.circular(12),
                          onTap: () {
                            if (!app.interrupt(target)) {
                              setState(() => _note = l.cvStopWhenBack);
                            }
                          },
                          child: SizedBox(
                            width: h,
                            height: h,
                            child: Center(child: RgIcon(RgIcons.stop, size: 16, color: c.text)),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                  ],
                  Semantics(
                    button: true,
                    label: l.smpSend,
                    child: Material(
                      color: widget.send ?? c.accent,
                      borderRadius: BorderRadius.circular(12),
                      child: InkWell(
                        key: Key(widget.big ? 'simple-ask-send' : 'simple-reply-send'),
                        borderRadius: BorderRadius.circular(12),
                        onTap: _busy ? null : () => unawaited(_send()),
                        child: SizedBox(
                          width: h,
                          height: h,
                          child: const Center(
                            child: RgIcon(RgIcons.send, size: 18, color: Colors.white),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}

/// A topic's state in words.
String stateWord(AppLocalizations l, TopicState s) => switch (s) {
  TopicState.waiting => l.smpWaiting,
  TopicState.working => l.smpWorking,
  TopicState.ready => l.smpReady,
};

String _greeting(AppLocalizations l, String name) {
  final key = greetingKey(DateTime.now().hour);
  if (name.isEmpty) {
    return switch (key) {
      'smpMorning' => l.smpMorning,
      'smpAfternoon' => l.smpAfternoon,
      _ => l.smpEvening,
    };
  }
  return switch (key) {
    'smpMorning' => l.smpMorningName(name),
    'smpAfternoon' => l.smpAfternoonName(name),
    _ => l.smpEveningName(name),
  };
}

/// A conversation with the Chat (Satellite, 3.12.1), read as a document like a topic.
Future<void> openChat(BuildContext context, String id, String title) => Navigator.of(context).push(
  MaterialPageRoute<void>(
    builder: (_) => TopicScreen(id: id, title: title, chat: true),
  ),
);

String _shortTitle(String text) {
  final t = text.trim();
  return t.length > 48 ? '${t.substring(0, 47)}…' : t;
}

/// God's friendly nudge under him (3.12.1): a tap opens its topic, or only «Oggi»'s invitation;
/// nothing is created until the person writes.
class _NudgeBalloon extends StatelessWidget {
  const _NudgeBalloon({required this.nudge});

  final GodNudge nudge;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Container(
          key: const Key('simple-nudge'),
          margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          decoration: BoxDecoration(
            color: c.panel,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: c.accent, width: 1.5),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: InkWell(
                  key: const Key('simple-nudge-open'),
                  borderRadius: BorderRadius.circular(16),
                  onTap: () => nudge.adviceId != null
                      ? unawaited(
                          app.openAdviceNudge(nudge.adviceId!, satellite: nudge.fromSatellite),
                        )
                      : app.simple.openNudge(topicId: nudge.topicId, text: nudge.text),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 4, 12),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // A personal word is Satellite's: its moon, not God's.
                        if (nudge.fromSatellite && app.chatAgentId != null) ...[
                          MascotView(
                            key: const Key('simple-nudge-satellite'),
                            agentId: app.chatAgentId,
                            size: 28,
                          ),
                          const SizedBox(width: 10),
                        ],
                        Expanded(
                          child: Text(
                            nudge.text,
                            style: TextStyle(color: c.text, fontSize: 15.5, height: 1.4),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              IconButton(
                key: const Key('simple-nudge-close'),
                tooltip: l.close,
                onPressed: app.simple.closeNudge,
                icon: RgIcon(RgIcons.x, size: 16, color: c.dim),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// When a chat was last used, in plain words («Oggi, 13:05», «Ieri», a date).
String _chatWhen(AppLocalizations l, String iso) {
  final at = DateTime.tryParse(iso)?.toLocal();
  if (at == null) return '';
  final now = DateTime.now();
  final days = DateTime(
    now.year,
    now.month,
    now.day,
  ).difference(DateTime(at.year, at.month, at.day)).inDays;
  String two(int v) => v.toString().padLeft(2, '0');
  if (days == 0) return l.smpTodayAt('${two(at.hour)}:${two(at.minute)}');
  if (days == 1) return l.smpYesterday;
  return '${at.day}/${at.month}';
}

/// Satellite's list: the Chat's latest conversations, newest first.
class _RecentChats extends StatelessWidget {
  const _RecentChats({required this.app});

  final AppController app;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final rows = recentChats(app.live.sessions, app.chatAgentId);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
          child: Text(
            l.smpRecentChats,
            style: TextStyle(
              fontSize: 13,
              color: c.dim,
              fontWeight: FontWeight.w600,
              letterSpacing: 0.5,
            ),
          ),
        ),
        if (rows.isEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 10, 20, 24),
            child: Text(l.smpNoChats, style: TextStyle(color: c.dim, fontSize: 15)),
          )
        else
          for (final r in rows)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: Material(
                color: c.panel,
                borderRadius: BorderRadius.circular(14),
                child: InkWell(
                  key: Key('chat-${r.id}'),
                  borderRadius: BorderRadius.circular(14),
                  onTap: () => openChat(context, r.id, r.title ?? l.smpUntitledChat),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          r.title ?? l.smpUntitledChat,
                          style: TextStyle(
                            color: c.text,
                            fontSize: 15.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          _chatWhen(l, r.lastAt ?? r.createdAt),
                          style: TextStyle(color: c.dim, fontSize: 13),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
          child: Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              key: const Key('chats-archived'),
              onPressed: () => Navigator.of(context)
                  .push(MaterialPageRoute<void>(builder: (_) => const SimpleChatArchiveScreen())),
              icon: RgIcon(RgIcons.archive, size: 15, color: c.accent),
              label: Text(l.smpChatsArchived, style: TextStyle(color: c.accent, fontSize: 14.5)),
            ),
          ),
        ),
      ],
    );
  }
}

/// «Archiviate»: the Chat's older conversations, newest first, with a search by title and by what
/// was said (`GET /api/conversations/search`, the same the full interface and the agents use).
/// One tap opens a chat as the recent ones do. The list is the one the app already holds (no paging
/// in the API).
class SimpleChatArchiveScreen extends StatefulWidget {
  const SimpleChatArchiveScreen({super.key});

  @override
  State<SimpleChatArchiveScreen> createState() => _SimpleChatArchiveScreenState();
}

class _SimpleChatArchiveScreenState extends State<SimpleChatArchiveScreen> {
  String _q = '';
  Set<String> _found = const {};
  Timer? _search;

  @override
  void dispose() {
    _search?.cancel();
    super.dispose();
  }

  void _changed(String v) {
    setState(() => _q = v);
    _search?.cancel();
    final words = v.trim();
    if (words.isEmpty) {
      setState(() => _found = const {});
      return;
    }
    final client = AppScope.read(context).client;
    if (client == null) return;
    _search = Timer(const Duration(milliseconds: 300), () async {
      try {
        final hits = await client.searchConversations(words, limit: 50);
        if (!mounted || _q.trim() != words) return;
        setState(() => _found = {for (final h in hits) h.sessionId});
      } on Object {
        // The title search still works.
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final list = archivedChats(app.live.sessions, app.chatAgentId, query: _q, byContent: _found);
    return Scaffold(
      key: const Key('simple-chat-archive'),
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: Column(
              children: [
                _Top(title: l.smpChatsArchiveTitle),
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(4, 4, 4, 12),
                        child: Text(
                          l.smpChatsArchiveLead,
                          style: TextStyle(color: c.dim, fontSize: 15, height: 1.45),
                        ),
                      ),
                      TextField(
                        key: const Key('chats-search'),
                        decoration: InputDecoration(
                          hintText: l.smpChatsSearchHint,
                          prefixIcon: Padding(
                            padding: const EdgeInsets.all(12),
                            child: RgIcon(RgIcons.search, size: 16, color: c.dim),
                          ),
                        ),
                        onChanged: _changed,
                      ),
                      const SizedBox(height: 6),
                      if (list.isEmpty)
                        Padding(
                          padding: const EdgeInsets.all(8),
                          child: Text(
                            _q.trim().isEmpty ? l.smpChatsArchiveEmpty : l.smpNothingFound,
                            style: TextStyle(color: c.dim, fontSize: 15),
                          ),
                        )
                      else
                        _Group(
                          children: [
                            for (final r in list)
                              _Row(
                                key: Key('archived-chat-${r.id}'),
                                title: r.title ?? l.smpUntitledChat,
                                trailing: Text(
                                  _chatWhen(l, r.lastAt ?? r.createdAt),
                                  style: TextStyle(color: c.dim, fontSize: 13.5),
                                ),
                                onTap: () => openChat(context, r.id, r.title ?? l.smpUntitledChat),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

Future<void> openTopic(BuildContext context, String id, String title) {
  AppScope.read(context).simple.opened(id);
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => TopicScreen(id: id, title: title),
    ),
  );
}

/// Requests and questions of no topic (an automation's): «Oggi» shows a line for them.
({List<PermissionRequest> approvals, List<QuestionRequest> questions}) waitingElsewhere(
  LiveModel live,
  List<TopicView> topics,
) {
  final known = {for (final t in topics) t.id};
  bool mine(TopicRef? t, String? sid) =>
      (t != null && known.contains(t.id)) || (sid != null && known.contains(sid));
  return (
    approvals: [
      for (final r in live.approvals)
        if (!mine(r.topic, r.sessionId)) r,
    ],
    questions: [
      for (final q in live.questions)
        if (!mine(q.topic, q.sessionId)) q,
    ],
  );
}

/// «Oggi»: the greeting, the big box, the topics in progress.
class TodayScreen extends StatefulWidget {
  const TodayScreen({super.key});

  @override
  State<TodayScreen> createState() => _TodayScreenState();
}

class _TodayScreenState extends State<TodayScreen> {
  @override
  void initState() {
    super.initState();
    unawaited(AppScope.read(context).simple.refresh());
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Scaffold(
      key: const Key('simple-today'),
      body: Container(
        // As tall as the window: the wash goes to the bottom, however few the topics.
        constraints: const BoxConstraints.expand(),
        decoration: _wash(context),
        child: SafeArea(
          child: ListenableBuilder(
            listenable: Listenable.merge([app.simple, app.live]),
            builder: (context, _) {
              final s = app.simple;
              final other = waitingElsewhere(app.live, s.topics);
              final others = other.approvals.length + other.questions.length;
              // Satellite in front (3.12.1): the Chat's words, box and latest conversations.
              final chat = s.front == StageFront.chat;
              // A nudge about a topic opened it (3.12.1): once, after this frame.
              if (s.openTopicId case final id?) {
                s.openTopicId = null;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (context.mounted) unawaited(openTopic(context, id, s.titleOf(id) ?? ''));
                });
              }
              // A word of Satellite already answered opened its conversation: once, after this frame.
              if (s.openChatId case final id?) {
                s.openChatId = null;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (context.mounted) {
                    final row = app.live.sessions.where((r) => r.id == id).firstOrNull;
                    unawaited(openChat(context, id, row?.title ?? l.smpUntitledChat));
                  }
                });
              }
              // The scroll, and the agents' strip floating under it (3.12.2): always in sight.
              // The content pads itself with the strip's real height only; the balloon opens over it.
              final band = SimpleStrip.shows(app) ? stripBandHeight(context) : 0.0;
              return Stack(
                children: [
                  Positioned(
                    left: 0,
                    right: 0,
                    top: 0,
                    bottom: band,
                    child: SingleChildScrollView(
                      child: _Column(
                        width: 980,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Padding(
                              padding: const EdgeInsets.fromLTRB(20, 8, 8, 0),
                              child: Row(
                                children: [
                                  Text(
                                    kProductName,
                                    style: TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 15,
                                      color: c.dim,
                                    ),
                                  ),
                                  const Spacer(),
                                  IconButton(
                                    key: const Key('simple-settings'),
                                    tooltip: l.smpSettings,
                                    onPressed: () => Navigator.of(context).push(
                                      MaterialPageRoute<void>(
                                        builder: (_) => const SimpleSettingsScreen(),
                                      ),
                                    ),
                                    icon: RgIcon(RgIcons.settings, size: 21, color: c.text),
                                  ),
                                ],
                              ),
                            ),
                            // 3.12.1: God giant at the centre, above the greeting.
                            const SimpleStage(),
                            if (!chat && s.nudge != null) _NudgeBalloon(nudge: s.nudge!),
                            Padding(
                              padding: const EdgeInsets.fromLTRB(20, 10, 20, 14),
                              child: Column(
                                children: [
                                  Text(
                                    _greeting(l, app.personName.trim()),
                                    key: const Key('simple-greeting'),
                                    textAlign: TextAlign.center,
                                    style: TextStyle(
                                      fontSize: 28,
                                      fontWeight: FontWeight.w700,
                                      color: c.text,
                                      height: 1.2,
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    chat
                                        ? ((s.inviteSatellite ? s.invite : null) ?? l.smpChatLead)
                                        : ((s.inviteSatellite ? null : s.invite) ?? l.smpHeroLead),
                                    textAlign: TextAlign.center,
                                    style: TextStyle(fontSize: 15.5, color: c.dim),
                                  ),
                                ],
                              ),
                            ),
                            AskBox(
                              key: Key('simple-ask-${s.front.name}'),
                              big: true,
                              hint: chat ? l.smpChatHint : l.smpAskHint,
                              send: chat ? satelliteLilac : null,
                              onTyping: s.typed,
                              onSend: (text, images) async {
                                // Satellite's own word: the reply is a Chat conversation that
                                // starts with its words (never a topic of God).
                                final replyTo = s.inviteAdvice;
                                if (chat && s.inviteSatellite && replyTo != null) {
                                  final sid = await s.replySatellite(replyTo, text, images: images);
                                  if (sid == null || !context.mounted) return false;
                                  unawaited(openChat(context, sid, _shortTitle(text)));
                                  return true;
                                }
                                if (chat) {
                                  final sid = await s.askChat(
                                    text,
                                    chatAgent: app.ensureChatAgent,
                                    send: (sid, text, images) =>
                                        app.send(sid, text, images: images),
                                    images: images,
                                  );
                                  if (sid == null || !context.mounted) return false;
                                  unawaited(openChat(context, sid, _shortTitle(text)));
                                  return true;
                                }
                                // A generic nudge's invitation goes once the person writes.
                                final adviceId = s.inviteAdvice;
                                s.wrote();
                                final r = await s.ask(text, images: images, adviceId: adviceId);
                                if (r == null || !context.mounted) return false;
                                unawaited(openTopic(context, r.sessionId, r.routed.title));
                                return true;
                              },
                            ),
                            if (!chat && s.routingText != null) _Routing(text: s.routingText!),
                            if (s.error != null) _ErrorLine(s.error!),
                            if (chat) _RecentChats(app: app),
                            if (!chat && others > 0)
                              _WaitingLine(
                                text: others == 1 ? l.smpOtherOne : l.smpOtherMany('$others'),
                                onTap: () => Navigator.of(context).push(
                                  MaterialPageRoute<void>(
                                    builder: (_) => const SimpleRequestsScreen(),
                                  ),
                                ),
                              ),
                            // The ready-made assistants (3.12, still to be defined): none, nothing shown.
                            if (!chat && s.assistants.isNotEmpty) _Assistants(list: s.assistants),
                            // «Oggi» of God's advice (p3.16.0): the summary and what he suggests.
                            if (!chat) const GodTodayView(),
                            if (!chat)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
                                child: Text(
                                  l.smpInProgress,
                                  style: TextStyle(
                                    fontSize: 13,
                                    color: c.dim,
                                    fontWeight: FontWeight.w600,
                                    letterSpacing: 0.5,
                                  ),
                                ),
                              ),
                            if (chat)
                              const SizedBox.shrink()
                            else if (s.topics.isEmpty && s.trouble != null)
                              _TopicsTrouble(why: s.trouble!)
                            else if (s.topics.isEmpty)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(20, 10, 20, 10),
                                child: Text(
                                  s.loaded ? l.smpNoTopics : l.smpLoading,
                                  style: TextStyle(color: c.dim, fontSize: 15, height: 1.45),
                                ),
                              )
                            else
                              _Cards(topics: s.topics),
                            if (!chat)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(12, 6, 20, 24),
                                child: Align(
                                  alignment: Alignment.centerLeft,
                                  child: TextButton.icon(
                                    key: const Key('simple-archive'),
                                    onPressed: () => Navigator.of(context).push(
                                      MaterialPageRoute<void>(
                                        builder: (_) => const SimpleArchiveScreen(),
                                      ),
                                    ),
                                    icon: RgIcon(RgIcons.archive, size: 16, color: c.accent2),
                                    label: Text(
                                      l.smpArchive('${s.archivedCount}'),
                                      style: TextStyle(color: c.accent2, fontSize: 14.5),
                                    ),
                                  ),
                                ),
                              ),
                            // The small apps agents made (3.12.9), as the page's «Oggi».
                            if (!chat)
                              Padding(
                                padding: const EdgeInsets.fromLTRB(12, 0, 20, 24),
                                child: Align(
                                  alignment: Alignment.centerLeft,
                                  child: TextButton.icon(
                                    key: const Key('simple-artifacts'),
                                    onPressed: () => Navigator.of(context).push(
                                      MaterialPageRoute<void>(
                                        builder: (_) => const SimpleArtifactsScreen(),
                                      ),
                                    ),
                                    icon: RgIcon(RgIcons.canvas, size: 16, color: c.accent2),
                                    label: Text(
                                      l.smpArtifacts,
                                      style: TextStyle(color: c.accent2, fontSize: 14.5),
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  // 3.12.1: every agent's mascot in a strip at the bottom.
                  const Positioned(left: 0, right: 0, bottom: 0, child: SimpleStrip()),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

/// The topics did not come (3.12.1, the page's `TopicsTrouble`): a server before 3.12 is said in
/// words, with the full interface offered; any other error offers to try again.
class _TopicsTrouble extends StatelessWidget {
  const _TopicsTrouble({required this.why});

  final String why;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.read(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final old = why == 'old';
    ButtonStyle style(bool main) => FilledButton.styleFrom(
      backgroundColor: main ? c.accent : Color.lerp(c.panel2, c.accent, 0.09),
      foregroundColor: main ? Colors.white : c.text,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    );
    return Container(
      key: Key('simple-trouble-$why'),
      margin: const EdgeInsets.fromLTRB(20, 4, 20, 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Color.lerp(c.panel2, c.accent, 0.09),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            old ? l.smpOldServer : l.smpTopicsFailed,
            style: TextStyle(color: c.text, fontSize: 15, height: 1.45),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (!old)
                FilledButton(
                  key: const Key('simple-trouble-retry'),
                  style: style(true),
                  onPressed: () => unawaited(app.simple.refresh()),
                  child: Text(l.smpTryAgain),
                ),
              FilledButton(
                key: const Key('simple-trouble-full'),
                style: style(old),
                onPressed: () => app.setUi('full'),
                child: Text(l.smpFullView),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// What was just sent from «Oggi», while God chooses its topic (3.12.1: no wait in silence).
class _Routing extends StatelessWidget {
  const _Routing({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Align(
      alignment: Alignment.centerRight,
      child: Container(
        key: const Key('smp-routing'),
        margin: const EdgeInsets.fromLTRB(48, 4, 20, 4),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: c.panel2,
          border: Border.all(color: c.line),
          borderRadius: const BorderRadius.only(
            topLeft: Radius.circular(16),
            topRight: Radius.circular(16),
            bottomLeft: Radius.circular(16),
            bottomRight: Radius.circular(4),
          ),
        ),
        child: Semantics(
          liveRegion: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(text),
              const SizedBox(height: 4),
              Text(l.smpRouting, style: TextStyle(color: c.dim, fontSize: 13)),
            ],
          ),
        ),
      ),
    );
  }
}

class _ErrorLine extends StatelessWidget {
  const _ErrorLine(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
      child: Text(text, style: TextStyle(color: c.err, fontSize: 14)),
    );
  }
}

class _WaitingLine extends StatelessWidget {
  const _WaitingLine({required this.text, required this.onTap});

  final String text;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      child: Material(
        color: c.panel,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: const Key('simple-waiting'),
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              border: Border(left: BorderSide(color: c.accent, width: 4)),
            ),
            child: Row(
              children: [
                Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(text, style: TextStyle(fontSize: 15, color: c.text)),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Assistants extends StatelessWidget {
  const _Assistants({required this.list});

  final List<SimpleAssistant> list;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final s = AppScope.read(context).simple;
    return SizedBox(
      height: 76,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        children: [
          for (final a in list)
            Padding(
              padding: const EdgeInsets.only(right: 10),
              child: Material(
                color: c.panel,
                borderRadius: BorderRadius.circular(16),
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: () => unawaited(s.ask(a.ask)),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(a.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                        Text(a.line, style: TextStyle(fontSize: 13, color: c.dim)),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The topics' cards: two in a row on a phone, up to four on a computer.
/// The agents on a topic's card (3.12.1, the page's `CardMascots`): small and overlapping like
/// the strip, each with its live state; nobody, nothing.
class _CardMascots extends StatelessWidget {
  const _CardMascots({required this.ids});

  final List<String> ids;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final list = [for (final id in ids) ?app.agents.where((a) => a.id == id).firstOrNull];
    if (list.isEmpty) return const SizedBox.shrink();
    const size = 28.0;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: SizedBox(
        height: size,
        width: size + (list.length - 1) * (size - 10),
        child: Stack(
          children: [
            for (var i = list.length - 1; i >= 0; i--)
              Positioned(
                left: i * (size - 10),
                child: MascotView(
                  key: Key('card-agent-${list[i].id}'),
                  agentId: list[i].id,
                  spec: list[i].mascot,
                  state: app.live.mascotStateOf(list[i].id),
                  size: size,
                  label: l.smpAgentIs(
                    list[i].name,
                    words.stateWord(l, app.live.mascotStateOf(list[i].id)),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Cards extends StatelessWidget {
  const _Cards({required this.topics});

  final List<TopicView> topics;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final width = box.maxWidth - 32;
      final cols = width < 520 ? 2 : (width / 210).floor().clamp(2, 4);
      const gap = 10.0;
      final w = (width - gap * (cols - 1)) / cols;
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 8),
        child: Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final t in topics)
              SizedBox(
                width: w,
                child: TopicCard(topic: t),
              ),
          ],
        ),
      );
    },
  );
}

/// One topic's card: its title, a line about it, its state in words.
class TopicCard extends StatelessWidget {
  const TopicCard({super.key, required this.topic});

  final TopicView topic;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final t = topic;
    final waiting = t.state == TopicState.waiting;
    // The shadow outside the card, the ripple inside it.
    return DecoratedBox(
      decoration: BoxDecoration(
        color: c.panel,
        borderRadius: BorderRadius.circular(18),
        boxShadow: _shadow(context),
        border: _ring(context),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          key: Key('topic-${t.id}'),
          borderRadius: BorderRadius.circular(18),
          onTap: () => unawaited(openTopic(context, t.id, t.title)),
          child: Container(
            constraints: const BoxConstraints(minHeight: 116),
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    if (t.pinned) ...[
                      RgIcon(RgIcons.pin, size: 13, color: c.dim),
                      const SizedBox(width: 6),
                    ],
                    Expanded(
                      child: Text(
                        t.title,
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15.5,
                          color: c.text,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  t.summary ?? l.smpJustStarted,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 13.5, color: c.dim, height: 1.35),
                ),
                if (t.from != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      l.smpFrom(t.from!),
                      style: TextStyle(fontSize: 12.5, color: c.dim, fontStyle: FontStyle.italic),
                    ),
                  ),
                // 3.12.1: who opened it and who works on its tasks, small and overlapping.
                _CardMascots(ids: t.agents),
                const SizedBox(height: 10),
                Container(
                  key: Key('topic-state-${t.id}'),
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                  decoration: BoxDecoration(
                    color: waiting ? c.accent : Color.lerp(c.panel2, c.accent, 0.09),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          stateWord(l, t.state),
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            color: waiting ? Colors.white : Color.lerp(c.text, c.accent, 0.22),
                          ),
                        ),
                      ),
                      if (t.unread > 0) ...[
                        const SizedBox(width: 6),
                        Semantics(
                          label: l.smpUnread,
                          child: Container(
                            width: 7,
                            height: 7,
                            decoration: BoxDecoration(
                              color: waiting ? Colors.white : c.accent,
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The top of a screen: back, a title, what else it offers.
class _Top extends StatelessWidget {
  const _Top({required this.title, this.trailing, this.cost});

  final String title;
  final Widget? trailing;

  /// «Speso qui: $0.25» (3.12.1).
  final String? cost;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 6, 6, 6),
      child: Row(
        children: [
          IconButton(
            key: const Key('simple-back'),
            tooltip: l.smpBack,
            onPressed: () => Navigator.of(context).maybePop(),
            icon: RgIcon(RgIcons.chevronLeft, size: 24, color: c.accent2),
          ),
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: c.text),
            ),
          ),
          if (cost != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Text(
                cost!,
                key: const Key('simple-cost'),
                style: TextStyle(color: c.dim, fontSize: 13),
              ),
            ),
          ?trailing,
        ],
      ),
    );
  }
}

/// A topic, read as a document; its decisions in a box; «Rispondi…» at the bottom.
class TopicScreen extends StatefulWidget {
  const TopicScreen({super.key, required this.id, required this.title, this.chat = false});

  final String id;
  final String title;

  /// A conversation with the Chat (3.12.1): no topic menu, replies go to the same conversation.
  final bool chat;

  @override
  State<TopicScreen> createState() => _TopicScreenState();
}

class _TopicScreenState extends State<TopicScreen> {
  late final AppController _app = AppScope.read(context);
  late final SessionView _view = _app.follow(widget.id);
  final _scroll = ScrollController();

  /// Following the newest text, as the full interface (`following_list.dart`): «Vai in fondo»,
  /// «Nuovo testo».
  final _follow = FollowController();

  @override
  void dispose() {
    _app.unfollow(widget.id);
    _follow.dispose();
    _scroll.dispose();
    super.dispose();
  }

  /// A message sent: back at the bottom and following again.
  void _toEnd() => _follow.resume();

  Future<void> _move(int seq) async {
    final r = await showMoveSheet(context, from: widget.id, seq: seq);
    if (r == null || !mounted) return;
    unawaited(
      Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(
          builder: (_) => TopicScreen(id: r.sessionId, title: r.routed.title),
        ),
      ),
    );
  }

  Future<void> _menu(BuildContext context, TopicView? t, String title) async {
    final l = AppLocalizations.of(context);
    final box = context.findRenderObject() as RenderBox?;
    final at = box == null ? Offset.zero : box.localToGlobal(box.size.topRight(Offset.zero));
    final what = await showRgMenu<String>(context, at, [
      RgMenuEntry('rename', RgIcons.pencil, l.smpRename, key: const Key('topic-rename')),
      RgMenuEntry(
        'pin',
        RgIcons.pin,
        t?.pinned == true ? l.smpUnpin : l.smpPin,
        key: const Key('topic-pin'),
      ),
      RgMenuEntry('archive', RgIcons.archive, l.smpArchiveThis, key: const Key('topic-archive')),
    ]);
    if (!context.mounted) return;
    final s = _app.simple;
    switch (what) {
      case 'rename':
        final name = await askText(context, title: l.smpRename, initial: title, yes: l.smpRename);
        if (name != null && name.trim().isNotEmpty) await s.rename(widget.id, name.trim());
      case 'pin':
        await s.pin(widget.id, !(t?.pinned ?? false));
      case 'archive':
        if (await s.archive(widget.id) && context.mounted) Navigator.of(context).maybePop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Scaffold(
      key: const Key('simple-topic'),
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: ListenableBuilder(
              listenable: Listenable.merge([_view, _app.live, _app.simple]),
              builder: (context, _) {
                final t = widget.chat ? null : _app.simple.topic(widget.id);
                final row = widget.chat
                    ? _app.live.sessions.where((r) => r.id == widget.id).firstOrNull
                    : null;
                final title = t?.title ?? row?.title ?? widget.title;
                final items = documentItems(_view.items);
                final approvals = [
                  for (final r in _app.live.approvals)
                    if (r.topic?.id == widget.id || r.sessionId == widget.id) r,
                ];
                final asked = {
                  for (final i in items)
                    if (i is QuestionItem) i.requestId,
                };
                final questions = [
                  for (final q in _app.live.questions)
                    if ((q.topic?.id == widget.id || q.sessionId == widget.id) &&
                        !asked.contains(q.requestId))
                      q,
                ];
                final open = {for (final q in _app.live.questions) q.requestId};
                // Who works here: God in a topic, else the conversation's agent.
                final worker = widget.chat
                    ? _app.agents.where((a) => a.id == row?.agentId).firstOrNull
                    : _app.god;
                final call = _view.call;
                final doing = workWord(
                  _view.events,
                  running: _view.running,
                  thinking:
                      _view.running &&
                      call != null &&
                      (call.writing == 'thinking' || call.firstToken == null),
                  waiting: approvals.isNotEmpty || questions.isNotEmpty,
                );
                final cost = conversationCost(_view.events);
                return Column(
                  children: [
                    _Top(
                      title: title,
                      // What this conversation cost: everyone's to know (3.12.1).
                      cost: cost > 0 ? l.smpSpentHere(usd(cost)) : null,
                      trailing: widget.chat
                          ? null
                          : Builder(
                              builder: (ctx) => IconButton(
                                key: const Key('topic-more'),
                                tooltip: l.smpMore,
                                onPressed: () => unawaited(_menu(ctx, t, title)),
                                icon: RgIcon(RgIcons.more, size: 20, color: c.text),
                              ),
                            ),
                    ),
                    Expanded(
                      child: Builder(
                        builder: (context) {
                          // The rows, oldest first: the stored items, then what is being written
                          // and what waits for the person.
                          final rows = <Widget>[
                            for (final i in items)
                              _DocItem(
                                key: Key('doc-${i.key}'),
                                item: i,
                                topicId: widget.id,
                                open: open,
                                onMove: _move,
                              ),
                            if (items.isEmpty && _view.liveText.isEmpty)
                              Text(
                                _view.synced ? l.smpEmptyTopic : l.smpLoading,
                                style: TextStyle(color: c.dim, fontSize: 15),
                              ),
                            if (_view.liveText.isNotEmpty)
                              SafeMarkdown(_view.liveText, reading: true, cursor: true),
                            // While it works: only its mascot and a word (3.12.1).
                            if (doing != null && _view.liveText.isEmpty)
                              _Working(switch (doing) {
                                'wait' => l.smpDoingWait,
                                'search' => l.smpDoingSearch,
                                'work' => l.smpDoingWork,
                                _ => l.smpDoingThink,
                              }, agent: worker),
                            for (final r in approvals)
                              Decision(key: Key('decide-${r.requestId}'), request: r),
                            for (final q in questions) _QuestionBox(q: q),
                          ];
                          return FollowingList(
                            listKey: const Key('topic-doc'),
                            controller: _scroll,
                            follow: _follow,
                            count: rows.length,
                            history: items.length,
                            settled: _view.synced,
                            padding: const EdgeInsets.fromLTRB(20, 6, 20, 18),
                            itemBuilder: (context, at) => rows[at],
                          );
                        },
                      ),
                    ),
                    AskBox(
                      hint: l.smpReplyHint,
                      sessionId: widget.id,
                      onSend: (text, images) async {
                        if (widget.chat) {
                          final ok = await _app.send(widget.id, text, images: images);
                          _toEnd();
                          return ok;
                        }
                        final r = await _app.simple.ask(text, topicId: widget.id, images: images);
                        _toEnd();
                        return r != null;
                      },
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

class _Working extends StatelessWidget {
  const _Working(this.text, {this.agent});

  final String text;

  /// The agent at work: its mascot, small, with its live state (3.12.1).
  final Agent? agent;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        key: const Key('simple-working'),
        children: [
          if (agent case final a?)
            MascotView(
              agentId: a.id,
              spec: a.mascot,
              state: AppScope.of(context).live.mascotStateOf(a.id),
              size: 32,
            )
          else
            for (var i = 0; i < 3; i++)
              Container(
                margin: const EdgeInsets.only(right: 4),
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  color: c.accent.withValues(alpha: 0.4 + i * 0.25),
                  shape: BoxShape.circle,
                ),
              ),
          const SizedBox(width: 6),
          Text(text, style: TextStyle(color: c.dim, fontSize: 15.5)),
        ],
      ),
    );
  }
}

/// One piece of the document.
class _DocItem extends StatelessWidget {
  const _DocItem({
    super.key,
    required this.item,
    required this.topicId,
    required this.open,
    required this.onMove,
  });

  final ChatItem item;
  final String topicId;
  final Set<String> open;
  final void Function(int seq) onMove;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final simple = AppScope.read(context).simple;
    switch (item) {
      case UserItem(:final text, :final seq, :final movedFrom):
        final cut = text.indexOf('\n\n<attachment name="');
        final words = cut < 0 ? text : text.substring(0, cut);
        return Padding(
          padding: const EdgeInsets.only(top: 6, bottom: 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              if (movedFrom != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text(l.smpMovedHere, style: TextStyle(fontSize: 13, color: c.dim)),
                ),
              GestureDetector(
                onLongPress: seq == null ? null : () => onMove(seq),
                child: Container(
                  constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.75),
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(
                    color: Color.lerp(c.panel2, c.accent, 0.09),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: SelectableText(
                    words,
                    style: TextStyle(fontSize: 16.5, height: 1.5, color: c.text),
                  ),
                ),
              ),
            ],
          ),
        );
      case RoutedItem(:final uncertain, :final userSeq):
        final title = simple.titleOf(topicId) ?? '';
        final line = Wrap(
          alignment: WrapAlignment.end,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 4,
          children: [
            // Unsure: said short, the topic is the one on screen; sure: «in: Titolo».
            Text(
              uncertain ? l.smpRoutedUnsure : l.smpRoutedIn,
              style: TextStyle(fontSize: 13.5, color: uncertain ? c.text : c.dim),
            ),
            if (!uncertain)
              Text(
                title,
                style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: c.text),
              ),
            if (userSeq != null) ...[
              Text('·', style: TextStyle(color: c.dim)),
              InkWell(
                key: Key('routed-move-$userSeq'),
                onTap: () => onMove(userSeq),
                child: Text(l.smpMove, style: TextStyle(fontSize: 13.5, color: c.accent2)),
              ),
            ],
          ],
        );
        return Align(
          alignment: Alignment.centerRight,
          child: Container(
            key: uncertain ? const Key('routed-unsure') : null,
            margin: const EdgeInsets.only(bottom: 4),
            padding: uncertain
                ? const EdgeInsets.symmetric(horizontal: 12, vertical: 6)
                : EdgeInsets.zero,
            decoration: uncertain
                ? BoxDecoration(color: c.accentSoft, borderRadius: BorderRadius.circular(12))
                : null,
            child: line,
          ),
        );
      case MovedItem(:final toSessionId):
        final to = simple.titleOf(toSessionId);
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Center(
            child: TextButton(
              onPressed: () => unawaited(openTopic(context, toSessionId, to ?? '')),
              child: Text(
                to == null ? l.smpMovedElsewhere : l.smpMovedTo(to),
                style: TextStyle(color: c.dim, fontSize: 13.5),
              ),
            ),
          ),
        );
      case AssistantItem(:final text):
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: SafeMarkdown(text, reading: true),
        );
      case final QuestionItem q:
        final waiting = !q.answered && open.contains(q.requestId);
        if (waiting) {
          return SimpleQuestion(
            key: Key('ask-${q.requestId}'),
            requestId: q.requestId,
            questions: q.questions,
            plan: q.plan,
          );
        }
        return Padding(
          padding: const EdgeInsets.only(top: 8, bottom: 14),
          child: ChatQuestionCard.of(q, open: false),
        );
      case ProductsItem(:final products, :final title):
        return ProductCarousel(products: products, title: title);
      case FoundItem(:final widget):
        return FoundCard(widget: widget, onChoose: conversationSender(context, topicId));
      // An interactive widget and the «opened in the canvas» line, as the full interface shows
      // them (3.12.2: they vanished here); the Canvas opens on a screen of its own.
      case WidgetItem():
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: WidgetCard(
            key: Key('widget-${item.key}'),
            item: item as WidgetItem,
            openCanvas: (scope, path, title) =>
                openCanvas(context, scope: scope, path: path, title: title, sessionId: topicId),
          ),
        );
      case CanvasItem(:final title, :final scope, :final path, :final isFile):
        final open = (isFile && scope != null && path != null) || (item as CanvasItem).isPort;
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: ChatWidgetBox(
            child: CanvasLine(
              key: Key('canvas-${item.key}'),
              title: title.isEmpty ? (path ?? '') : title,
              icon: isFile ? RgIcons.file : RgIcons.canvas,
              onTap: open
                  ? () => unawaited(
                      showInCanvas(
                        context,
                        title: title,
                        target: (item as CanvasItem).target,
                        sessionId: topicId,
                      ),
                    )
                  : null,
            ),
          ),
        );
      // A file the agent sent (3.12.9, the user: «se l'agente mi manda un file lo devo poter vedere
      // nel canvas o scaricare»): the full interface's card, «Apri» and «Scarica».
      case FileItem(
        :final scope,
        :final path,
        :final name,
        :final caption,
        :final size,
        :final mime,
      ):
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: ChatFileCard(
            path: path,
            title: name,
            subtitle: [?caption, formatBytes(size)].join(' · '),
            preview: isChatPicture(mime, name)
                ? ChatImagePreview(
                    scope: scope,
                    path: path,
                    alt: caption ?? name,
                    onOpen: () => openCanvas(
                      context,
                      scope: scope,
                      path: path,
                      title: name,
                      sessionId: topicId,
                    ),
                  )
                : null,
            onOpen: () =>
                openCanvas(context, scope: scope, path: path, title: name, sessionId: topicId),
            onDownload: () =>
                unawaited(saveChatFile(context, scope: scope, path: path, name: name, size: size)),
          ),
        );
      // A board of variants (3.12.9): the full interface's card; the board opens on its screen.
      case final VariantsItem v:
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: VariantsCard(
            key: Key('variants-${v.proposalId}'),
            item: v,
            onOpen: () => openBoard(
              context,
              sessionId: v.sessionId,
              proposalId: v.proposalId,
              title: v.title,
            ),
          ),
        );
      default:
        return const SizedBox.shrink();
    }
  }
}

/// A request in plain words, in an evident box: what would happen, «Sì» or «No». A truly
/// dangerous one says it can't be undone, in red; its yes opens the full screen, as everywhere.
class Decision extends StatefulWidget {
  const Decision({super.key, required this.request});

  final PermissionRequest request;

  @override
  State<Decision> createState() => _DecisionState();
}

class _DecisionState extends State<Decision> {
  bool _armed = false;
  Timer? _arm;

  @override
  void initState() {
    super.initState();
    _arm = Timer(armDelay, () {
      if (mounted) setState(() => _armed = true);
    });
  }

  @override
  void dispose() {
    _arm?.cancel();
    super.dispose();
  }

  Future<void> _answer(bool allow) async {
    if (!_armed) return;
    final app = AppScope.read(context);
    final r = widget.request;
    if (allow && r.isCritical) {
      await Navigator.of(context)
          .push(MaterialPageRoute<void>(builder: (_) => CriticalRequestScreen(request: r)));
      return;
    }
    await app.resolvePermission(r, allow: allow);
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final r = widget.request;
    final words = r.wordsIn(Localizations.localeOf(context).languageCode);
    final critical = r.isCritical;
    return Container(
      margin: const EdgeInsets.only(top: 8, bottom: 14),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: critical ? c.criticalSoft : c.panel,
        border: Border.all(color: critical ? c.critical : c.accent, width: 2),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            critical ? l.smpAskCritical : l.smpAskAllow,
            style: TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 16.5,
              color: critical ? c.criticalText : c.text,
            ),
          ),
          const SizedBox(height: 6),
          Text(words?.what ?? '', style: TextStyle(fontSize: 16, height: 1.5, color: c.text)),
          if (critical)
            for (final x in words?.critical ?? const <String>[])
              Padding(
                padding: const EdgeInsets.only(top: 4, left: 6),
                child: Text('–  $x', style: TextStyle(fontSize: 15, color: c.text)),
              ),
          const SizedBox(height: 10),
          Opacity(
            opacity: _armed ? 1 : 0.6,
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                FilledButton(
                  key: Key('decide-yes-${r.requestId}'),
                  style: FilledButton.styleFrom(
                    backgroundColor: critical ? c.critical : c.accent,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: () => unawaited(_answer(true)),
                  child: Text(l.smpYes),
                ),
                FilledButton(
                  key: Key('decide-no-${r.requestId}'),
                  style: FilledButton.styleFrom(
                    backgroundColor: Color.lerp(c.panel2, c.accent, 0.09),
                    foregroundColor: c.text,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: () => unawaited(_answer(false)),
                  child: Text(l.smpNo),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _QuestionBox extends StatelessWidget {
  const _QuestionBox({required this.q});

  final QuestionRequest q;

  @override
  Widget build(BuildContext context) => SimpleQuestion(
    key: Key('ask-${q.requestId}'),
    requestId: q.requestId,
    questions: q.questions,
    plan: q.plan,
    topic: q.topic?.title,
  );
}

/// A question waiting for the person, in the evident box. One plain choice (the board's «Vuoi
/// che lo prenoti?») is its buttons, the first one filled, with «Altro…» for words of one's own;
/// anything else (several questions, several choices, a plan) is the usual card.
class SimpleQuestion extends StatefulWidget {
  const SimpleQuestion({
    super.key,
    required this.requestId,
    required this.questions,
    this.plan,
    this.topic,
  });

  final String requestId;
  final List<Question> questions;
  final String? plan;

  /// «per: Titolo», outside the topic.
  final String? topic;

  @override
  State<SimpleQuestion> createState() => _SimpleQuestionState();
}

class _SimpleQuestionState extends State<SimpleQuestion> {
  bool _armed = false;
  bool _sent = false;
  Timer? _arm;
  TextEditingController? _other;

  @override
  void initState() {
    super.initState();
    _arm = Timer(armDelay, () {
      if (mounted) setState(() => _armed = true);
    });
  }

  @override
  void dispose() {
    _arm?.cancel();
    _other?.dispose();
    super.dispose();
  }

  void _answer(String text) {
    if (!_armed || _sent || text.trim().isEmpty) return;
    final ok = AppScope.read(context).answerQuestionId(widget.requestId, [
      [text.trim()],
    ]);
    if (ok) setState(() => _sent = true);
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final one = widget.questions.length == 1 && widget.plan == null ? widget.questions.first : null;
    ButtonStyle style(bool main) => FilledButton.styleFrom(
      backgroundColor: main ? c.accent : Color.lerp(c.panel2, c.accent, 0.09),
      foregroundColor: main ? Colors.white : c.text,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    );
    return Container(
      margin: const EdgeInsets.only(top: 8, bottom: 14),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.panel,
        border: Border.all(color: c.accent, width: 2),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (widget.topic != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(l.smpFor(widget.topic!), style: TextStyle(fontSize: 13, color: c.dim)),
            ),
          if (one == null || one.multiSelect)
            ChatQuestionCard(
              requestId: widget.requestId,
              questions: widget.questions,
              plan: widget.plan,
              open: true,
            )
          else ...[
            Text(
              one.question,
              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16.5, color: c.text),
            ),
            const SizedBox(height: 10),
            Opacity(
              opacity: _armed && !_sent ? 1 : 0.6,
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (var i = 0; i < one.options.length; i++)
                    FilledButton(
                      key: Key('ask-${widget.requestId}-$i'),
                      style: style(i == 0),
                      onPressed: () => _answer(one.options[i].label),
                      child: Text(one.options[i].label),
                    ),
                  if (_other == null)
                    FilledButton(
                      key: Key('ask-${widget.requestId}-other'),
                      style: style(false),
                      onPressed: () => setState(() => _other = TextEditingController()),
                      child: Text(l.smpOther),
                    ),
                ],
              ),
            ),
            if (_other != null)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _other,
                        decoration: InputDecoration(hintText: l.smpOtherHint, isDense: true),
                        onSubmitted: _answer,
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      style: style(true),
                      onPressed: () => _answer(_other!.text),
                      child: Text(l.smpSend),
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }
}

/// «Sposta»: the exchange goes to another topic, an archived one (found with its search) or a new
/// one. Where it went, or null.
Future<TopicSent?> showMoveSheet(BuildContext context, {required String from, required int seq}) =>
    showModalBottomSheet<TopicSent>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _MoveSheet(from: from, seq: seq),
    );

class _MoveSheet extends StatefulWidget {
  const _MoveSheet({required this.from, required this.seq});

  final String from;
  final int seq;

  @override
  State<_MoveSheet> createState() => _MoveSheetState();
}

class _MoveSheetState extends State<_MoveSheet> {
  late final SimpleModel _s = AppScope.read(context).simple;
  String _q = '';
  Timer? _search;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    unawaited(_s.searchArchive(''));
  }

  @override
  void dispose() {
    _search?.cancel();
    super.dispose();
  }

  Future<void> _go(String to, {String? title}) async {
    if (_busy) return;
    setState(() => _busy = true);
    final r = await _s.move(widget.from, widget.seq, to, title: title);
    if (!mounted) return;
    setState(() => _busy = false);
    if (r != null) Navigator.of(context).pop(r);
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: _s,
      builder: (context, _) {
        final words = _q.trim().toLowerCase();
        bool match(TopicView t) =>
            words.isEmpty || '${t.title} ${t.summary ?? ''}'.toLowerCase().contains(words);
        final active = [
          for (final t in _s.topics)
            if (t.id != widget.from && match(t)) t,
        ];
        final archived = [
          for (final t in _s.archived)
            if (t.id != widget.from) t,
        ];
        Widget row(TopicView t) => ListTile(
          key: Key('move-to-${t.id}'),
          title: Text(
            t.title,
            style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
          ),
          subtitle: t.summary == null ? null : Text(t.summary!, style: TextStyle(color: c.dim)),
          onTap: _busy ? null : () => unawaited(_go(t.id)),
        );
        return SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.8),
            child: ListView(
              key: const Key('move-sheet'),
              shrinkWrap: true,
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 0, 4, 4),
                  child: Text(
                    l.smpMoveTitle,
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: c.text),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 0, 4, 10),
                  child: Text(l.smpMoveLead, style: TextStyle(color: c.dim, fontSize: 14.5)),
                ),
                ListTile(
                  key: const Key('move-new'),
                  leading: RgIcon(RgIcons.plus, size: 18, color: c.accent2),
                  title: Text(
                    l.smpNewTopic,
                    style: TextStyle(color: c.accent2, fontWeight: FontWeight.w600),
                  ),
                  onTap: _busy
                      ? null
                      : () async {
                          final title = await askText(
                            context,
                            title: l.smpNewTopic,
                            hint: l.smpNewTopicName,
                            yes: l.smpMove,
                          );
                          if (title != null) await _go('new', title: title);
                        },
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
                  child: TextField(
                    key: const Key('move-search'),
                    decoration: InputDecoration(
                      hintText: l.smpSearchHint,
                      prefixIcon: Padding(
                        padding: const EdgeInsets.all(12),
                        child: RgIcon(RgIcons.search, size: 16, color: c.dim),
                      ),
                    ),
                    onChanged: (v) {
                      setState(() => _q = v);
                      _search?.cancel();
                      _search = Timer(
                        const Duration(milliseconds: 250),
                        () => unawaited(_s.searchArchive(v)),
                      );
                    },
                  ),
                ),
                for (final t in active) row(t),
                if (archived.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                    child: Text(
                      l.smpInArchive,
                      style: TextStyle(fontSize: 13, color: c.dim, fontWeight: FontWeight.w600),
                    ),
                  ),
                for (final t in archived) row(t),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// A group of rows (the board's `.grp`).
class _Group extends StatelessWidget {
  const _Group({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    return Container(
      margin: const EdgeInsets.only(top: 8, bottom: 12),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      decoration: BoxDecoration(
        color: c.panel,
        borderRadius: BorderRadius.circular(16),
        boxShadow: _shadow(context),
        border: _ring(context),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) Divider(height: 1, color: c.line.withValues(alpha: 0.7)),
            children[i],
          ],
        ],
      ),
    );
  }
}

/// A row: its words on the left, its control or value on the right; the whole row is the tap.
class _Row extends StatelessWidget {
  const _Row({
    super.key,
    required this.title,
    this.help,
    this.trailing,
    this.onTap,
    this.wide = false,
  });

  final String title;
  final String? help;
  final Widget? trailing;
  final VoidCallback? onTap;

  /// The control goes under the words (a row of choices on a phone).
  final bool wide;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final words = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: TextStyle(fontSize: 15.5, color: c.text)),
        if (help != null)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(help!, style: TextStyle(fontSize: 13, color: c.dim, height: 1.35)),
          ),
      ],
    );
    final body = wide
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [words, const SizedBox(height: 8), ?trailing],
          )
        : Row(
            children: [
              Expanded(child: words),
              const SizedBox(width: 14),
              ?trailing,
            ],
          );
    final row = Padding(padding: const EdgeInsets.symmetric(vertical: 13), child: body);
    return onTap == null
        ? row
        : MergeSemantics(
            child: InkWell(onTap: onTap, child: row),
          );
  }
}

/// Few settings, in groups; «Vista completa» at the bottom.
class SimpleSettingsScreen extends StatefulWidget {
  const SimpleSettingsScreen({super.key});

  @override
  State<SimpleSettingsScreen> createState() => _SimpleSettingsScreenState();
}

class _SimpleSettingsScreenState extends State<SimpleSettingsScreen> {
  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final narrow = MediaQuery.sizeOf(context).width < 600;
    return Scaffold(
      key: const Key('simple-settings-screen'),
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: Column(
              children: [
                _Top(title: l.smpSettings),
                Expanded(
                  child: ListenableBuilder(
                    listenable: app.handsFree,
                    builder: (context, _) => ListView(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                      children: [
                        _Group(
                          children: [
                            if (app.desktop)
                              _Row(
                                key: const Key('simple-notify'),
                                title: l.smpNotify,
                                trailing: RgSwitch(on: app.desktopNotify),
                                onTap: () => app.setDesktopNotify(!app.desktopNotify),
                              )
                            else
                              _Row(
                                key: const Key('simple-notify'),
                                title: l.smpNotify,
                                trailing: RgIcon(RgIcons.chevronRight, size: 18, color: c.dim),
                                onTap: () => Navigator.of(context).push(
                                  MaterialPageRoute<void>(
                                    builder: (_) => const NotificationsScreen(),
                                  ),
                                ),
                              ),
                            _Row(
                              key: const Key('simple-voice'),
                              title: l.smpVoice,
                              help: l.smpVoiceHelp,
                              trailing: RgSwitch(on: app.handsFree.settings.enabled),
                              onTap: () => unawaited(
                                app.handsFree.update(
                                  app.handsFree.settings.copyWith(
                                    enabled: !app.handsFree.settings.enabled,
                                  ),
                                ),
                              ),
                            ),
                            // God's friendly nudges (3.12.1): on or off, and how often.
                            _Row(
                              key: const Key('simple-nudges'),
                              title: l.nudgeTitle,
                              help: l.nudgeHelp,
                              wide: true,
                              trailing: const NudgeControls(),
                            ),
                            // God who follows the day (p3.16.0): what to follow, how often, the counter.
                            _Row(
                              key: const Key('simple-god'),
                              title: l.godSection,
                              help: l.godLead,
                              wide: true,
                              trailing: const GodControls(),
                            ),
                            _Row(
                              title: l.smpSpend,
                              help: l.smpSpendHelp,
                              trailing: Text(l.smpAlways, style: TextStyle(color: c.dim)),
                            ),
                          ],
                        ),
                        _Group(
                          children: [
                            _Row(
                              key: const Key('simple-name'),
                              title: l.smpYourName,
                              trailing: Text(
                                app.personName.isEmpty ? l.smpNoName : app.personName,
                                style: TextStyle(color: c.dim),
                              ),
                              onTap: () async {
                                final v = await askText(
                                  context,
                                  title: l.smpYourName,
                                  initial: app.personName,
                                  hint: l.smpYourNameLabel,
                                  yes: l.smpYourName,
                                  fieldKey: const Key('simple-name-field'),
                                );
                                if (v != null) await app.setPersonName(v);
                              },
                            ),
                            _Row(
                              key: const Key('simple-telegram'),
                              title: 'Telegram',
                              trailing: Text(
                                l.smpLink,
                                style: TextStyle(color: c.accent2, fontWeight: FontWeight.w600),
                              ),
                              onTap: () => unawaited(openTelegramSettings(context)),
                            ),
                          ],
                        ),
                        _Group(
                          children: [
                            _Row(
                              title: l.smpTheme,
                              wide: narrow,
                              trailing: ChoiceRow(
                                keyPrefix: 'simple-theme',
                                values: const ['system', 'light', 'dark'],
                                selected: app.themeMode.name,
                                label: (v) => switch (v) {
                                  'light' => l.themeLight,
                                  'dark' => l.themeDark,
                                  _ => l.themeSystem,
                                },
                                onChanged: (v) => app.setThemeMode(ThemeMode.values.byName(v)),
                              ),
                            ),
                            _Row(
                              title: l.smpColour,
                              wide: narrow,
                              trailing: AccentPicker(key: const Key('simple-accent'), app: app),
                            ),
                            _Row(
                              title: l.textSizeTitle,
                              wide: narrow,
                              trailing: TextSizePicker(
                                key: const Key('simple-text-size'),
                                app: app,
                              ),
                            ),
                            _Row(
                              title: l.smpLanguage,
                              trailing: ChoiceRow(
                                keyPrefix: 'simple-lang',
                                values: const ['it', 'en'],
                                selected: Localizations.localeOf(context).languageCode,
                                label: (v) => v == 'it' ? 'Italiano' : 'English',
                                onChanged: (v) => app.setLocale(Locale(v)),
                              ),
                            ),
                          ],
                        ),
                        _Group(
                          children: [
                            _Row(
                              key: const Key('simple-full-view'),
                              title: l.smpFullView,
                              help: l.smpFullViewHelp,
                              trailing: const RgSwitch(on: false),
                              onTap: () {
                                Navigator.of(context).popUntil((r) => r.isFirst);
                                app.setUi('full');
                              },
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The archive: topics that rested, found with words; one tap takes one back.
/// The small apps agents made (3.12.9, the page's `ArtifactsScreen`): their names and when they
/// changed; each opens in the Canvas. Settings › Artifacts of the full interface keeps the rest.
class SimpleArtifactsScreen extends StatefulWidget {
  const SimpleArtifactsScreen({super.key});

  @override
  State<SimpleArtifactsScreen> createState() => _SimpleArtifactsScreenState();
}

class _SimpleArtifactsScreenState extends State<SimpleArtifactsScreen> {
  List<ArtifactInfo>? _list;

  @override
  void initState() {
    super.initState();
    final c = AppScope.read(context).client;
    if (c == null) {
      _list = const [];
      return;
    }
    unawaited(
      c.artifacts().then(
        (list) => mounted ? setState(() => _list = list) : null,
        onError: (Object _) => mounted ? setState(() => _list = const []) : null,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final lang = Localizations.localeOf(context).languageCode;
    final list = _list;
    return Scaffold(
      key: const Key('simple-artifacts-screen'),
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: Column(
              children: [
                _Top(title: l.smpArtifactsTitle),
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(4, 4, 4, 12),
                        child: Text(
                          l.smpArtifactsLead,
                          style: TextStyle(color: c.dim, fontSize: 15, height: 1.45),
                        ),
                      ),
                      if (list == null || list.isEmpty)
                        Padding(
                          padding: const EdgeInsets.all(8),
                          child: Text(
                            list == null ? l.smpLoading : l.smpArtifactsEmpty,
                            style: TextStyle(color: c.dim, fontSize: 15),
                          ),
                        )
                      else
                        _Group(
                          children: [
                            for (final a in list)
                              _Row(
                                key: Key('artifact-${a.scope}-${a.path}'),
                                title: a.name,
                                trailing: Text(
                                  _day(a.modifiedAt, lang),
                                  style: TextStyle(color: c.dim, fontSize: 13.5),
                                ),
                                onTap: () => openCanvas(
                                  context,
                                  scope: a.scope,
                                  path: a.path,
                                  title: a.name,
                                ),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class SimpleArchiveScreen extends StatefulWidget {
  const SimpleArchiveScreen({super.key});

  @override
  State<SimpleArchiveScreen> createState() => _SimpleArchiveScreenState();
}

class _SimpleArchiveScreenState extends State<SimpleArchiveScreen> {
  late final SimpleModel _s = AppScope.read(context).simple;
  String _q = '';
  Timer? _search;

  @override
  void initState() {
    super.initState();
    unawaited(_s.searchArchive(''));
  }

  @override
  void dispose() {
    _search?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    final lang = Localizations.localeOf(context).languageCode;
    return Scaffold(
      key: const Key('simple-archive-screen'),
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: Column(
              children: [
                _Top(title: l.smpArchiveTitle),
                Expanded(
                  child: ListenableBuilder(
                    listenable: _s,
                    builder: (context, _) => ListView(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(4, 4, 4, 12),
                          child: Text(
                            l.smpArchiveLead,
                            style: TextStyle(color: c.dim, fontSize: 15, height: 1.45),
                          ),
                        ),
                        TextField(
                          key: const Key('archive-search'),
                          decoration: InputDecoration(
                            hintText: l.smpSearchHint,
                            prefixIcon: Padding(
                              padding: const EdgeInsets.all(12),
                              child: RgIcon(RgIcons.search, size: 16, color: c.dim),
                            ),
                          ),
                          onChanged: (v) {
                            setState(() => _q = v);
                            _search?.cancel();
                            _search = Timer(
                              const Duration(milliseconds: 250),
                              () => unawaited(_s.searchArchive(v)),
                            );
                          },
                        ),
                        const SizedBox(height: 6),
                        if (_s.archived.isEmpty)
                          Padding(
                            padding: const EdgeInsets.all(8),
                            child: Text(
                              _q.trim().isEmpty ? l.smpArchiveEmpty : l.smpNothingFound,
                              style: TextStyle(color: c.dim, fontSize: 15),
                            ),
                          )
                        else
                          _Group(
                            children: [
                              for (final t in _s.archived)
                                _Row(
                                  key: Key('archived-${t.id}'),
                                  title: t.title,
                                  help: t.summary,
                                  trailing: Text(
                                    _day(t.lastAt, lang),
                                    style: TextStyle(color: c.dim, fontSize: 13.5),
                                  ),
                                  onTap: () async {
                                    if (await _s.restore(t.id) && context.mounted) {
                                      unawaited(
                                        Navigator.of(context).pushReplacement(
                                          MaterialPageRoute<void>(
                                            builder: (_) => TopicScreen(id: t.id, title: t.title),
                                          ),
                                        ),
                                      );
                                    }
                                  },
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

String _day(String? iso, String lang) {
  final d = iso == null ? null : DateTime.tryParse(iso)?.toLocal();
  if (d == null) return '';
  const it = [
    'gennaio',
    'febbraio',
    'marzo',
    'aprile',
    'maggio',
    'giugno',
    'luglio',
    'agosto',
    'settembre',
    'ottobre',
    'novembre',
    'dicembre',
  ];
  const en = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return lang == 'it' ? '${d.day} ${it[d.month - 1]}' : '${en[d.month - 1]} ${d.day}';
}

/// What waits for the person outside the topics (an automation's request).
class SimpleRequestsScreen extends StatelessWidget {
  const SimpleRequestsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final c = RgColors.of(context);
    return Scaffold(
      body: DecoratedBox(
        decoration: _wash(context),
        child: SafeArea(
          child: _Column(
            child: Column(
              children: [
                _Top(title: l.smpRequestsTitle),
                Expanded(
                  child: ListenableBuilder(
                    listenable: Listenable.merge([app.live, app.simple]),
                    builder: (context, _) {
                      final w = waitingElsewhere(app.live, app.simple.topics);
                      return ListView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
                        children: [
                          if (w.approvals.isEmpty && w.questions.isEmpty)
                            Text(l.smpNothingWaits, style: TextStyle(color: c.dim, fontSize: 15)),
                          for (final r in w.approvals)
                            Decision(key: Key('decide-${r.requestId}'), request: r),
                          for (final q in w.questions) _QuestionBox(q: q),
                        ],
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
