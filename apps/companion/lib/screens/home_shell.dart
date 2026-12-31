// Proposal A «La squadra» (study G40 section 4.1, decision D9): the bar at the bottom
// (Team | Chat | For you | Activity | Projects | You; G42.5: Projects always, as the page's bar,
// no longer only with the advanced interface) and, right over it, the Chat's field, always there: it
// starts a new conversation with Chat at once.
import 'dart:async';

import 'package:flutter/material.dart';

import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../settings/system/update_gate.dart';
import '../theme/colors.dart';
import '../ui/dialogs.dart';
import '../ui/icons.dart';
import '../ui/no_internet_notice.dart';
import '../ui/rename_notice.dart';
import '../api/attachments.dart';
import '../api/image_shrink.dart' show prepareFile;
import '../api/live_model.dart' show SessionView;
import '../ui/attach_sheet.dart';
import '../ui/chat/composer.dart';
import '../voice/hands_free/indicator.dart';
import 'activity_screen.dart';
import 'chat_screen.dart';
import 'conversation_more.dart';
import 'conversation_screen.dart';
import 'inbox_screen.dart';
import 'projects_screen.dart';
import 'share_screen.dart';
import 'team_screen.dart';
import 'update_screen.dart';
import 'voice_screen.dart' show openVoiceSettings;
import '../settings/general_screen.dart' show openNews;
import '../settings/god_screen.dart' show openGodSettings;
import 'you_screen.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  late final AppController _app;
  bool _sharing = false;
  bool _askingBattery = false;
  bool _askingPermission = false;

  @override
  void initState() {
    super.initState();
    _app = AppScope.read(context);
    _app.addListener(_opens);
    WidgetsBinding.instance.addPostFrameCallback((_) => _opens());
  }

  @override
  void dispose() {
    _app.removeListener(_opens);
    super.dispose();
  }

  /// What came from outside: something shared from another app (G40.10), or a notification's
  /// conversation.
  void _opens() {
    if (!mounted || !_app.connected) return;
    final items = _app.pendingShare;
    if (items != null && !_sharing) {
      _sharing = true;
      unawaited(
        Navigator.of(context)
            .push(MaterialPageRoute<void>(builder: (_) => ShareScreen(items: items)))
            .whenComplete(() {
              _sharing = false;
              // Gone back without sending: put aside.
              if (identical(_app.pendingShare, items)) _app.shareHandled();
            }),
      );
    }
    // An update found running when the app connected: its screen, by itself.
    if (_app.takeUpdateToOpen() && !updateScreenOpen) unawaited(openUpdateScreen(context));
    // G42.14: a mandatory or breaking update, as the page's UpdateGate.
    final gate = _app.takeUpdateGate();
    if (gate != null && !updateScreenOpen) unawaited(openUpdateGate(context, gate));
    if (!_askingBattery && _app.takeBatteryAsk()) unawaited(_askBattery());
    if (!_askingPermission && _app.takePermissionAsk()) unawaited(_askPermission());
    if (_app.takePendingGodToday()) unawaited(openGodSettings(context));
    final sid = _app.takePendingSession();
    if (sid != null) {
      unawaited(
        Navigator.of(context)
            .push(MaterialPageRoute<void>(builder: (_) => ConversationScreen(sessionId: sid))),
      );
    }
  }

  /// 3.17.7: notifications off while the link is wanted: our window first, with «Non chiedere più».
  Future<void> _askPermission() async {
    _askingPermission = true;
    final l = AppLocalizations.of(context);
    final pick = await askChoice<String>(
      context,
      title: l.instantPermTitle,
      body: l.instantPermBody,
      choices: [
        RgWindowChoice('yes', l.instantPermYes, key: const Key('perm-yes'), main: true),
        RgWindowChoice('later', l.instantPermLater, key: const Key('perm-later')),
        RgWindowChoice('never', l.instantPermNever, key: const Key('perm-never')),
      ],
    );
    _askingPermission = false;
    if (pick == 'yes') await _app.fixInstantPermission();
    if (pick == 'never') await _app.neverAskPermission();
  }

  /// 3.17.6: asked once, in our own window, before the system's one (never nagging).
  Future<void> _askBattery() async {
    _askingBattery = true;
    final l = AppLocalizations.of(context);
    final yes = await askConfirm(
      context,
      title: l.instantBatteryTitle,
      body: l.instantBatteryBody,
      yes: l.instantBatteryYes,
    );
    _askingBattery = false;
    if (yes) await _app.askBatteryExemption();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            const RenameNotice(),
            const NoInternetNotice(),
            // G42.16: hands-free voice's indicator, always there while it is on.
            const _HandsFreeBand(),
            // G42.17: what's new after an update, once.
            if (app.newsPending) const _NewsBand(),
            Expanded(
              child: IndexedStack(
                index: app.tab.index,
                children: [
                  const TeamScreen(),
                  const ChatScreen(),
                  const InboxScreen(),
                  const ActivityScreen(),
                  // G42.5: always, as the page's projects in its bar (git with the advanced one).
                  // Its spinner never ticks out of sight.
                  TickerMode(enabled: app.tab == AppTab.projects, child: const ProjectsScreen()),
                  const YouScreen(),
                ],
              ),
            ),
            const ChatField(),
          ],
        ),
      ),
      bottomNavigationBar: const TabBarA(),
    );
  }
}

/// The Chat's field over the bar: the same composer as a conversation's (attach, «…», the
/// microphone, send), starting a new conversation with Chat that carries its attachments.
class ChatField extends StatefulWidget {
  const ChatField({super.key});

  @override
  State<ChatField> createState() => _ChatFieldState();
}

