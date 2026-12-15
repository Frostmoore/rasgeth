// 3.17.7: the phone's always-open link must be wired in the real app's start. 3.17.6 shipped with
// only the computers' «not here» link in main.dart, so no phone ever showed the switch or started the
// service, while every test passed with a fake link injected by hand.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('main.dart gives the app the real foreground link and opens its channel', () {
    final main = File('lib/main.dart').readAsStringSync();
    expect(main, contains('instantLink: ForegroundInstantLink()'));
    expect(main, contains('FlutterForegroundTask.initCommunicationPort()'));
    expect(main, contains('inboxScheduler: WorkInboxScheduler()'));
  });
}
