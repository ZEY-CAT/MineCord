import 'dart:async';
import 'package:flutter/foundation.dart';
import 'minecord_api.dart';

typedef OnlinePaintballExchange =
    Future<MineCordRecord> Function(
      MineCordRecord request,
      bool Function(MineCordRecord) matches,
    );

class PaintballInvitation {
  const PaintballInvitation(this.id, this.gameId, this.friend, this.incoming);
  final String id, gameId, friend;
  final bool incoming;

  static PaintballInvitation? parse(
    MineCordRecord frame, {
    required bool incoming,
  }) {
    final type = incoming ? 'game_invite' : 'game_invite_sent';
    if (frame['type'] != type ||
        (incoming && frame['gameType'] != 'paintball') ||
        (!incoming &&
            frame['gameType'] != null &&
            frame['gameType'] != 'paintball') ||
        frame['inviteId'] is! String ||
        frame['gameId'] is! String ||
        frame[incoming ? 'from' : 'opponent'] is! String)
      return null;
    final id = frame['inviteId'] as String;
    final gameId = frame['gameId'] as String;
    final friend = frame[incoming ? 'from' : 'opponent'] as String;
    return id.isEmpty || gameId.isEmpty || friend.isEmpty
        ? null
        : PaintballInvitation(id, gameId, friend, incoming);
  }
}

enum OnlinePaintballDirection { left, right, up, down }

class PaintballInput {
  const PaintballInput(
    this.angle, {
    this.up = false,
    this.down = false,
    this.left = false,
    this.right = false,
    this.shoot = false,
    this.reload = false,
  });
  final double angle;
  final bool up, down, left, right, shoot, reload;
}

typedef PaintballPlayer = ({
  double x,
  double y,
  double angle,
  int hp,
  int ammo,
  int score,
  bool alive,
});
typedef PaintballCover = ({double x, double y, double width, double height});
typedef PaintballShot = ({double x, double y, bool own});

class OnlinePaintballFrame {
  const OnlinePaintballFrame(
    this.gameId,
    this.friendName,
    this.you,
    this.friend,
    this.cover,
    this.shots,
    this.finished,
    this.winner,
  );
  final String gameId, friendName;
  final PaintballPlayer you, friend;
  final List<PaintballCover> cover;
  final List<PaintballShot> shots;
  final bool finished;
  final String? winner;

  static double? _number(Object? value, double min, double max) =>
      value is num && value.isFinite && value >= min && value <= max
      ? value.toDouble()
      : null;

  static PaintballPlayer? _player(Object? data) {
    if (data is! MineCordRecord) return null;
    final x = _number(data['x'], 0, 800), y = _number(data['y'], 0, 600);
    final angle = _number(data['angle'], -1000000, 1000000);
    final hp = data['hp'],
        ammo = data['ammo'],
        score = data['score'],
        alive = data['alive'];
    if (x == null ||
        y == null ||
        angle == null ||
        hp is! int ||
        hp > 100 ||
        ammo is! int ||
        ammo < 0 ||
        ammo > 10 ||
        score is! int ||
        score < 0 ||
        alive is! bool)
      return null;
    return (
      x: x,
      y: y,
      angle: angle,
      hp: hp.clamp(0, 100),
      ammo: ammo,
      score: score,
      alive: alive,
    );
  }

  static OnlinePaintballFrame? parse(MineCordRecord frame, String username) {
    if (frame['type'] != 'game_state' || frame['gameType'] != 'paintball')
      return null;
    final id = frame['gameId'],
        state = frame['state'],
        data = frame['gameData'];
    if (id is! String ||
        id.isEmpty ||
        (state != 'playing' && state != 'finished') ||
        data is! MineCordRecord ||
        data['mapWidth'] != 800 ||
        data['mapHeight'] != 600)
      return null;
    final players = data['players'],
        cover = data['obstacles'],
        shots = data['projectiles'];
    if (players is! MineCordRecord ||
        players.length != 2 ||
        !players.containsKey(username) ||
        cover is! List ||
        cover.length > 32 ||
        shots is! List ||
        shots.length > 96)
      return null;
    final friendName = players.keys.firstWhere((name) => name != username);
    final you = _player(players[username]),
        friend = _player(players[friendName]);
    final winner = frame['winner'];
    if (you == null ||
        friend == null ||
        (winner != null && winner != username && winner != friendName))
      return null;
    final obstacles = <PaintballCover>[];
    final pellets = <PaintballShot>[];
    for (final wall in cover) {
      if (wall is! MineCordRecord) return null;
      final x = _number(wall['x'], 0, 800), y = _number(wall['y'], 0, 600);
      final w = _number(wall['width'], 1, 800),
          h = _number(wall['height'], 1, 600);
      if (x == null || y == null || w == null || h == null) return null;
      obstacles.add((x: x, y: y, width: w, height: h));
    }
    for (final shot in shots) {
      if (shot is! MineCordRecord) return null;
      final x = _number(shot['x'], 0, 800), y = _number(shot['y'], 0, 600);
      final owner = shot['owner'];
      if (x == null || y == null || (owner != username && owner != friendName))
        return null;
      pellets.add((x: x, y: y, own: owner == username));
    }
    return OnlinePaintballFrame(
      id,
      friendName,
      you,
      friend,
      List.unmodifiable(obstacles),
      List.unmodifiable(pellets),
      state == 'finished',
      winner as String?,
    );
  }
}

