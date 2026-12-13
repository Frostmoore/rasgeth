// God's advice (p3.16.0): the routes of «Oggi» and of Settings › God, as the page calls them
// (`packages/web/src/api.ts`: `godToday`, `godRound`, `setGodRound`, `godStats`, `answerAdvice`,
// `undoGodActed`).
import '../api/client.dart';
import 'god_models.dart';

extension GodApi on RedGiantClient {
  Future<GodToday> godToday() async => GodToday.fromJson(await getJson('/api/god/today'));

  Future<GodSettings> godRound() async => GodSettings.fromJson(await getJson('/api/god/round'));

  Future<void> setGodRound(GodSettings s) async =>
      await callJson('PUT', '/api/god/round', s.toJson());

  Future<GodStats> godStats() async => GodStats.fromJson(await getJson('/api/god/stats'));

  Future<AdviceAnswer> answerAdvice(String id, int index) async => AdviceAnswer.fromJson(
    await callJson('POST', '/api/god/advice/${Uri.encodeComponent(id)}/answer', {'index': index}),
  );

  /// «Prova adesso»: one round now, of the kind asked (`work` or `personal`), outside the schedule.
  Future<GodTryResult> tryGod(String kind) async =>
      GodTryResult.fromJson(await callJson('POST', '/api/god/try', {'kind': kind}));

  /// One contact by id (a notification of Satellite opens «Oggi» on it, or its conversation).
  Future<GodAdvice?> godAdvice(String id) async =>
      GodAdvice.fromJson(await getJson('/api/god/advice/${Uri.encodeComponent(id)}'));

  /// The reply to a word of Satellite: a Chat conversation is born (Satellite's words first,
  /// never a topic of God). The conversation's id.
  Future<String?> replyAdvice(
    String id,
    String text, {
    List<Map<String, Object?>> images = const [],
  }) async {
    final j = await callJson('POST', '/api/god/advice/${Uri.encodeComponent(id)}/reply', {
      'text': text,
      if (images.isNotEmpty) 'images': images,
    });
    return j is Map && j['sessionId'] is String ? j['sessionId'] as String : null;
  }

  Future<void> undoGodActed(String id) async =>
      await callJson('POST', '/api/god/acted/${Uri.encodeComponent(id)}/undo');

  // ---- p3.17.0: reminders, reply hours, God and the person's mail (the page's api.ts) ----
  Future<void> addGodReminder(String text, String when) async =>
      await callJson('POST', '/api/god/reminders', {'text': text, 'when': when});

  Future<void> editGodReminder(String id, {String? text, String? when}) async => await callJson(
    'PATCH',
    '/api/god/reminders/${Uri.encodeComponent(id)}',
    {'text': ?text, 'when': ?when},
  );

  Future<void> deleteGodReminder(String id) async =>
      await callJson('DELETE', '/api/god/reminders/${Uri.encodeComponent(id)}');

  Future<void> doneGodReminder(String id) async =>
      await callJson('POST', '/api/god/reminders/${Uri.encodeComponent(id)}/done');

  Future<GodHours> godHours() async => GodHours.fromJson(await getJson('/api/god/hours'));

  Future<void> setGodHours(bool follow) async =>
      await callJson('PUT', '/api/god/hours', {'follow': follow});

  Future<void> updateGodDraft(String adviceId, String body) async => await callJson(
    'PATCH',
    '/api/god/advice/${Uri.encodeComponent(adviceId)}/draft',
    {'body': body},
  );

  Future<void> sendGodDraft(String adviceId) async =>
      await callJson('POST', '/api/god/advice/${Uri.encodeComponent(adviceId)}/draft/send');

  Future<GodMail> godMail(String mailId) async =>
      GodMail.fromJson(await getJson('/api/god/mail/${Uri.encodeComponent(mailId)}'));

  Future<bool> godMailArchive() async {
    final j = await getJson('/api/god/mail-settings');
    return j is Map && j['archivePromo'] == true;
  }

  Future<void> setGodMailArchive(bool on) async =>
      await callJson('PUT', '/api/god/mail-settings', {'archivePromo': on});
}
