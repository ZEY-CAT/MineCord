import 'native_calls.dart';

/// Per-peer trickle ICE queue. A rejected candidate is not a failed SDP or a
/// failed call: another interface or TURN candidate can still connect the link.
final class NativeRemoteIce {
  NativeRemoteIce(this._add);

  final Future<void> Function(CallFrame candidate) _add;
  final _pending = <CallFrame>[];
  final _retired = <String>{};
  Set<String> _active = {};
  bool _hasDescription = false;
  bool _closed = false;

  static final _sdpUfrag = RegExp(r'^a=ice-ufrag:(\S+)\s*$', multiLine: true);
  static final _inlineUfrag = RegExp(r'(?:^|\s)ufrag\s+(\S+)(?:\s|$)');

  static String? _ufrag(CallFrame candidate) {
    final explicit = candidate['usernameFragment'];
    if (explicit is String && explicit.isNotEmpty && explicit.length <= 256) {
      return explicit;
    }
    final value = candidate['candidate'];
    return value is String ? _inlineUfrag.firstMatch(value)?.group(1) : null;
  }

  /// Call only after setRemoteDescription succeeds. SDP errors must still take
  /// the ordinary failure path rather than silently proceeding with old ICE.
  Future<void> remoteDescriptionApplied(String sdp) async {
    if (_closed) return;
    final next = {
      for (final match in _sdpUfrag.allMatches(sdp)) match.group(1)!,
    };
    if (next.isNotEmpty) {
      _retired.addAll(_active.difference(next));
      _retired.removeAll(next);
      while (_retired.length > 16) {
        _retired.remove(_retired.first);
      }
    }
    _active = next;
    _hasDescription = true;
    final pending = List<CallFrame>.of(_pending);
    _pending.clear();
    for (final candidate in pending) {
      if (_closed) return;
      final generation = _ufrag(candidate);
      // Do not retain mismatched candidates indefinitely in case a peer
      // floods or replays candidates for an unrelated generation.
      if (generation == null ||
          _active.isEmpty ||
          _active.contains(generation)) {
        await _tryAdd(candidate);
      }
    }
  }

  Future<void> receive(CallFrame candidate) async {
    if (_closed) return;
    final generation = _ufrag(candidate);
    if (generation != null && _retired.contains(generation)) return;
    if (!_hasDescription ||
        (generation != null &&
            _active.isNotEmpty &&
            !_active.contains(generation))) {
      if (_pending.length < 128) _pending.add(candidate);
      return;
    }
    await _tryAdd(candidate);
  }

  Future<void> _tryAdd(CallFrame candidate) async {
    try {
      await _add(candidate);
    } catch (_) {
      // The plugin may reject a stale candidate without a ufrag, a duplicate,
      // or a candidate for a disabled interface. Keep trying the others.
    }
  }

  void close() {
    _closed = true;
    _pending.clear();
    _retired.clear();
    _active.clear();
  }
}
