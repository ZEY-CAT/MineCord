import 'dart:async';
import 'package:flutter/foundation.dart';
import 'minecord_api.dart';

typedef OnlineTicTacToeExchange =
    Future<MineCordRecord> Function(
      MineCordRecord request,
      bool Function(MineCordRecord) matches,
    );

class TicTacToeInvitation {
  const TicTacToeInvitation(this.id, this.gameId, this.friend, this.incoming);
  final String id, gameId, friend;
  final bool incoming;

  static TicTacToeInvitation? parse(
    MineCordRecord frame, {
    required bool incoming,
  }) {
    final type = incoming ? 'game_invite' : 'game_invite_sent';
    if (frame['type'] != type ||
        (incoming && frame['gameType'] != 'tic_tac_toe') ||
        (!incoming &&
            frame['gameType'] != null &&
            frame['gameType'] != 'tic_tac_toe') ||
        frame['inviteId'] is! String ||
        frame['gameId'] is! String ||
        frame[incoming ? 'from' : 'opponent'] is! String)
      return null;
    final id = frame['inviteId'] as String;
    final gameId = frame['gameId'] as String;
    final friend = frame[incoming ? 'from' : 'opponent'] as String;
    return id.isEmpty || gameId.isEmpty || friend.isEmpty
        ? null
        : TicTacToeInvitation(id, gameId, friend, incoming);
  }
}

class OnlineTicTacToeFrame {
  OnlineTicTacToeFrame({
    required this.gameId,
    required this.mark,
    required this.turn,
    required this.round,
    required this.revision,
    required this.board,
    required this.winner,
    required this.finished,
    required this.requestedRematch,
    required this.opponentRequestedRematch,
    required this.xWins,
    required this.oWins,
    required this.draws,
  });

  final String gameId, mark, turn;
  final int round, revision, xWins, oWins, draws;
  final List<String?> board;
  final String? winner;
  final bool finished, requestedRematch, opponentRequestedRematch;

  static OnlineTicTacToeFrame? parse(MineCordRecord event, String username) {
    if (event['type'] != 'game_state' || event['gameType'] != 'tic_tac_toe')
      return null;
    final id = event['gameId'],
        state = event['state'],
        mark = event['yourColor'];
    final data = event['gameData'],
        winner = event['winner'],
        players = event['players'];
    if (id is! String ||
        id.isEmpty ||
        (state != 'playing' && state != 'finished') ||
        (mark != 'x' && mark != 'o') ||
        data is! MineCordRecord ||
        players is! List ||
        players.length != 2)
      return null;
    final own = players.whereType<MineCordRecord>().where(
      (p) => p['username'] == username && p['color'] == mark,
    );
    if (own.length != 1 ||
        (winner != null &&
            !players.whereType<MineCordRecord>().any(
              (p) => p['username'] == winner,
            )))
      return null;
    final cells = data['board'],
        round = data['round'],
        rev = data['revision'],
        turn = data['turn'],
        rematch = data['rematch'],
        scores = data['scores'];
    if (cells is! List ||
        cells.length != 9 ||
        cells.any((c) => c != null && c != 'x' && c != 'o') ||
        round is! int ||
        round < 1 ||
        rev is! int ||
        rev < 0 ||
        (turn != 'x' && turn != 'o') ||
        rematch is! List ||
        rematch.any((c) => c != 'x' && c != 'o') ||
        scores is! MineCordRecord ||
        [
          'x',
          'o',
          'draws',
        ].any((k) => scores[k] is! int || (scores[k] as int) < 0))
      return null;
    return OnlineTicTacToeFrame(
      gameId: id,
      mark: mark as String,
      turn: turn as String,
      round: round,
      revision: rev,
      board: List<String?>.unmodifiable(cells),
      winner: winner as String?,
      finished: state == 'finished',
      requestedRematch: rematch.contains(mark),
      opponentRequestedRematch: rematch.any((c) => c != mark),
      xWins: scores['x'] as int,
      oWins: scores['o'] as int,
      draws: scores['draws'] as int,
    );
  }
}

class NativeOnlineTicTacToe {
  const NativeOnlineTicTacToe({
    required this.events,
    required this.fetchFriends,
    required OnlineTicTacToeExchange exchange,
    required Future<void> Function(MineCordRecord) send,
    required bool Function() supportsSync,
  }) : _exchange = exchange,
       _send = send,
       _supportsSync = supportsSync;

  final Stream<MineCordRecord> events;
  final Future<List<MineCordRecord>> Function() fetchFriends;
  final OnlineTicTacToeExchange _exchange;
  final Future<void> Function(MineCordRecord) _send;
  final bool Function() _supportsSync;

  Future<TicTacToeInvitation> invite(String username) async {
    final response = await _exchange(
      {'type': 'game_invite', 'gameType': 'tic_tac_toe', 'opponent': username},
      (frame) =>
          frame['opponent'] == username &&
          TicTacToeInvitation.parse(frame, incoming: false) != null,
    );
    return TicTacToeInvitation.parse(response, incoming: false)!;
  }

