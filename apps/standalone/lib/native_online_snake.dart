import 'dart:async';

import 'package:flutter/foundation.dart';

import 'minecord_api.dart';
import 'native_snake.dart';

typedef OnlineSnakeExchange =
    Future<MineCordRecord> Function(
      MineCordRecord request,
      bool Function(MineCordRecord) matches,
    );

class SnakeInvitation {
  const SnakeInvitation(this.id, this.gameId, this.friend, this.incoming);
  final String id, gameId, friend;
  final bool incoming;

  static SnakeInvitation? parse(
    MineCordRecord frame, {
    required bool incoming,
  }) {
    final type = incoming ? 'game_invite' : 'game_invite_sent';
    if (frame['type'] != type ||
        (incoming && frame['gameType'] != 'snake') ||
        frame['inviteId'] is! String ||
        frame['gameId'] is! String ||
        frame[incoming ? 'from' : 'opponent'] is! String)
      return null;
    final id = frame['inviteId'] as String;
    final gameId = frame['gameId'] as String;
    final friend = frame[incoming ? 'from' : 'opponent'] as String;
    return id.isEmpty || gameId.isEmpty || friend.isEmpty
        ? null
        : SnakeInvitation(id, gameId, friend, incoming);
  }
}

class OnlineSnakePlayer {
  const OnlineSnakePlayer(this.body, this.direction, this.score, this.alive);
  final List<SnakeCell> body;
  final SnakeDirection direction;
  final int score;
  final bool alive;

  static OnlineSnakePlayer? parse(Object? value, int size) {
    if (value is! MineCordRecord) return null;
    final body = value['body'], score = value['score'], alive = value['alive'];
    final direction = SnakeDirection.values
        .where((direction) => direction.name == value['direction'])
        .firstOrNull;
    if (body is! List ||
        body.isEmpty ||
        body.length > size * size ||
        score is! int ||
        score < 0 ||
        alive is! bool ||
        direction == null) {
      return null;
    }
    final cells = <SnakeCell>[];
    for (final point in body) {
      final cell = OnlineSnakeFrame.parseCell(point, size);
      if (cell == null) return null;
      cells.add(cell);
    }
    return OnlineSnakePlayer(List.unmodifiable(cells), direction, score, alive);
  }
}

class OnlineSnakeFrame {
  const OnlineSnakeFrame(
    this.gameId,
    this.you,
    this.friend,
    this.friendName,
    this.boardSize,
    this.food,
    this.finished,
    this.winner,
    this.round,
  );
  final String gameId, friendName;
  final OnlineSnakePlayer you, friend;
  final int boardSize;
  final SnakeCell? food;
  final bool finished;
  final String? winner;
  final int? round;

  static SnakeCell? parseCell(Object? value, int size) {
    if (value case {
      'x': final int x,
      'y': final int y,
    } when x >= 0 && x < size && y >= 0 && y < size)
      return (x: x, y: y);
    return null;
  }

  static OnlineSnakeFrame? parse(MineCordRecord frame, String username) {
    if (frame['type'] != 'game_state' || frame['gameType'] != 'snake')
      return null;
    final id = frame['gameId'],
        status = frame['state'],
        data = frame['gameData'];
    if (id is! String ||
        id.isEmpty ||
        (status != 'playing' && status != 'finished') ||
        data is! MineCordRecord)
      return null;
    final size = data['gridSize'], snakes = data['snakes'];
    if (size is! int ||
        size < 2 ||
        size > 50 ||
        snakes is! MineCordRecord ||
        snakes.length != 2 ||
        !snakes.containsKey(username))
      return null;
    final friendName = snakes.keys.firstWhere((user) => user != username);
    final you = OnlineSnakePlayer.parse(snakes[username], size);
    final friend = OnlineSnakePlayer.parse(snakes[friendName], size);
    final food = parseCell(data['food'], size), winner = frame['winner'];
    if (you == null ||
        friend == null ||
        (data['food'] != null && food == null) ||
        (winner != null && winner != username && winner != friendName))
      return null;
    return OnlineSnakeFrame(
      id,
      you,
      friend,
      friendName,
      size,
      food,
      status == 'finished',
      winner as String?,
      data['nextTickAt'] is int ? data['nextTickAt'] as int : null,
    );
  }
}

