import 'minecord_api.dart';

/// Authoritative deletions must win over a history response already in flight.
final class MessageRemovals {
  final _removed = <String, Set<String>>{};

  String? accept(MineCordRecord frame, String scope, {String? peer}) {
    final eventScope = frame['scope'];
    final eventPeer = frame['peer'];
    final validPeer =
        peer != null &&
        eventPeer is String &&
        eventScope is String &&
        eventScope.startsWith('dm:') &&
        eventPeer.toLowerCase() == peer.toLowerCase();
    if (frame['type'] != 'message_deleted' ||
        (eventScope != scope && !validPeer)) {
      return null;
    }
    final id = frame['messageId'];
    if (id is! String || id.isEmpty || id.length > 80) return null;
    (_removed[scope] ??= <String>{}).add(id);
    return id;
  }

  bool contains(String scope, Object? id) =>
      _removed[scope]?.contains(id) == true;

  void clear() => _removed.clear();
}

String directMessageScope(String self, String peer) {
  final users = [self.toLowerCase(), peer.toLowerCase()]..sort();
  return 'dm:${users.join('::')}';
}
