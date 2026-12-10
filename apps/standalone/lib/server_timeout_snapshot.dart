/// Private, session-local timeout status. The server still enforces permissions.
final class ServerTimeoutSnapshot {
  final _until = <String, DateTime>{};

  void replace(Object? entries, DateTime now) {
    _until.clear();
    if (entries is! Map || entries.length > 1000) return;
    for (final entry in entries.entries) {
      update(entry.key, entry.value, now);
    }
  }

  void update(Object? server, Object? until, DateTime now) {
    if (server is! String || server.isEmpty || server.length > 80) return;
    if (until == null) {
      _until.remove(server);
      return;
    }
    if (until is int && until <= now.millisecondsSinceEpoch) {
      _until.remove(server);
      return;
    }
    if (until is! int ||
        until > now.add(const Duration(days: 32)).millisecondsSinceEpoch) {
      return;
    }
    _until[server] = DateTime.fromMillisecondsSinceEpoch(until);
  }

  DateTime? active(String? server, DateTime now) {
    final until = _until[server];
    return until != null && until.isAfter(now) ? until : null;
  }
}
