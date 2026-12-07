import 'dart:async';

import 'package:flutter/material.dart';

import 'minecord_api.dart';
import 'native_multiplayer.dart';

final class NativeMultiplayerController extends ChangeNotifier {
  NativeMultiplayerController(this.api, {required this.username}) {
    _events = api.events.listen(_onEvent);
  }
  final NativeMultiplayer api;
  final String username;
  late final StreamSubscription<MineCordRecord> _events;
  ChessInvite? invite;
  ChessSnapshot? game;
  String? notice;
  bool busy = false;
  bool _disposed = false;
  Timer? _expiry;

  bool get hasIncomingInvite => invite?.incoming ?? false;

  void _offer(ChessInvite invitation) {
    invite = invitation;
    _expiry?.cancel();
    _expiry = Timer(const Duration(seconds: 60), () {
      if (_disposed || invite?.id != invitation.id) return;
      invite = null;
      notice = 'The chess invitation expired.';
      notifyListeners();
    });
  }

  void _onEvent(MineCordRecord frame) {
    if (_disposed) return;
    final gameId = frame['gameId'];
    final matchingGame =
        gameId is String &&
        (gameId == invite?.gameId || gameId == game?.gameId);
    if (frame['type'] == 'game_invite' &&
        !busy &&
        game == null &&
        invite == null) {
      final next = ChessInvite.fromFrame(frame, incoming: true);
      if (next == null || next.peer == username) return;
      _offer(next);
      notice = null;
    } else if (frame['type'] == 'game_state' && matchingGame) {
      final next = ChessSnapshot.fromFrame(frame);
      if (next == null) return;
      game = next;
      invite = null;
      notice = null;
      _expiry?.cancel();
    } else if (frame['type'] == 'game_invite_declined' &&
        invite != null &&
        frame['inviteId'] == invite!.id) {
      invite = null;
      _expiry?.cancel();
      notice = 'The chess invitation was closed.';
    } else if (frame['type'] == 'game_leave' && matchingGame) {
      game = null;
      invite = null;
      _expiry?.cancel();
      notice = 'The other player left the chess match.';
    } else if (frame['type'] == 'chat_transport_reconnected' &&
        game != null &&
        !game!.finished) {
      notice =
          'Reconnected. The board shows the last confirmed position; the server still checks your move.';
    } else if (frame['type'] == 'call_transport_disconnected' &&
        game != null &&
        !game!.finished) {
      notice = 'Connection lost. Showing the last confirmed position.';
    } else {
      return;
    }
    notifyListeners();
  }

  Future<void> _run(Future<void> Function() operation) async {
    if (busy || _disposed) return;
    busy = true;
    notice = null;
    notifyListeners();
    try {
      await operation();
    } on MineCordException catch (error) {
      if (!_disposed) notice = error.message;
    } catch (_) {
      if (!_disposed)
        notice = 'Could not confirm this game action. It was not retried.';
    } finally {
      if (!_disposed) {
        busy = false;
        notifyListeners();
      }
    }
  }

  Future<void> inviteFriend(String username) => _run(() async {
    if (invite != null || game != null) return;
    final response = await api.invite(username);
    if (!_disposed) _offer(response);
  });

  Future<void> accept() => _run(() async {
    final selected = invite;
    if (selected == null || !selected.incoming) return;
    final response = await api.accept(selected);
    if (!_disposed && invite?.id == selected.id) {
      game = response;
      invite = null;
      _expiry?.cancel();
    }
  });

  Future<void> decline() => _run(() async {
    final selected = invite;
    if (selected == null) return;
    await api.decline(selected);
    if (!_disposed && invite?.id == selected.id) {
      invite = null;
      _expiry?.cancel();
    }
  });

  Future<void> action(MineCordRecord request) => _run(() async {
    final current = game;
    if (current == null || current.finished) return;
    final response = await api.action(current.gameId, username, request);
    // Authenticated state events normally update first; preserve any newer
    // authoritative snapshot, or a leave event that already closed the match.
    if (!_disposed && identical(game, current)) game = response;
  });

  Future<void> leave() => _run(() async {
    final current = game;
    if (current == null) return;
    if (!current.finished) {
      // The server has no leave receipt. The UI leaves locally even when
      // offline, without implying the other player was notified.
      try {
        await api.leave(current.gameId);
      } on MineCordException {
        if (!_disposed) notice = 'Left locally. The server was not reachable.';
      }
    }
    if (!_disposed && game?.gameId == current.gameId) game = null;
  });

  @override
  void dispose() {
    _disposed = true;
    _expiry?.cancel();
    unawaited(_events.cancel());
    super.dispose();
  }
}

class NativeMultiplayerScreen extends StatefulWidget {
  const NativeMultiplayerScreen({super.key, required this.controller});
  final NativeMultiplayerController controller;

