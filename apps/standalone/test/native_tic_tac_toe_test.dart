import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_tic_tac_toe.dart';

import 'widget_test.dart' show FixtureApi, signIn;

void main() {
  test('all eight winning lines terminate the game exactly once', () {
    for (final line in [
      [0, 1, 2],
      [3, 4, 5],
      [6, 7, 8],
      [0, 3, 6],
      [1, 4, 7],
      [2, 5, 8],
      [0, 4, 8],
      [2, 4, 6],
    ]) {
      final game = NativeTicTacToe();
      final opposition = List.generate(
        9,
        (i) => i,
      ).where((i) => !line.contains(i)).toList();
      expect(game.play(-1), isFalse);
      expect(game.play(9), isFalse);
      expect(game.play(line[0]), isTrue);
      expect(game.play(line[0]), isFalse);
      expect(game.turn, TicTacToeMark.o);
      for (final i in [opposition[0], line[1], opposition[1], line[2]]) {
        expect(game.play(i), isTrue);
      }
      expect(game.winner, TicTacToeMark.x);
      expect(game.drawn, isFalse);
      expect(game.play(opposition[2]), isFalse);
      expect(game.xWins, 1);
    }
  });

  testWidgets(
    'native menu opens the game; keyboard, win, draw and replay work',
    (tester) async {
      await signIn(tester, FixtureApi());
      final entry = find.text('Tic-tac-toe (local two-player)');
      await tester.scrollUntilVisible(entry, 100);
      await tester.tap(entry);
      await tester.pumpAndSettle();
      expect(find.text('Local two-player • Share this device'), findsOneWidget);
      final semantics = tester.ensureSemantics();

      Finder cell(int i) => find.byKey(ValueKey('tic-tac-toe-cell-$i'));
      Future<void> tap(int i) async {
        await tester.tap(cell(i));
        await tester.pumpAndSettle();
      }

      Future<void> replay() async {
        await tester.tap(find.text('Play again'));
        await tester.pumpAndSettle();
        expect(find.text('X to play'), findsOneWidget);
      }

      expect(find.bySemanticsLabel('Row 1, column 1: empty'), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('Row 1, column 1: X'), findsOneWidget);

      for (final i in [3, 1, 4, 8, 5]) {
        await tap(i);
      }
      expect(find.text('O wins!'), findsOneWidget);
      expect(find.text('X: 0  ·  O: 1  ·  Draws: 0'), findsOneWidget);
      expect(tester.widget<OutlinedButton>(cell(2)).onPressed, isNull);

      await replay();
      for (final i in [0, 1, 2, 4, 3, 5, 7, 6, 8]) {
        await tap(i);
      }
      expect(find.text('Draw!'), findsOneWidget);
      expect(find.text('X: 0  ·  O: 1  ·  Draws: 1'), findsOneWidget);
      await replay();
      expect(find.text('X: 0  ·  O: 1  ·  Draws: 1'), findsOneWidget);
      semantics.dispose();
    },
  );
}
