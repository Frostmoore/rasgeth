// After the fact (2026-12-14): a message sent as written that looks like it holds a secret is
// flagged in the log (`secret.flagged`, never the value); the view shows a line with the choice.
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/conversation.dart';

void main() {
  test('secret.flagged becomes a line about its message, without any value', () {
    RgEvent ev(int seq, String type, Map<String, dynamic> payload) => RgEvent.fromJson({
      'id': 'e$seq',
      'seq': seq,
      'ts': '',
      'sessionId': 's1',
      'type': type,
      'payload': payload,
    });
    final items = buildItems([
      ev(1, 'message.user', {'text': 'My password is hunter2', 'secretOk': true}),
      ev(2, 'secret.flagged', {
        'targetSeq': 1,
        'spans': [
          {'kind': 'password', 'start': 15, 'end': 22},
        ],
      }),
    ]);
    expect(items.map((i) => i.kind).toList(), ['user', 'flagged']);
    expect((items[1] as FlaggedItem).targetSeq, 1);
  });
}
