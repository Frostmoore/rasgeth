// The Team page's order (p3.20.2): «Last use» (the default) or «My order». Pure functions, the same
// rules as the page's `team-order.ts`; the choice itself lives on the server, so both agree.
import 'conversation.dart' show SessionRow;
import 'types.dart';

/// `recent` (last use first) or `mine` (the person's own order, [TeamOrder.manual]).
class TeamOrder {
  const TeamOrder({this.mine = false, this.manual = const []});

  factory TeamOrder.fromJson(Object? j) {
    if (j is! Map) return const TeamOrder();
    return TeamOrder(
      mine: j['teamOrder'] == 'mine',
      manual: [
        for (final id in (j['teamManual'] as List?) ?? const <Object?>[])
          if (id is String) id,
      ],
    );
  }

  /// The person's own order is on.
  final bool mine;

  /// Agent ids in the person's order.
  final List<String> manual;

  Map<String, Object?> toJson() => {'teamOrder': mine ? 'mine' : 'recent', 'teamManual': manual};

  @override
  bool operator ==(Object other) =>
      other is TeamOrder && other.mine == mine && _same(other.manual, manual);

  @override
  int get hashCode => Object.hash(mine, Object.hashAll(manual));

  static bool _same(List<String> a, List<String> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
}

/// When each agent was last in a conversation, from the conversation rows the app already holds
/// (they follow the live connection, so a turn just ended counts at once).
Map<String, DateTime> sessionUse(Iterable<SessionRow> rows) {
  final out = <String, DateTime>{};
  for (final r in rows) {
    for (final t in [r.createdAt, r.lastAt, r.repliedAt]) {
      final at = DateTime.tryParse(t ?? '');
      if (at != null && (out[r.agentId]?.isBefore(at) ?? true)) out[r.agentId] = at;
    }
  }
  return out;
}

/// [a]'s last use: the later of what the server said and what the conversation rows show.
int _usedAt(Agent a, Map<String, DateTime> seen) {
  final x = a.lastUsedAt?.millisecondsSinceEpoch ?? 0;
  final y = seen[a.id]?.millisecondsSinceEpoch ?? 0;
  return x > y ? x : y;
}

/// [list] in the person's order. Mine: those they placed, in their order, then the others by last
/// use. Recent: most recently used first, never used last, ties by name.
List<Agent> orderAgents(
  Iterable<Agent> list,
  TeamOrder order, {
  Map<String, DateTime> seen = const {},
}) {
  final recent = [...list]
    ..sort((a, b) {
      final x = _usedAt(a, seen), y = _usedAt(b, seen);
      return y != x ? y.compareTo(x) : a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });
  if (!order.mine) return recent;
  final place = {for (final (i, id) in order.manual.indexed) id: i};
  final placed = recent.where((a) => place.containsKey(a.id)).toList()
    ..sort((a, b) => place[a.id]!.compareTo(place[b.id]!));
  return [...placed, ...recent.where((a) => !place.containsKey(a.id))];
}

/// [order] without [id], with it put back before or after [target]; unchanged if one is unknown.
List<String> dropNear(List<String> order, String id, String target, {required bool after}) {
  if (id == target || !order.contains(id) || !order.contains(target)) return order;
  final rest = [...order]..remove(id);
  final at = rest.indexOf(target) + (after ? 1 : 0);
  return [...rest.sublist(0, at), id, ...rest.sublist(at)];
}

/// [id] one step up (-1) or down (1) among its [group] (the ones shown together), inside the whole
/// [order]: it takes the neighbour's place. At the end of the group nothing moves.
List<String> stepIn(List<String> order, List<String> group, String id, int delta) {
  final i = group.indexOf(id);
  if (i < 0 || i + delta < 0 || i + delta >= group.length) return order;
  return dropNear(order, id, group[i + delta], after: delta > 0);
}

/// The row at [from] of a reorderable list of [shown] ids moved to index [to] (Flutter's
/// `onReorderItem`: [to] is where it ends up), as a new whole [order].
List<String> reorderIn(List<String> order, List<String> shown, int from, int to) {
  if (from < 0 || from >= shown.length || to < 0 || to >= shown.length || to == from) {
    return order;
  }
  return dropNear(order, shown[from], shown[to], after: to > from);
}
