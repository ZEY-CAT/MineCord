import 'dart:async';
import 'package:flutter/foundation.dart';
import 'minecord_api.dart';

typedef OnlineFlappyExchange =
    Future<MineCordRecord> Function(
      MineCordRecord request,
      bool Function(MineCordRecord) matches,
    );

class FlappyInvitation {
  const FlappyInvitation(this.id, this.gameId, this.friend, this.incoming);
  final String id, gameId, friend;
  final bool incoming;

  static FlappyInvitation? parse(
    MineCordRecord frame, {
    required bool incoming,
  }) {
    final type = incoming ? 'game_invite' : 'game_invite_sent';
    if (frame['type'] != type ||
        (incoming && frame['gameType'] != 'flappy') ||
        (!incoming &&
            frame['gameType'] != null &&
            frame['gameType'] != 'flappy') ||
        frame['inviteId'] is! String ||
        frame['gameId'] is! String ||
        frame[incoming ? 'from' : 'opponent'] is! String)
      return null;
    final id = frame['inviteId'] as String;
    final gameId = frame['gameId'] as String;
    final friend = frame[incoming ? 'from' : 'opponent'] as String;
    return id.isEmpty || gameId.isEmpty || friend.isEmpty
        ? null
        : FlappyInvitation(id, gameId, friend, incoming);
  }
}

typedef FlappyBird = ({double x, double y, int score, bool alive});
typedef FlappyObstacle = ({double x, double top, double bottom});

class OnlineFlappyFrame {
  const OnlineFlappyFrame(
    this.gameId,
    this.friendName,
    this.you,
    this.friend,
    this.pipes,
    this.frameNumber,
    this.finished,
    this.winner,
  );
  final String gameId, friendName;
  final FlappyBird you, friend;
  final List<FlappyObstacle> pipes;
  final int frameNumber;
  final bool finished;
  final String? winner;

  static double? _coordinate(Object? value, double min, double max) =>
      value is num && value.isFinite && value >= min && value <= max
      ? value.toDouble()
      : null;

  static FlappyBird? _bird(Object? value) {
    if (value is! MineCordRecord) return null;
    final x = _coordinate(value['x'], 0, 400);
    // A terminal snapshot can place the bird just outside the arena.
    final y = _coordinate(value['y'], -100, 700);
    final score = value['score'], alive = value['alive'];
    if (x == null || y == null || score is! int || score < 0 || alive is! bool)
      return null;
    return (x: x, y: y, score: score, alive: alive);
  }

  static OnlineFlappyFrame? parse(MineCordRecord frame, String username) {
    if (frame['type'] != 'game_state' || frame['gameType'] != 'flappy')
      return null;
    final id = frame['gameId'],
        status = frame['state'],
        data = frame['gameData'];
    if (id is! String ||
        id.isEmpty ||
        (status != 'playing' && status != 'finished') ||
        data is! MineCordRecord)
      return null;
    final birds = data['birds'],
        pipes = data['pipes'],
        count = data['frameCount'];
    if (birds is! MineCordRecord ||
        birds.length != 2 ||
        !birds.containsKey(username) ||
        pipes is! List ||
        pipes.length > 32 ||
        count is! int ||
        count < 0)
      return null;
    final friendName = birds.keys.firstWhere((user) => user != username);
    final you = _bird(birds[username]), friend = _bird(birds[friendName]);
    final winner = frame['winner'];
    if (you == null ||
        friend == null ||
        (winner != null && winner != username && winner != friendName))
      return null;
    final obstacles = <FlappyObstacle>[];
    for (final pipe in pipes) {
      if (pipe is! MineCordRecord) return null;
      final x = _coordinate(pipe['x'], -60, 400);
      final top = _coordinate(pipe['topHeight'], 0, 600);
      final bottom = _coordinate(pipe['bottomY'], 0, 600);
      if (x == null || top == null || bottom == null || top >= bottom)
        return null;
      obstacles.add((x: x, top: top, bottom: bottom));
    }
    return OnlineFlappyFrame(
      id,
      friendName,
      you,
      friend,
      List.unmodifiable(obstacles),
      count,
      status == 'finished',
      winner as String?,
    );
  }
}

class NativeOnlineFlappy {
  const NativeOnlineFlappy({
    required this.events,
    required this.fetchFriends,
    required OnlineFlappyExchange exchange,
    required Future<void> Function(MineCordRecord) send,
    required bool Function() supportsSync,
  }) : _exchange = exchange,
       _send = send,
       _supportsSync = supportsSync;

  final Stream<MineCordRecord> events;
  final Future<List<MineCordRecord>> Function() fetchFriends;
  final OnlineFlappyExchange _exchange;
  final Future<void> Function(MineCordRecord) _send;
  final bool Function() _supportsSync;

  Future<FlappyInvitation> invite(String username) async {
    final response = await _exchange(
      {'type': 'game_invite', 'gameType': 'flappy', 'opponent': username},
      (frame) =>
          frame['opponent'] == username &&
          FlappyInvitation.parse(frame, incoming: false) != null,
    );
    return FlappyInvitation.parse(response, incoming: false)!;
  }

  Future<void> decline(FlappyInvitation invitation) async {
    await _exchange(
      {'type': 'game_decline', 'inviteId': invitation.id},
      (frame) =>
          frame['type'] == 'game_invite_declined' &&
          frame['inviteId'] == invitation.id,
    );
  }