class _ChatFieldState extends State<ChatField> {
  final _text = TextEditingController();
  final _attached = <Attached>[];
  String _before = '';

  @override
  void initState() {
    super.initState();
    _text.addListener(_pasted);
  }

  @override
  void dispose() {
    _text.removeListener(_pasted);
    _text.dispose();
    super.dispose();
  }

  /// A long paste becomes a card beside the message, as in a conversation.
  void _pasted() {
    final before = _before;
    _before = _text.text;
    final card = takeLongPaste(_text, before);
    if (card == null) return;
    _before = before;
    setState(() => _attached.add(card));
  }

  void _send() {
    final t = _text.text;
    if (t.trim().isEmpty && _attached.isEmpty) return;
    AppScope.of(context).startChat(t, attached: _attached);
    _text.clear();
    setState(_attached.clear);
  }

  Future<void> _attach() async {
    final files = await chooseAttachments(context, pickFilesForAttach);
    for (final f in files) {
      if (!mounted) return;
      await _add(f);
    }
  }

  Future<void> _add(PickedFile f) async {
    final a = await prepareFile(f);
    if (!mounted) return;
    setState(() => _attached.add(a));
  }

  void _take(List<PickedFile> files) {
    for (final f in files) {
      unawaited(_add(f));
    }
  }

  Future<void> _talkEnd() async {
    final app = AppScope.read(context);
    final l = AppLocalizations.of(context);
    final lang = app.locale?.languageCode ?? Localizations.localeOf(context).languageCode;
    final text = await app.voice.stopAndTranscribe(l, lang);
    if (!mounted || text == null) return;
    final now = _text.text.trimRight();
    _text.text = now.isEmpty ? text : '$now $text';
    _text.selection = TextSelection.collapsed(offset: _text.text.length);
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    final agent = app.chatAgent;
    return MaxWidthCenter(
      child: Composer(
        keyPrefix: 'quick',
        controller: _text,
        sending: false,
        hint: l.composerHint,
        attachments: _attached.isEmpty
            ? null
            : AttachmentStrip(
                keyPrefix: 'quick',
                attached: _attached,
                controller: _text,
                onChanged: () => setState(() {}),
                onTextBack: (text) => _before = text,
              ),
        onAttach: _attach,
        onFiles: _take,
        onSend: _send,
        onTalkStart: () => app.voice.startRecording(l),
        onTalkEnd: _talkEnd,
        onTalkCancel: () => unawaited(app.voice.cancelRecording()),
        onTalkTap: () =>
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.voiceHoldToTalk))),
        changed: moreChanged(app, '', agent),
        // No conversation yet: «…» keeps the Chat's mode and model, without the entries that
        // need an open one (meanwhile, summarise, add an agent).
        onMore: () =>
            showMoreSheet(context, sessionId: '', agent: agent, view: SessionView(''), quick: true),
      ),
    );
  }
}

class TabBarA extends StatelessWidget {
  const TabBarA({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    final items = [
      (AppTab.team, RgIcons.users, l.tabTeam),
      (AppTab.chat, RgIcons.chat, l.tabChat),
      (AppTab.inbox, RgIcons.bell, l.tabInbox),
      (AppTab.activity, RgIcons.list, l.tabActivity),
      (AppTab.projects, RgIcons.box, l.tabProjects),
      (AppTab.you, RgIcons.user, l.tabYou),
    ];
    return DecoratedBox(
      decoration: BoxDecoration(
        color: c.panel,
        border: Border(top: BorderSide(color: c.line)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(6, 7, 6, 6),
          child: Row(
            children: [
              for (final (tab, icon, label) in items)
                Expanded(
                  child: _TabButton(
                    key: Key('tab-${tab.name}'),
                    icon: icon,
                    label: label,
                    selected: app.tab == tab,
                    onTap: () => app.setTab(tab),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TabButton extends StatelessWidget {
  const _TabButton({
    super.key,
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final RgIcons icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final color = selected ? c.accent : c.dim;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              RgIcon(icon, size: 22, color: color),
              const SizedBox(height: 2),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: color),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// G42.16: the phone's band at the top with hands-free voice's indicator (nothing when off).
class _HandsFreeBand extends StatelessWidget {
  const _HandsFreeBand();

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return ListenableBuilder(
      listenable: app.handsFree,
      builder: (context, _) => !app.handsFree.settings.enabled
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
              child: Align(
                alignment: Alignment.centerRight,
                child: HandsFreeIndicator(onSettings: () => openVoiceSettings(context)),
              ),
            ),
    );
  }
}

/// G42.17: «What's new in this version», once after an update.
class _NewsBand extends StatelessWidget {
  const _NewsBand();

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Container(
      key: const Key('news-band'),
      margin: const EdgeInsets.fromLTRB(12, 6, 12, 0),
      padding: const EdgeInsets.only(left: 12),
      decoration: BoxDecoration(
        color: c.accentSoft,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: c.accent.withValues(alpha: .4)),
      ),
      child: Row(
        children: [
          RgIcon(RgIcons.spark, size: 16, color: c.accent),
          const SizedBox(width: 8),
          Expanded(
            child: TextButton(
              key: const Key('news-open'),
              style: TextButton.styleFrom(alignment: Alignment.centerLeft),
              onPressed: () {
                app.newsSeen();
                unawaited(openNews(context));
              },
              child: Text(
                l.g7NewsRow,
                style: TextStyle(color: c.text, fontWeight: FontWeight.w600),
              ),
            ),
          ),
          IconButton(
            key: const Key('news-dismiss'),
            tooltip: l.close,
            onPressed: app.newsSeen,
            icon: RgIcon(RgIcons.x, size: 16, color: c.dim),
          ),
        ],
      ),
    );
  }
}
