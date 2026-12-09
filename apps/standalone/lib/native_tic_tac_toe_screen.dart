import 'package:flutter/material.dart';

import 'native_tic_tac_toe.dart';

class NativeTicTacToeScreen extends StatefulWidget {
  const NativeTicTacToeScreen({super.key});

  @override
  State<NativeTicTacToeScreen> createState() => _NativeTicTacToeScreenState();
}

class _NativeTicTacToeScreenState extends State<NativeTicTacToeScreen> {
  final _game = NativeTicTacToe();

  String _label(TicTacToeMark mark) => mark.name.toUpperCase();

  @override
  Widget build(BuildContext context) {
    final status = switch ((_game.winner, _game.drawn)) {
      (final winner?, _) => '${_label(winner)} wins!',
      (null, true) => 'Draw!',
      (null, false) => '${_label(_game.turn)} to play',
    };
    return Scaffold(
      appBar: AppBar(title: const Text('Tic-tac-toe')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text(
              'Local two-player • Share this device',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 12),
            Semantics(
              liveRegion: true,
              child: Text(status, textAlign: TextAlign.center),
            ),
            Text(
              'X: ${_game.xWins}  ·  O: ${_game.oWins}  ·  Draws: ${_game.draws}',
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
                          for (var column = 0; column < 3; column++)
                            Expanded(child: _cell(row, column)),
                        ],
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Center(
              child: FilledButton(
                onPressed: _game.finished ? () => setState(_game.replay) : null,
                child: const Text('Play again'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _cell(int row, int column) {
    final index = row * 3 + column;
    final mark = _game.markAt(index);
    final value = mark == null ? 'empty' : _label(mark);
    return Padding(
      padding: const EdgeInsets.all(3),
      child: SizedBox(
        height: 56,
        child: OutlinedButton(
          key: ValueKey('tic-tac-toe-cell-$index'),
          onPressed: mark != null || _game.finished
              ? null
              : () => setState(() => _game.play(index)),
          child: Semantics(
            label: 'Row ${row + 1}, column ${column + 1}: $value',
            excludeSemantics: true,
            child: Text(mark == null ? '–' : value),
          ),
        ),
      ),
    );
  }
}
