import 'package:flutter/material.dart';

import 'native_online_tic_tac_toe.dart';

class NativeOnlineTicTacToeScreen extends StatelessWidget {
  const NativeOnlineTicTacToeScreen({super.key, required this.controller});

  final NativeOnlineTicTacToeController controller;

  Future<void> _chooseFriend(BuildContext context) async {
    try {
      final records = await controller.api.fetchFriends();
      if (!context.mounted) return;
      final users =
          records
              .where((record) => record['isFriend'] == true)
              .map((record) => record['username'])
              .whereType<String>()
              .where((name) => name.isNotEmpty && name != controller.username)
              .toSet()
              .toList()
            ..sort();
      final selected = await showDialog<String>(
        context: context,
        builder: (context) => SimpleDialog(
          title: const Text('Invite an online friend'),
          children: [
            if (users.isEmpty)
              const Padding(
                padding: EdgeInsets.all(16),
                child: Text('Add a friend before inviting them.'),
              ),
            for (final name in users)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, name),
                child: Text(name),
              ),
          ],
        ),
      );
      if (selected != null && context.mounted)
        await controller.invite(selected);
    } catch (_) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not load friends. Try again.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Tic-tac-toe online')),
    body: SafeArea(
      child: ListenableBuilder(
        listenable: controller,
        builder: (context, _) {
          final invitation = controller.invitation;
          final game = controller.game;
          final enabled =
              !controller.busy &&
              controller.connected &&
              controller.opponentOnline;
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text(
                'Play with a friend in the current standalone MineCord app.',
              ),
              if (controller.notice case final message?)
                Semantics(liveRegion: true, child: Text(message)),
              if (game != null) ...[
                if (!controller.opponentOnline)
                  Semantics(
                    liveRegion: true,
                    child: const Text(
                      'Your opponent disconnected. You can resume when they reconnect.',
                    ),
                  ),
                const SizedBox(height: 16),
                Semantics(
                  liveRegion: true,
                  child: Text(
                    game.finished
                        ? (game.winner == null
                              ? 'Draw!'
                              : '${game.winner} wins!')
                        : "${game.turn.toUpperCase()}'s turn",
                    textAlign: TextAlign.center,
                  ),
                ),
                Text(
                  'Round ${game.round} · You are ${game.mark.toUpperCase()}',
                  textAlign: TextAlign.center,
                ),
                Text(
                  'X: ${game.xWins} · O: ${game.oWins} · Draws: ${game.draws}',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 12),
                Center(
                  child: SizedBox(
                    width: 300,
                    child: Column(
                      children: [
                        for (var row = 0; row < 3; row++)
                          Row(
                            children: [
                              for (var col = 0; col < 3; col++)
                                _cell(game, row, col, enabled),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
                if (game.finished)
                  Center(
                    child: FilledButton(
                      onPressed: enabled && !game.requestedRematch
                          ? controller.rematch
                          : null,
                      child: Text(
                        game.requestedRematch
                            ? 'Waiting for rematch'
                            : game.opponentRequestedRematch
                            ? 'Accept rematch'
                            : 'Request rematch',
                      ),
                    ),
                  ),
                Center(
                  child: TextButton(
                    onPressed: controller.busy ? null : controller.leave,
                    child: const Text('Leave match'),
                  ),
                ),
              ] else if (invitation != null) ...[
                Text(
                  invitation.incoming
                      ? '${invitation.friend} invited you.'
                      : 'Waiting for ${invitation.friend} to accept.',
                ),
                if (invitation.incoming)
                  Center(
                    child: FilledButton(
                      onPressed: enabled ? controller.accept : null,
                      child: const Text('Accept invitation'),
                    ),
                  ),
                Center(
                  child: TextButton(
                    onPressed: enabled ? controller.decline : null,
                    child: Text(
                      invitation.incoming ? 'Decline' : 'Cancel invitation',
                    ),
                  ),
                ),
              ] else
                Center(
                  child: FilledButton(
                    onPressed: !controller.busy && controller.api.available
                        ? () => _chooseFriend(context)
                        : null,
                    child: const Text('Invite a friend'),
                  ),
                ),
              if (!controller.api.available)
                const Text(
                  'Online play needs a connected server that supports Tic-tac-toe. Local play is still available.',
                ),
            ],
          );
        },
      ),
    ),
  );

  Widget _cell(OnlineTicTacToeFrame game, int row, int col, bool enabled) {
    final index = row * 3 + col;
    final mark = game.board[index]?.toUpperCase();
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: SizedBox(
          height: 56,
          child: OutlinedButton(
            onPressed:
                enabled &&
                    !game.finished &&
                    game.turn == game.mark &&
                    mark == null
                ? () => controller.move(index)
                : null,
            child: Semantics(
              label: 'Row ${row + 1}, column ${col + 1}: ${mark ?? 'empty'}',
              excludeSemantics: true,
              child: Text(mark ?? '–'),
            ),
          ),
        ),
      ),
    );
  }
}
