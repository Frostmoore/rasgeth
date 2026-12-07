// The agent's wakes (2026-12-07): the notices of what woke it, the wakes still waiting rebuilt from
// the log, and a command's end with its reason: the page's own cases (packages/web/test/wake-strip.test.tsx).
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';
import 'package:rgcompanion/api/parallel.dart';
import 'package:rgcompanion/l10n/app_localizations_it.dart';
import 'package:rgcompanion/ui/chat/chat_parts.dart';

var _seq = 0;
RgEvent ev(String type, Map<String, Object?> payload) => RgEvent.fromJson({
  'id': 'e${++_seq}',
  'seq': _seq,
  'ts': '2026-12-07T10:00:${(_seq % 60).toString().padLeft(2, '0')}.000Z',
  'ownerId': 'me',
  'projectId': null,
  'agentId': 'a',
  'sessionId': 's',
  'type': type,
  'payload': payload,
});

void main() {
  final l = AppLocalizationsIt();
  String say(RgEvent e) {
    final n = buildItems([e]).single as NoticeItem;
    return noticeText(l, n, 'it');
  }

  test('says what woke the agent, the refusals and the stops as the page does', () {
    expect(
      say(
        ev('agent.woken', {
          'kind': 'exit',
          'wakeIds': [],
          'commandId': 'cmd_1',
          'exitCode': 1,
          'failed': true,
          'text': 'x',
        }),
      ),
      'Svegliato: il comando cmd_1 è fallito (codice di uscita 1).',
    );
    expect(
      say(
        ev('agent.woken', {
          'kind': 'timer',
          'wakeIds': ['w1'],
          'why': 'guarda',
          'text': 'x',
        }),
      ),
      'Promemoria: guarda',
    );
    expect(
      say(
        ev('agent.woken', {
          'kind': 'lines',
          'wakeIds': [],
          'commandId': 'cmd_2',
          'merged': 3,
          'text': 'x',
        }),
      ),
      'Svegliato: il comando cmd_2 ha scritto ciò che si aspettava. (e altri 2 motivi)',
    );
    expect(
      say(ev('agent.wake_refused', {'reason': 'cap_hour', 'text': 'x'})),
      contains('troppi risvegli'),
    );
    expect(
      say(ev('agent.wake_cancelled', {'by': 'person', 'count': 2})),
      "Hai fermato i risvegli dell'agente (2).",
    );
  });

  test('rebuilds the waiting wakes: woken, ended and cancelled ones are gone', () {
    final rows = wakeRows([
      ev('agent.wake_set', {
        'wakeId': 'w1',
        'kind': 'timer',
        'dueAt': '2026-12-07T10:05:00.000Z',
        'minutes': 5,
        'why': 'a',
      }),
      ev('agent.wake_set', {
        'wakeId': 'w2',
        'kind': 'timer',
        'dueAt': '2026-12-07T10:06:00.000Z',
        'minutes': 6,
        'why': 'b',
      }),
      ev('agent.wake_set', {
        'wakeId': 'w3',
        'kind': 'command',
        'commandId': 'cmd_1',
        'onExit': true,
      }),
      ev('agent.wake_set', {
        'wakeId': 'w4',
        'kind': 'command',
        'commandId': 'cmd_2',
        'onExit': true,
      }),
      ev('agent.woken', {
        'kind': 'timer',
        'wakeIds': ['w1'],
        'text': 'x',
      }),
      ev('command.ended', {'id': 'cmd_1', 'status': 'done', 'exitCode': 0}),
      ev('agent.wake_cancelled', {'wakeId': 'w2', 'by': 'agent', 'count': 1}),
    ]);
    expect(rows.map((r) => r.wakeId), ['w4']);
    expect(
      wakeRows([
        ev('agent.wake_set', {
          'wakeId': 'w1',
          'kind': 'timer',
          'dueAt': 'x',
          'minutes': 1,
          'why': 'a',
        }),
        ev('agent.wake_cancelled', {'by': 'person', 'count': 1}),
      ]),
      isEmpty,
    );
  });

  test('a command ended by the person keeps its reason', () {
    final rows = commandRows([
      ev('command.started', {
        'id': 'c1',
        'command': 'x',
        'file': '/f',
        'path': 'p',
        'cwd': '/w',
        'by': 'a',
      }),
      ev('command.ended', {
        'id': 'c1',
        'status': 'stopped',
        'exitCode': null,
        'reason': 'stopped by the person',
      }),
    ]);
    expect(rows.single.status, 'stopped');
    expect(rows.single.reason, 'stopped by the person');
  });
}
