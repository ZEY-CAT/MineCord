import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_snake.dart';
import 'package:minecord_standalone/native_snake_screen.dart';

class _FoodSlots implements Random {
  _FoodSlots(this.slots);

  final List<int> slots;
  var _index = 0;

  @override
  int nextInt(int max) {
    final next = slots[_index++];
    expect(next, inInclusiveRange(0, max - 1));
    return next;
  }

  @override
  bool nextBool() => throw UnsupportedError('unexpected nextBool');

  @override
  double nextDouble() => throw UnsupportedError('unexpected nextDouble');
}

void main() {
  test(
    'solo web defaults, one turn per tick, no reverse, and paused wall play',
    () {
      final game = NativeSnake();
      expect(game.boardSize, 20);
      expect(NativeSnake.tickLength, const Duration(milliseconds: 100));
      expect(game.body.single, (x: 10, y: 10));
      expect(game.food, (x: 15, y: 15));
      expect(game.start(), isTrue);
      expect(game.steer(SnakeDirection.left), isFalse);
      expect(game.steer(SnakeDirection.up), isTrue);
      expect(game.steer(SnakeDirection.left), isFalse);
      game.tick();
      expect(game.body.single, (x: 10, y: 9));
      game.pause();
      expect(game.phase, SnakePhase.paused);
      expect(game.steer(SnakeDirection.left), isFalse);
      game.tick();
      expect(game.body.single, (x: 10, y: 9));
      game.resume();
      for (var i = 0; i < 10; i++) {
        game.tick();
      }
      expect(game.body.single, (x: 10, y: 0));
      expect(game.phase, SnakePhase.gameOver);
    },
  );

  test('food cannot spawn on the corner while interior spaces are free', () {
    final game = NativeSnake(random: _FoodSlots([0]));
    game.start();
    for (var i = 0; i < 5; i++) {
      game.tick();
    }
    expect(game.steer(SnakeDirection.down), isTrue);
    for (var i = 0; i < 5; i++) {
      game.tick();
    }
    expect(game.score, 1);
    expect(game.food, (x: 1, y: 1));
    expect(game.phase, SnakePhase.playing);
  });

  test('eating grows the snake and the final free square ends with a win', () {
    final game = NativeSnake(boardSize: 2, random: _FoodSlots([2, 2, 0, 0, 2]));
    game.start(SnakeDirection.left);
    game.tick();
    expect(game.score, 1);
    expect(game.body.length, 2);
    expect(game.food, (x: 0, y: 0));
    game.steer(SnakeDirection.up);
    game.tick();
    game.steer(SnakeDirection.right);
    game.tick();
    expect(game.phase, SnakePhase.won);
    expect(game.food, isNull);
    expect(game.score, 3);
    expect(game.body.toSet().length, 4);
    expect(game.start(), isTrue);
    expect(game.score, 0);
    expect(game.best, 3);
  });

  test('a valid turn into the present tail ends the game like web Snake', () {
    final game = NativeSnake(boardSize: 3, random: _FoodSlots([4, 4, 6, 5, 0]));
    game.start();
    game.tick();
    game.steer(SnakeDirection.down);
    game.tick();
    game.steer(SnakeDirection.left);
    game.tick();
    expect(game.body.last, (x: 1, y: 1));
    expect(game.steer(SnakeDirection.up), isTrue);
    game.tick();
    expect(game.phase, SnakePhase.gameOver);
    expect(game.score, 3);
  });

  testWidgets('native screen supports touch, Escape, and background pause', (
    tester,
  ) async {
    await tester.pumpWidget(const MaterialApp(home: NativeSnakeScreen()));
    expect(find.text('Solo game · No internet needed'), findsOneWidget);
    await tester.tap(find.byTooltip('Move up'));
    await tester.pump();
    expect(find.text('Pause'), findsOneWidget);

    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.text('Resume'), findsOneWidget);
    await tester.tap(find.text('Resume'));
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump(const Duration(seconds: 3));
    expect(find.text('Resume'), findsOneWidget);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(find.text('Resume'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
