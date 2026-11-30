// 3.14.3, the bar's tree: an archived project's agents go with it. On Coder (2026-11-30) an import undone archived
// its project (nothing is deleted) and its orchestrator showed up under «Senza progetto».
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/desktop/mascot_rail.dart';

void main() {
  test('an archived project\'s orchestrator is not «without a project»', () {
    final app =
        AppController(
            tokens: MemoryTokenStore(),
            prefs: MemoryAppPrefs(),
            platform: DevicePlatform.android,
            liveEnabled: false,
          )
          ..locale = const Locale('it')
          ..agents = const [
            Agent(id: 'god', kind: AgentKind.god, name: 'God', active: true),
            Agent(
              id: 'gc',
              kind: AgentKind.orchestrator,
              name: 'generic_conversation orchestrator',
              active: true,
              projectId: 'generic-conversation',
            ),
            Agent(
              id: 'old',
              kind: AgentKind.orchestrator,
              name: 'generic orchestrator',
              active: true,
              projectId: 'generic',
              status: 'archived',
            ),
            Agent(id: 'free', kind: AgentKind.agent, name: 'Libero', active: true),
          ]
          // The archived project is not among the bar's projects.
          ..projects = const [Project(id: 'generic-conversation', name: 'generic_conversation')];
    final groups = railTree(app, noProject: 'Senza progetto');
    expect(groups.map((g) => g.title), ['generic_conversation', 'Senza progetto']);
    final loose = groups.last.nodes.map((n) => n.agent.id).toList();
    expect(loose, ['free']);
  });
}