  @override
  State<NativeMultiplayerScreen> createState() =>
      _NativeMultiplayerScreenState();
}

class _NativeMultiplayerScreenState extends State<NativeMultiplayerScreen> {
  static const _pieces = {
    'wk': '♔',
    'wq': '♕',
    'wr': '♖',
    'wb': '♗',
    'wn': '♘',
    'wp': '♙',
    'bk': '♚',
    'bq': '♛',
    'br': '♜',
    'bb': '♝',
    'bn': '♞',
    'bp': '♟',
  };
  static const _names = {
    'k': 'king',
    'q': 'queen',
    'r': 'rook',
    'b': 'bishop',
    'n': 'knight',
    'p': 'pawn',
  };
  ChessSquare? _selected;
  ChessSnapshot? _selectionSnapshot;
  late Future<List<MineCordRecord>> _friends = widget.controller.api
      .fetchFriends();

  Future<void> _pick(ChessSnapshot game, ChessSquare square) async {
    final ctrl = widget.controller;
    if (!identical(ctrl.game, game) || ctrl.busy || !game.yourTurn) return;
    if (game.owns(square)) {
      setState(() {
        _selectionSnapshot = game;
        _selected = square;
      });
      return;
    }
    final from = identical(_selectionSnapshot, game) ? _selected : null;
    if (from == null || !game.owns(from)) return;
    String? promotion;
    if (game.pieceAt(from)?.endsWith('p') == true &&
        (square.row == 0 || square.row == 7)) {
      promotion = await showDialog<String>(
        context: context,
        builder: (context) => SimpleDialog(
          title: const Text('Promote pawn'),
          children: [
            for (final piece in ['q', 'r', 'b', 'n'])
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, piece),
                child: Text(_names[piece]!),
              ),
          ],
        ),
      );
      if (!mounted || promotion == null || ctrl.game != game) return;
    }
    setState(() => _selected = null);
    await ctrl.action(
      NativeMultiplayer.move(from, square, promotion: promotion),
    );
  }

  Future<void> _resign() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Resign this match?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Keep playing'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Resign'),
          ),
        ],
      ),
    );
    if (mounted && confirm == true)
      await widget.controller.action({'type': 'resign'});
  }

  Widget _board(ChessSnapshot game) {
    final ctrl = widget.controller;
    final selected = identical(_selectionSnapshot, game) && game.yourTurn
        ? _selected
        : null;
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 528),
      child: AspectRatio(
        aspectRatio: 1,
        child: LayoutBuilder(
          builder: (context, constraints) => Column(
            children: List.generate(
              8,
              (row) => Expanded(
                child: Row(
                  children: List.generate(8, (col) {
                    final square = game.squareAt(row * 8 + col);
                    final piece = game.pieceAt(square);
                    final squareName = chessSquareName(square);
                    final lastMove = game.lastMove;
                    final wasMoved =
                        square == lastMove?.from || square == lastMove?.to;
                    final moveLabel = square == lastMove?.from
                        ? ', last move origin'
                        : square == lastMove?.to
                        ? ', last move destination'
                        : '';
                    final label = piece == null
                        ? 'empty'
                        : '${piece[0] == 'w' ? 'White' : 'Black'} ${_names[piece[1]]}';
                    final color = (square.row + square.col).isEven
                        ? const Color(0xfff0dcc0)
                        : const Color(0xff997257);
                    return Expanded(
                      child: Material(
                        color: selected == square
                            ? const Color(0xffeec85b)
                            : wasMoved
                            ? const Color(0xff80a577)
                            : color,
                        child: Semantics(
                          label: '$squareName, $label$moveLabel',
                          selected: selected == square,
                          button: true,
                          child: InkWell(
                            key: ValueKey('chess-$squareName'),
                            onTap: !game.yourTurn || ctrl.busy
                                ? null
                                : () => unawaited(_pick(game, square)),
                            child: Center(
                              child: ExcludeSemantics(
                                child: Text(
                                  _pieces[piece] ?? '',
                                  style: TextStyle(
                                    fontSize: constraints.maxWidth / 13,
                                    color: piece?.startsWith('w') == true
                                        ? Colors.white
                                        : const Color(0xff201711),
                                    shadows: piece?.startsWith('w') == true
                                        ? const [
                                            Shadow(
                                              color: Colors.black,
                                              blurRadius: 2,
                                            ),
                                          ]
                                        : null,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    );
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final ctrl = widget.controller;
      final game = ctrl.game, invite = ctrl.invite;
      return Scaffold(
        appBar: AppBar(title: const Text('Multiplayer Chess')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              if (ctrl.busy) const LinearProgressIndicator(),
              if (ctrl.notice case final notice?)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Semantics(liveRegion: true, child: Text(notice)),
                ),
              if (game != null) ...[
                Text(
                  game.finished
                      ? '${game.winner == 'draw'
                            ? 'Draw'
                            : game.winner == game.color
                            ? 'You won'
                            : 'Match ended'}${game.reason == null ? '' : ' · ${game.reason}'}'
                      : '${game.yourTurn ? 'Your turn' : 'Opponent’s turn'} · You play ${game.color}',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 8),
                if (game.clock case final clock?)
                  _ChessClockLabel(clock: clock),
                Center(child: _board(game)),
                if (game.history.isNotEmpty)
                  ExpansionTile(
                    title: Text('Last move: ${game.lastMove!.label}'),
                    subtitle: const Text('Recent moves'),
                    children: [
                      for (final move in game.history.reversed)
                        ListTile(
                          dense: true,
                          title: Text(
                            '${(move.ply + 1) ~/ 2}. ${move.ply.isOdd ? 'White' : 'Black'} · ${move.label}',
                          ),
                        ),
                    ],
                  ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 12,
                  children: [
                    if (!game.finished) ...[
                      TextButton(
                        onPressed: ctrl.busy ? null : _resign,
                        child: const Text('Resign'),
                      ),
                      TextButton(
                        onPressed: ctrl.busy
                            ? null
                            : () => unawaited(
                                ctrl.action({'type': 'claim_draw'}),
                              ),
                        child: const Text('Claim draw'),
                      ),
                    ],
                    TextButton(
                      onPressed: ctrl.busy ? null : ctrl.leave,
                      child: Text(game.finished ? 'Done' : 'Leave match'),
                    ),
                  ],
                ),
              ] else if (invite != null) ...[
                Text(
                  invite.incoming
                      ? '${invite.peer} invited you to chess.'
                      : 'Waiting for ${invite.peer} to accept.',
                ),
                Wrap(
                  spacing: 12,
                  children: [
                    if (invite.incoming)
                      FilledButton(
                        onPressed: ctrl.busy ? null : ctrl.accept,
                        child: const Text('Accept chess invite'),
                      ),
                    TextButton(
                      onPressed: ctrl.busy ? null : ctrl.decline,
                      child: Text(
                        invite.incoming ? 'Decline' : 'Cancel invite',
                      ),
                    ),
                  ],
                ),
              ] else ...[
                const Text(
                  'Invite an online MineCord friend. Moves are checked by the server.',
                ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    onPressed: ctrl.busy
                        ? null
                        : () => setState(
                            () => _friends = ctrl.api.fetchFriends(),
                          ),
                    child: const Text('Refresh friends'),
                  ),
                ),
                FutureBuilder<List<MineCordRecord>>(
                  future: _friends,
                  builder: (context, snapshot) {
                    if (snapshot.hasError)
                      return const Text(
                        'Could not load friends. Refresh to try again.',
                      );
                    if (!snapshot.hasData)
                      return const LinearProgressIndicator();
                    final friends = snapshot.requireData
                        .where(
                          (friend) =>
                              friend['isFriend'] == true &&
                              friend['username'] is String,
                        )
                        .toList();
                    if (friends.isEmpty)
                      return const Text(
                        'Add a MineCord friend to invite them to chess.',
                      );
                    return Column(
                      children: [
                        for (final friend in friends)
                          ListTile(
                            title: Text(
                              friend['displayName'] as String? ??
                                  friend['username'] as String,
                            ),
                            trailing: TextButton(
                              onPressed: ctrl.busy
                                  ? null
                                  : () => unawaited(
                                      ctrl.inviteFriend(
                                        friend['username'] as String,
                                      ),
                                    ),
                              child: const Text('Invite'),
                            ),
                          ),
                      ],
                    );
                  },
                ),
              ],
            ],
          ),
        ),
      );
    },
  );
}

class _ChessClockLabel extends StatefulWidget {
  const _ChessClockLabel({required this.clock});
  final ChessClock clock;

  @override
  State<_ChessClockLabel> createState() => _ChessClockLabelState();
}

class _ChessClockLabelState extends State<_ChessClockLabel> {
  Timer? _tick;
  int _now = DateTime.now().millisecondsSinceEpoch;

  void _schedule() {
    _tick?.cancel();
    _now = DateTime.now().millisecondsSinceEpoch;
    final active = widget.clock.active;
    if (active == null ||
        !TickerMode.valuesOf(context).enabled ||
        widget.clock.remaining(active, _now) == 0)
      return;
    _tick = Timer.periodic(const Duration(seconds: 1), (timer) {
      setState(() => _now = DateTime.now().millisecondsSinceEpoch);
      if (widget.clock.remaining(active, _now) == 0) timer.cancel();
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _schedule();
  }

  @override
  void didUpdateWidget(covariant _ChessClockLabel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.clock, widget.clock)) _schedule();
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    String time(String color) {
      final seconds = widget.clock.remaining(color, _now);
      return '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text('White ${time('w')}   ·   Black ${time('b')}'),
    );
  }
}