  Future<void> decline(TicTacToeInvitation invitation) async {
    await _exchange(
      {'type': 'game_decline', 'inviteId': invitation.id},
      (frame) =>
          frame['type'] == 'game_invite_declined' &&
          frame['inviteId'] == invitation.id,
    );
  }

  Future<OnlineTicTacToeFrame> accept(
    TicTacToeInvitation invitation,
    String username,
  ) async {
    final response = await _exchange(
      {'type': 'game_accept', 'inviteId': invitation.id},
      (frame) =>
          frame['gameId'] == invitation.gameId &&
          OnlineTicTacToeFrame.parse(frame, username) != null,
    );
    return OnlineTicTacToeFrame.parse(response, username)!;
  }

  bool get available => _supportsSync();

  Future<void> action(OnlineTicTacToeFrame board, int? cell) async {
    await _exchange(
      {
        'type': 'game_action',
        'gameId': board.gameId,
        'action': {
          'type': cell == null ? 'rematch' : 'move',
          'round': board.round,
          'revision': board.revision,
          if (cell != null) 'cell': cell,
        },
      },
      (frame) {
        if (frame['gameId'] != board.gameId ||
            frame['gameType'] != 'tic_tac_toe' ||
            frame['type'] != 'game_state' ||
            frame['gameData'] is! MineCordRecord)
          return false;
        final data = frame['gameData'] as MineCordRecord;
        if (cell != null) {
          final cells = data['board'];
          return data['round'] == board.round &&
              data['revision'] == board.revision + 1 &&
              cells is List &&
              cells.length == 9 &&
              cells[cell] == board.mark;
        }
        final rematch = data['rematch'];
        return data['round'] == board.round + 1 ||
            (data['round'] == board.round &&
                rematch is List &&
                rematch.contains(board.mark));
      },
    );
  }

  Future<void> leave(String gameId) =>
      _send({'type': 'game_leave', 'gameId': gameId});

  Future<void> sync(String gameId) async {
    if (!_supportsSync()) return;
    await _send({'type': 'tic_tac_toe_sync', 'gameId': gameId});
  }
}

class NativeOnlineTicTacToeController extends ChangeNotifier {
  NativeOnlineTicTacToeController(this.api, {required this.username}) {
    _events = api.events.listen(_onEvent);
  }
  final NativeOnlineTicTacToe api;
  final String username;
  late final StreamSubscription<MineCordRecord> _events;
  TicTacToeInvitation? invitation;
  OnlineTicTacToeFrame? game;
  String? notice;
  bool busy = false;
  bool connected = true;
  bool opponentOnline = true;
  bool _disposed = false;
  Timer? _expiry;

  bool get hasIncomingInvite => invitation?.incoming ?? false;

  void _offer(TicTacToeInvitation next) {
    invitation = next;
    _expiry?.cancel();
    _expiry = Timer(const Duration(seconds: 60), () {
      if (_disposed || invitation?.id != next.id) return;
      invitation = null;
      notice = 'Tic-tac-toe invitation expired.';
      notifyListeners();
    });
  }

  void _apply(OnlineTicTacToeFrame state) {
    final current = game;
    if (current != null &&
        current.gameId == state.gameId &&
        (current.round > state.round ||
            (current.round == state.round &&
                current.revision > state.revision)))
      return;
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
      case 'tic_tac_toe_transport_ready':
        if (game != null && !connected) {
          unawaited(api.sync(game!.gameId).catchError((Object _) {}));
        } else {
          connected = true;
        }
      case 'game_invite' when invitation == null && game == null && !busy:
        final next = TicTacToeInvitation.parse(frame, incoming: true);
        if (next == null || next.friend == username) return;
        _offer(next);
        notice = null;
      case 'game_state' when matches:
        final state = OnlineTicTacToeFrame.parse(frame, username);
        if (state == null) return;
        _apply(state);
      case 'game_invite_declined'
          when invitation != null && frame['inviteId'] == invitation?.id:
        invitation = null;
        _expiry?.cancel();
        notice = 'Tic-tac-toe invitation closed.';
      case 'tic_tac_toe_peer_connection' when matches:
        opponentOnline = frame['connected'] == true;
      case 'game_leave' when matches:
        _end('The other player left the match.');
      case 'tic_tac_toe_unavailable' when matches:
        _end('This Tic-tac-toe match is no longer available.');
      case 'call_transport_disconnected':
        connected = false;
        if (game != null)
          notice = 'Connection lost. Waiting for a fresh board.';
      default:
        return;
    }
    notifyListeners();
  }

  void _end(String? message) {
    game = null;
    opponentOnline = true;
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

  Future<void> move(int cell) => _run(() async {
    final current = game;
    if (!connected ||
        !opponentOnline ||
        current == null ||
        current.finished ||
        current.turn != current.mark ||
        cell < 0 ||
        cell > 8 ||
        current.board[cell] != null)
      return;
    await api.action(current, cell);
  });

  Future<void> rematch() => _run(() async {
    final current = game;
    if (!connected ||
        !opponentOnline ||
        current == null ||
        !current.finished ||
        current.requestedRematch)
      return;
    await api.action(current, null);
  });

  Future<void> leave() => _run(() async {
    final current = game;
    if (current == null) return;
    try {
      await api.leave(current.gameId);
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