  Future<OnlineFlappyFrame> accept(
    FlappyInvitation invitation,
    String username,
  ) async {
    final response = await _exchange(
      {'type': 'game_accept', 'inviteId': invitation.id},
      (frame) =>
          frame['gameId'] == invitation.gameId &&
          OnlineFlappyFrame.parse(frame, username) != null,
    );
    return OnlineFlappyFrame.parse(response, username)!;
  }

  Future<void> flap(String gameId) => _send({
    'type': 'game_action',
    'gameId': gameId,
    'action': {'type': 'flap'},
  });

  Future<void> leave(String gameId) =>
      _send({'type': 'game_leave', 'gameId': gameId});

  Future<void> sync(String gameId) async {
    if (!_supportsSync()) return;
    await _send({'type': 'flappy_sync', 'gameId': gameId});
  }
}

class NativeOnlineFlappyController extends ChangeNotifier {
  NativeOnlineFlappyController(this.api, {required this.username}) {
    _events = api.events.listen(_onEvent);
  }
  final NativeOnlineFlappy api;
  final String username;
  late final StreamSubscription<MineCordRecord> _events;
  FlappyInvitation? invitation;
  OnlineFlappyFrame? game;
  String? notice;
  bool busy = false;
  bool connected = true;
  bool _disposed = false;
  Timer? _expiry;
  bool _flappedThisFrame = false;

  bool get hasIncomingInvite => invitation?.incoming ?? false;

  void _offer(FlappyInvitation next) {
    invitation = next;
    _expiry?.cancel();
    _expiry = Timer(const Duration(seconds: 60), () {
      if (_disposed || invitation?.id != next.id) return;
      invitation = null;
      notice = 'Flappy invitation expired.';
      notifyListeners();
    });
  }

  void _apply(OnlineFlappyFrame state) {
    final previous = game;
    if (previous == null || previous.frameNumber != state.frameNumber) {
      _flappedThisFrame = false;
    }
    game = state;
    invitation = null;
    _expiry?.cancel();
    connected = true;
    notice = null;
  }

  void _onEvent(MineCordRecord frame) {
    if (_disposed) return;
    final gameId = frame['gameId'];
    final matches =
        gameId is String &&
        (gameId == game?.gameId || gameId == invitation?.gameId);
    switch (frame['type']) {
      case 'game_invite' when invitation == null && game == null && !busy:
        final next = FlappyInvitation.parse(frame, incoming: true);
        if (next == null || next.friend == username) return;
        _offer(next);
        notice = null;
      case 'game_state' when matches:
        final state = OnlineFlappyFrame.parse(frame, username);
        if (state == null) return;
        _apply(state);
      case 'game_invite_declined'
          when invitation != null && frame['inviteId'] == invitation?.id:
        invitation = null;
        _expiry?.cancel();
        notice = 'Flappy invitation closed.';
      case 'game_leave' when matches:
        _end('The other player left the match.');
      case 'flappy_unavailable' when matches:
        _end('This Flappy match is no longer available.');
      case 'call_transport_disconnected' when game != null && !game!.finished:
        connected = false;
        notice = 'Connection lost. Waiting for a fresh board.';
      case 'chat_transport_reconnected'
          when game != null && !game!.finished && !connected:
        unawaited(api.sync(game!.gameId).catchError((Object _) {}));
        return;
      default:
        return;
    }
    notifyListeners();
  }

  void _end(String? message) {
    game = null;
    invitation = null;
    _expiry?.cancel();
    _flappedThisFrame = false;
    connected = true;
    notice = message;
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_disposed || busy) return;
    busy = true;
    notice = null;
    notifyListeners();
    try {
      await action();
    } on MineCordException catch (error) {
      if (!_disposed) notice = error.message;
    } catch (_) {
      if (!_disposed) notice = 'The game request could not be confirmed.';
    } finally {
      if (!_disposed) {
        busy = false;
        notifyListeners();
      }
    }
  }

  Future<void> invite(String friend) => _run(() async {
    if (game != null || invitation != null || friend == username) return;
    final next = await api.invite(friend);
    if (!_disposed) _offer(next);
  });

  Future<void> accept() => _run(() async {
    final incoming = invitation;
    if (incoming == null || !incoming.incoming) return;
    final state = await api.accept(incoming, username);
    if (!_disposed && invitation?.id == incoming.id) _apply(state);
  });

  Future<void> decline() => _run(() async {
    final current = invitation;
    if (current == null) return;
    await api.decline(current);
    if (!_disposed && invitation?.id == current.id) _end(null);
  });

  Future<void> flap() async {
    final current = game;
    if (_disposed ||
        busy ||
        !connected ||
        current == null ||
        current.finished ||
        !current.you.alive ||
        _flappedThisFrame)
      return;
    _flappedThisFrame = true;
    try {
      await api.flap(current.gameId);
    } catch (_) {
      if (!_disposed && identical(game, current)) {
        _flappedThisFrame = false;
        connected = false;
        notice = 'Flap was not sent. Waiting for a fresh board.';
        notifyListeners();
      }
    }
  }

  Future<void> leave() => _run(() async {
    final current = game;
    if (current == null) return;
    try {
      if (!current.finished) await api.leave(current.gameId);
      if (!_disposed && game?.gameId == current.gameId) _end(null);
    } catch (_) {
      if (!_disposed && game?.gameId == current.gameId) {
        _end('Left locally. The server could not be reached.');
      }
    }
  });

  @override
  void dispose() {
    _disposed = true;
    _expiry?.cancel();
    unawaited(_events.cancel());
    super.dispose();
  }
}
