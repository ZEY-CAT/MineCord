import 'dart:async';

import 'minecord_api.dart';

typedef ChessExchange =
    Future<MineCordRecord> Function(
      MineCordRecord request,
      bool Function(MineCordRecord) matches,
    );

final class ChessInvite {
  const ChessInvite(this.id, this.gameId, this.peer, {required this.incoming});
  final String id, gameId, peer;
  final bool incoming;

  static ChessInvite? fromFrame(
    MineCordRecord frame, {
    required bool incoming,
  }) {
    final id = frame['inviteId'], gameId = frame['gameId'];
    final peer = frame[incoming ? 'from' : 'opponent'];
    if (id is! String ||
        id.isEmpty ||
        gameId is! String ||
        gameId.isEmpty ||
        peer is! String ||
        peer.isEmpty ||
        (incoming && frame['gameType'] != 'chess')) {
      return null;
    }
    return ChessInvite(id, gameId, peer, incoming: incoming);
  }
}

typedef ChessSquare = ({int row, int col});

final class ChessSnapshot {
  const ChessSnapshot._(
    this.gameId,
    this.color,
    this.turn,
    this.board,
    this.finished,
    this.winner,
    this.reason,
    this.clock,
  );
  final String gameId, color, turn;
  final List<List<String?>> board;
  final bool finished;
  final String? winner, reason;
  final ChessClock? clock;
  bool get yourTurn => !finished && (color == 'white' ? 'w' : 'b') == turn;

  static final _piece = RegExp(r'^[wb][prnbqk]$');
  static ChessSnapshot? fromFrame(MineCordRecord frame) {
    if (frame['type'] != 'game_state' || frame['gameType'] != 'chess')
      return null;
    final gameId = frame['gameId'], color = frame['yourColor'];
    final state = frame['state'], data = frame['gameData'];
    if (gameId is! String ||
        gameId.isEmpty ||
        (color != 'white' && color != 'black') ||
        (state != 'playing' && state != 'finished') ||
        data is! MineCordRecord)
      return null;
    final board = data['board'], turn = data['currentTurn'];
    if (board is! List || board.length != 8 || (turn != 'w' && turn != 'b'))
      return null;
    final rows = <List<String?>>[];
    for (final row in board) {
      if (row is! List || row.length != 8) return null;
      final pieces = <String?>[];
      for (final piece in row) {
        if (piece != null && (piece is! String || !_piece.hasMatch(piece)))
          return null;
        pieces.add(piece as String?);
      }
      rows.add(List.unmodifiable(pieces));
    }
    final winner = frame['winner'], reason = frame['reason'];
    if (winner != null && !const {'white', 'black', 'draw'}.contains(winner))
      return null;
    return ChessSnapshot._(
      gameId,
      color as String,
      turn as String,
      List.unmodifiable(rows),
      state == 'finished',
      winner as String?,
      reason is String && reason.length <= 100 ? reason : null,
      ChessClock.fromData(data, turn, playing: state == 'playing'),
    );
  }

  ChessSquare squareAt(int index) => color == 'white'
      ? (row: index ~/ 8, col: index % 8)
      : (row: 7 - index ~/ 8, col: 7 - index % 8);
  String? pieceAt(ChessSquare square) => board[square.row][square.col];
  bool owns(ChessSquare square) =>
      pieceAt(square)?.startsWith(color[0]) ?? false;
}

final class ChessClock {
  const ChessClock._(this.white, this.black, this.active, this.anchor);
  final double white, black;
  final String? active;
  final int anchor;

  static ChessClock? fromData(
    MineCordRecord data,
    String turn, {
    required bool playing,
  }) {
    final white = data['whiteTime'], black = data['blackTime'];
    final anchor = data['lastMoveTime'];
    if (white is! num ||
        black is! num ||
        !white.isFinite ||
        !black.isFinite ||
        white < 0 ||
        black < 0 ||
        anchor is! int ||
        anchor < 0)
      return null;
    return ChessClock._(
      white.toDouble(),
      black.toDouble(),
      playing && data['timersRunning'] == true ? turn : null,
      anchor,
    );
  }

  int remaining(String color, int now) {
    final time = color == 'w' ? white : black;
    final elapsed = active == color && now > anchor ? (now - anchor) / 1000 : 0;
    final seconds = time - elapsed;
    return seconds <= 0 ? 0 : seconds.ceil();
  }
}

final class NativeMultiplayer {
  const NativeMultiplayer({
    required this.events,
    required this.fetchFriends,
    required ChessExchange exchange,
    required Future<void> Function(String) leave,
  }) : _exchange = exchange,
       _leave = leave;

  final Stream<MineCordRecord> events;
  final Future<List<MineCordRecord>> Function() fetchFriends;
  final ChessExchange _exchange;
  final Future<void> Function(String) _leave;

  Future<ChessInvite> invite(String opponent) async {
    final response = await _exchange(
      {'type': 'game_invite', 'gameType': 'chess', 'opponent': opponent},
      (frame) =>
          frame['type'] == 'game_invite_sent' &&
          frame['opponent'] == opponent &&
          ChessInvite.fromFrame(frame, incoming: false) != null,
    );
    return ChessInvite.fromFrame(response, incoming: false)!;
  }

  Future<ChessSnapshot> accept(ChessInvite invite) async {
    final response = await _exchange(
      {'type': 'game_accept', 'inviteId': invite.id},
      (frame) =>
          frame['gameId'] == invite.gameId &&
          ChessSnapshot.fromFrame(frame) != null,
    );
    return ChessSnapshot.fromFrame(response)!;
  }

  Future<void> decline(ChessInvite invite) async {
    await _exchange(
      {'type': 'game_decline', 'inviteId': invite.id},
      (frame) =>
          frame['type'] == 'game_invite_declined' &&
          frame['inviteId'] == invite.id,
    );
  }

  Future<ChessSnapshot> action(
    String gameId,
    String username,
    MineCordRecord action,
  ) async {
    final response = await _exchange(
      {'type': 'game_action', 'gameId': gameId, 'action': action},
      (frame) {
        if (frame['gameId'] != gameId || ChessSnapshot.fromFrame(frame) == null)
          return false;
        final last = frame['lastAction'];
        return (last is MineCordRecord &&
                last['by'] == username &&
                _sameAction(last['action'], action)) ||
            (last == null && frame['state'] == 'finished');
      },
    );
    return ChessSnapshot.fromFrame(response)!;
  }

  static bool _sameAction(Object? actual, MineCordRecord expected) {
    if (actual is! MineCordRecord || actual['type'] != expected['type'])
      return false;
    if (expected['type'] != 'move') return true;
    bool sameSquare(Object? a, Object? b) =>
        a is Map && b is Map && a['row'] == b['row'] && a['col'] == b['col'];
    return sameSquare(actual['from'], expected['from']) &&
        sameSquare(actual['to'], expected['to']) &&
        actual['promotion'] == expected['promotion'];
  }

  Future<void> leave(String gameId) => _leave(gameId);

  static MineCordRecord move(
    ChessSquare from,
    ChessSquare to, {
    String? promotion,
  }) => {
    'type': 'move',
    'from': {'row': from.row, 'col': from.col},
    'to': {'row': to.row, 'col': to.col},
    if (promotion != null) 'promotion': promotion,
  };
}
