// The reasoning of a conversation in a window of its own (p3.20.6, computers only): a second
// process started with `--reasoning <serverId>:<sessionId>[:<seq>]` (see solo_window.dart for the
// rules it shares with the conversation's window: no tray, no notifications, nothing written).
// It shows the whole reasoning, never cut, and follows it live: the newest answer's as it streams,
// the next turn's when one starts; opened from a past answer it shows that one until «Segui in
// diretta».
import 'package:flutter/material.dart';

import '../api/conversation.dart';
import '../api/live_model.dart';
import '../app_state.dart';
import '../l10n/app_localizations.dart';
import '../theme/colors.dart';
import 'solo_window.dart';

/// The reasoning to show: that of the stored answer [seq] when given, else the one streaming now,
/// else the newest stored answer's that has any (until the next turn starts reasoning). Pure.
String reasoningOf(SessionView v, {int? seq}) {
  final stored = v.storedItems.whereType<AssistantItem>();
  if (seq != null) {
    return stored.where((a) => a.seq == seq).map((a) => a.thinking).firstOrNull ?? '';
  }
  if (v.liveThinking.isNotEmpty) return v.liveThinking;
  return stored.where((a) => a.thinking.isNotEmpty).map((a) => a.thinking).lastOrNull ?? '';
}

/// The window's content once the server answers; a line saying why when it does not.
class ReasoningHome extends StatelessWidget {
  const ReasoningHome({super.key, required this.target});

  final ReasoningTarget target;

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final l = AppLocalizations.of(context);
    // The window is named even before the link is up (the app's name), then by its conversation.
    if (!app.connected) {
      return Scaffold(
        key: const Key('solo-waiting'),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: app.connecting || app.server == null && app.error == null
                ? const CircularProgressIndicator()
                : Text(l.soloWindowNoServer, textAlign: TextAlign.center),
          ),
        ),
      );
    }
    return ListenableBuilder(
      listenable: app.live,
      builder: (context, _) {
        final row = app.live.sessions.where((r) => r.id == target.sessionId).firstOrNull;
        final agent = row == null ? null : app.agentWithId(row.agentId);
        return WindowTitle(
          title: l.reasoningWindowTitle(soloWindowTitle(l, row, agent)),
          child: ReasoningView(
            key: ValueKey('reasoning-${target.sessionId}'),
            sessionId: target.sessionId,
            seq: target.seq,
          ),
        );
      },
    );
  }
}

/// The reasoning text of one conversation, following it live.
class ReasoningView extends StatefulWidget {
  const ReasoningView({super.key, required this.sessionId, this.seq});

  final String sessionId;
  final int? seq;

  @override
  State<ReasoningView> createState() => _ReasoningViewState();
}

class _ReasoningViewState extends State<ReasoningView> {
  late final AppController _app;
  late final SessionView _view;
  final _scroll = ScrollController();
  int? _seq;

  /// At the bottom (or never scrolled): new text keeps the end in sight.
  bool _stick = true;

  @override
  void initState() {
    super.initState();
    _seq = widget.seq;
    _app = AppScope.read(context);
    _view = _app.follow(widget.sessionId);
    _scroll.addListener(() {
      if (!_scroll.hasClients) return;
      final p = _scroll.position;
      _stick = p.maxScrollExtent - p.pixels < 40;
    });
  }

  @override
  void dispose() {
    _app.unfollow(widget.sessionId);
    _scroll.dispose();
    super.dispose();
  }

  void _toEnd() {
    if (!_stick || !_scroll.hasClients) return;
    final end = _scroll.position.maxScrollExtent;
    if (_scroll.position.pixels != end) _scroll.jumpTo(end);
  }

  @override
  Widget build(BuildContext context) {
    final c = RgColors.of(context);
    final l = AppLocalizations.of(context);
    return Scaffold(
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _view,
          builder: (context, _) {
            final text = reasoningOf(_view, seq: _seq);
            WidgetsBinding.instance.addPostFrameCallback((_) => _toEnd());
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_seq != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton(
                        key: const Key('reasoning-follow-live'),
                        onPressed: () => setState(() {
                          _seq = null;
                          _stick = true;
                        }),
                        child: Text(l.reasoningFollowLive),
                      ),
                    ),
                  ),
                Expanded(
                  child: text.isEmpty
                      ? Center(
                          child: Text(
                            _view.thinking ? l.reasoningNow : l.reasoningWindowEmpty,
                            key: const Key('reasoning-empty'),
                            style: TextStyle(color: c.dim),
                          ),
                        )
                      : SingleChildScrollView(
                          key: const Key('reasoning-scroll'),
                          controller: _scroll,
                          padding: const EdgeInsets.all(16),
                          child: SelectableText(
                            text,
                            key: const Key('reasoning-text'),
                            style: TextStyle(color: c.dim, fontSize: 14.5, height: 1.45),
                          ),
                        ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