class NativeOnlinePaintball {
  const NativeOnlinePaintball({
    required this.events,
    required this.fetchFriends,
    required OnlinePaintballExchange exchange,
    required Future<void> Function(MineCordRecord) send,
    required bool Function() supportsSync,
  }) : _exchange = exchange,
       _send = send,
       _supportsSync = supportsSync;

  final Stream<MineCordRecord> events;
  final Future<List<MineCordRecord>> Function() fetchFriends;
  final OnlinePaintballExchange _exchange;
  final Future<void> Function(MineCordRecord) _send;
  final bool Function() _supportsSync;

  Future<PaintballInvitation> invite(String username) async {
    final response = await _exchange(
      {'type': 'game_invite', 'gameType': 'paintball', 'opponent': username},
      (frame) =>
          frame['opponent'] == username &&
          PaintballInvitation.parse(frame, incoming: false) != null,
    );
    return PaintballInvitation.parse(response, incoming: false)!;
  }

  Future<void> decline(PaintballInvitation invitation) async {
    await _exchange(
      {'type': 'game_decline', 'inviteId': invitation.id},
      (frame) =>
          frame['type'] == 'game_invite_declined' &&
          frame['inviteId'] == invitation.id,
    );
  }

  Future<OnlinePaintballFrame> accept(
    PaintballInvitation invitation,
    String username,
  ) async {
    final response = await _exchange(
      {'type': 'game_accept', 'inviteId': invitation.id},
      (frame) =>
          frame['gameId'] == invitation.gameId &&
          OnlinePaintballFrame.parse(frame, username) != null,
    );
    return OnlinePaintballFrame.parse(response, username)!;
  }

  Future<void> controls(String gameId, PaintballInput input) => _send({
    'type': 'game_action',
    'gameId': gameId,
    'action': {
      'type': 'controls',
      'angle': input.angle,
      'up': input.up,
      'down': input.down,
      'left': input.left,
      'right': input.right,
      'shoot': input.shoot,
      'reload': input.reload,
    },
  });

  Future<void> leave(String gameId) =>
      _send({'type': 'game_leave', 'gameId': gameId});

  Future<void> sync(String gameId) async {
    if (!_supportsSync()) return;
    await _send({'type': 'paintball_sync', 'gameId': gameId});
  }
}

class NativeOnlinePaintballController extends ChangeNotifier {
  NativeOnlinePaintballController(this.api, {required this.username}) {
    _events = api.events.listen(_onEvent);
  }
  final NativeOnlinePaintball api;
  final String username;
  late final StreamSubscription<MineCordRecord> _events;
  PaintballInvitation? invitation;
  OnlinePaintballFrame? game;
  String? notice;
  bool busy = false;
  bool connected = true;
  bool _disposed = false;
  Timer? _expiry;

  bool get hasIncomingInvite => invitation?.incoming ?? false;

  void _offer(PaintballInvitation next) {
    invitation = next;
    _expiry?.cancel();
    _expiry = Timer(const Duration(seconds: 60), () {
      if (_disposed || invitation?.id != next.id) return;
      invitation = null;
      notice = 'Paintball invitation expired.';
      notifyListeners();
    });
  }

  void _apply(OnlinePaintballFrame state) {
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
        final next = PaintballInvitation.parse(frame, incoming: true);
        if (next == null || next.friend == username) return;
        _offer(next);
        notice = null;
      case 'game_state' when matches:
        final state = OnlinePaintballFrame.parse(frame, username);
        if (state == null) return;
        _apply(state);
      case 'game_invite_declined'
          when invitation != null && frame['inviteId'] == invitation?.id:
        invitation = null;
        _expiry?.cancel();
        notice = 'Paintball invitation closed.';
      case 'game_leave' when matches:
        _end('The other player left the match.');
      case 'paintball_unavailable' when matches:
        _end('This Paintball match is no longer available.');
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

  Future<void> controls(PaintballInput input) async {
    final current = game;
    if (_disposed ||
        busy ||
        !connected ||
        current == null ||
        current.finished ||
        !current.you.alive ||
        !input.angle.isFinite)
      return;
    try {
      await api.controls(current.gameId, input);
    } catch (_) {
      if (!_disposed && identical(game, current)) {
        connected = false;
        notice = 'Input was not sent. Waiting for a fresh arena.';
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
