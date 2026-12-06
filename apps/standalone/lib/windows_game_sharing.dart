import 'dart:async';

typedef DetectMinecraft = Future<String?> Function();
typedef PublishMinecraft = Future<bool> Function(String? game);

/// One explicit opt-in per sign-in. The platform boundary returns only a
/// known edition; the server applies visibility rules and expires heartbeats.
class WindowsGameSharing {
  WindowsGameSharing({
    required DetectMinecraft detect,
    required PublishMinecraft publish,
    Duration interval = const Duration(seconds: 15),
    void Function()? onServerStop,
  }) : _detect = detect,
       _publish = publish,
       _interval = interval,
       _onServerStop = onServerStop;

  final DetectMinecraft _detect;
  final PublishMinecraft _publish;
  final Duration _interval;
  final void Function()? _onServerStop;
  Timer? _timer;
  Future<void>? _flight;
  bool _sentGame = false;
  bool get enabled => _timer != null;

  void enable() {
    if (enabled) return;
    _timer = Timer.periodic(_interval, (_) => unawaited(refresh()));
    unawaited(refresh());
  }

  Future<void> refresh() async {
    if (!enabled || _flight != null) return;
    final epoch = _timer;
    final work = _refresh(epoch!);
    _flight = work;
    try {
      await work;
    } finally {
      if (identical(_flight, work)) _flight = null;
    }
  }

  Future<void> _refresh(Timer epoch) async {
    try {
      final game = await _detect();
      if (!identical(_timer, epoch)) return;
      if (game != null && game != 'java' && game != 'bedrock') return;
      if (game == null && !_sentGame) return;
      final accepted = await _publish(game);
      if (accepted) {
        _sentGame = game != null;
      } else if (identical(_timer, epoch)) {
        _timer?.cancel();
        _timer = null;
        _sentGame = false;
        _onServerStop?.call();
      }
    } catch (_) {
      // Transient errors leave existing activity to the server's short TTL.
    }
  }

  Future<void> stop() async {
    _timer?.cancel();
    _timer = null;
    await _flight;
    if (!_sentGame) return;
    _sentGame = false;
    try {
      await _publish(null);
    } catch (_) {
      // Unreachable sessions expire independently.
    }
  }
}