class NativeOnlineSnake {
  const NativeOnlineSnake({
    required this.events,
    required this.fetchFriends,
    required OnlineSnakeExchange exchange,
    required Future<void> Function(MineCordRecord) send,
    required bool Function() supportsSync,
  }) : _exchange = exchange,
       _send = send,
       _supportsSync = supportsSync;

  final Stream<MineCordRecord> events;
  final Future<List<MineCordRecord>> Function() fetchFriends;
  final OnlineSnakeExchange _exchange;
  final Future<void> Function(MineCordRecord) _send;
  final bool Function() _supportsSync;

  Future<SnakeInvitation> invite(String username) async {
    final response = await _exchange(
      {'type': 'game_invite', 'gameType': 'snake', 'opponent': username},
      (frame) =>
          frame['opponent'] == username &&
          SnakeInvitation.parse(frame, incoming: false) != null,
    );
    return SnakeInvitation.parse(response, incoming: false)!;
  }

  Future<void> decline(SnakeInvitation invitation) async {
    await _exchange(
      {'type': 'game_decline', 'inviteId': invitation.id},
      (frame) =>
          frame['type'] == 'game_invite_declined' &&
          frame['inviteId'] == invitation.id,
    );
  }

  Future<OnlineSnakeFrame> accept(
    SnakeInvitation invitation,
    String username,
  ) async {
    final response = await _exchange(
      {'type': 'game_accept', 'inviteId': invitation.id},
      (frame) =>
          frame['gameId'] == invitation.gameId &&
          OnlineSnakeFrame.parse(frame, username) != null,
    );
    return OnlineSnakeFrame.parse(response, username)!;
  }

  Future<void> direction(String gameId, SnakeDirection direction) => _send({
    'type': 'game_action',
    'gameId': gameId,
    'action': {'type': 'direction', 'direction': direction.name},
  });

  Future<void> leave(String gameId) =>
      _send({'type': 'game_leave', 'gameId': gameId});

  Future<void> sync(String gameId) async {
    if (!_supportsSync()) return;
    await _send({'type': 'snake_sync', 'gameId': gameId});
  }
}

class NativeOnlineSnakeController extends ChangeNotifier {
  NativeOnlineSnakeController(this.api, {required this.username}) {
    _events = api.events.listen(_onEvent);
  }
  final NativeOnlineSnake api;
  final String username;
  late final StreamSubscription<MineCordRecord> _events;
  SnakeInvitation? invitation;
  OnlineSnakeFrame? game;
  String? notice;
  bool busy = false;
  bool connected = true;
  bool _disposed = false;
  Timer? _expiry;
  bool _sentThisRound = false;

  bool get hasIncomingInvite => invitation?.incoming ?? false;

  void _offer(SnakeInvitation next) {
    invitation = next;
    _expiry?.cancel();
    _expiry = Timer(const Duration(seconds: 60), () {
      if (_disposed || invitation?.id != next.id) return;
      invitation = null;
      notice = 'Snake invitation expired.';
      notifyListeners();
    });
  }

  void _apply(OnlineSnakeFrame state) {
    final previous = game;
    if (previous == null ||
        previous.round != state.round ||
        previous.you.body.first != state.you.body.first)
      _sentThisRound = false;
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
        final next = SnakeInvitation.parse(frame, incoming: true);
        if (next == null || next.friend == username) return;
        _offer(next);
        notice = null;
      case 'game_state' when matches:
        final state = OnlineSnakeFrame.parse(frame, username);
        if (state == null) return;
        _apply(state);
      case 'game_invite_declined'
          when invitation != null && frame['inviteId'] == invitation?.id:
        invitation = null;
        _expiry?.cancel();
        notice = 'Snake invitation closed.';
      case 'game_leave' when matches:
        _end('The other player left the match.');
      case 'snake_unavailable' when matches:
        _end('This Snake match is no longer available.');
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
    _sentThisRound = false;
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

  Future<void> steer(SnakeDirection direction) async {
    final current = game;
    if (_disposed ||
        busy ||
        !connected ||
        current == null ||
        current.finished ||
        !current.you.alive ||
        _sentThisRound ||
        direction == current.you.direction ||
        direction.reverses(current.you.direction))
      return;
    _sentThisRound = true;
    try {
      await api.direction(current.gameId, direction);
    } catch (_) {
      if (!_disposed && identical(game, current)) {
        _sentThisRound = false;
        connected = false;
        notice = 'Turn was not confirmed. Waiting for a fresh board.';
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
