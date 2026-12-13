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

  Future<void> undoGodActed(String id) async =>
      await callJson('POST', '/api/god/acted/${Uri.encodeComponent(id)}/undo');
}
