// The computers' notifications (G40.10): while the app is open behind other windows, what reaches
// it over the live connection becomes a system notification, with the same rules as the
// server's (`pushFor`, `quickActions`): the same id as a push for the same request, Yes and No
// only for an ordinary request, never for a truly dangerous one nor for a canvas capability
// (its limit is chosen on its own screen).
import '../api/conversation.dart';
import '../api/topics.dart' show GodNudge;
import '../god/god_models.dart' show satelliteName;
import '../l10n/app_localizations.dart';
import '../screens/inbox_screen.dart' show requestSummary;
import '../settings/automations/automation_types.dart';
import 'notice.dart';

/// `ARTIFACT_GRANT_TOOL` (packages/protocol/src/artifact-bridge.ts).
const kArtifactGrantTool = 'artifact_capability';

String _clip(String s, int n) {
  final one = s.replaceAll(RegExp(r'\s+'), ' ').trim();
  return one.length > n ? '${one.substring(0, n - 1).trimRight()}…' : one;
}

/// The notice for a request waiting on the live connection.
PushNotice liveNoticeFor(PersonRequest r, String server, AppLocalizations l) => switch (r) {
  PermissionRequest() => PushNotice(
    id: 'req:${r.requestId}',
    kind: NoticeKind.request,
    server: server,
    title: _clip(r.isCritical ? l.notifyCriticalTitle : l.notifyAsksPermission(r.agentName), 80),
    // In words when the server says them (G42.1, `withRequestWords`), as the push does.
    body: _clip(r.wordsIn(l.localeName)?.what ?? '${r.tool}: ${requestSummary(r)}', 180),
    requestId: r.requestId,
    sessionId: r.sessionId,
    actions: r.isCritical || r.tool == kArtifactGrantTool ? const [] : const ['allow', 'deny'],
    critical: r.isCritical,
  ),
  QuestionRequest() => PushNotice(
    id: 'req:${r.requestId}',
    kind: NoticeKind.question,
    server: server,
    title: _clip(l.notifyAsksYou(r.agentName), 80),
    body: _clip(r.questions.firstOrNull?.question ?? '', 180),
    requestId: r.requestId,
    sessionId: r.sessionId,
  ),
};

/// The notice for an automation's message (G42.9), with the server's words (`pushFor`'s
/// `automation`): its name, «not done» when it failed, the message.
PushNotice automationNoticeFor(AutomationNotice n, String server, AppLocalizations l) => PushNotice(
  id: 'auto:${n.runId}',
  kind: NoticeKind.automation,
  server: server,
  title: _clip(n.status == 'ok' ? n.name : l.auOwnNoticeFailed(n.name), 80),
  body: _clip(n.text, 180),
  sessionId: n.sessionId,
);

/// The notice for God's friendly nudge (3.12.1) as the server's `pushFor` words it: God's name,
/// the sentence, the topic it is about (none for a greeting).
PushNotice nudgeNoticeFor(GodNudge n, String godName, String server) => PushNotice(
  id: 'nudge:${n.id}',
  kind: NoticeKind.nudge,
  server: server,
  // A personal word is Satellite's (13 December): its name is the title.
  title: _clip(n.fromSatellite ? satelliteName : godName, 80),
  body: _clip(n.text, 180),
  sessionId: n.topicId,
  contact: n.contact,
  from: n.from,
);
