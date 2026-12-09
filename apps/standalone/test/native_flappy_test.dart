import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_flappy.dart';

import 'widget_test.dart' show FixtureApi, signIn;

void main() {
  test(
    'uses the game defaults, scores each passed pipe once, and stops on impact',
    () {
      final game = NativeFlappy(nextDouble: () => 0.5);
      game.flap();
      game.tick();
      expect(game.y, 292.5);
      expect(game.frame, 1);
      game.pause();
      game.tick();
      expect(game.y, 292.5);
      game.resume();
      game.y = 260;
      game.velocity = 0;
      game.frame = 119;
      game.tick();
      expect(game.pipes.single.top, 225);
      expect(game.pipes.single.x, 397);
      game.pipes
        ..clear()
        ..add(FlappyPipe(21, 225));
      game.tick();
      game.tick();
      expect(game.score, 1);
      game.pipes
        ..clear()
        ..add(FlappyPipe(79, 270));
      game.tick();
      expect(game.phase, FlappyPhase.over);
      final stopped = game.frame;
      game.tick();
      expect(game.frame, stopped);
      game.flap();
      expect(game.score, 0);
      expect(game.pipes, isEmpty);
      expect(game.phase, FlappyPhase.playing);
    },
  );

  testWidgets(
    'opens solo Flappy from the desktop directory and uses keyboard and touch',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(1100, 780));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await signIn(tester, FixtureApi());
      final entry = find.text('Flappy (solo)');
      await tester.ensureVisible(entry);
      await tester.tap(entry);
      await tester.pumpAndSettle();
      expect(find.text('Flappy'), findsOneWidget);
      expect(find.text('Press Space or tap to flap'), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.space);
      await tester.pump();
      expect(find.text('Pause'), findsOneWidget);
      await tester.tap(find.byKey(const Key('flappy-board')));
      await tester.pump(NativeFlappy.step);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pump();
      expect(find.text('Paused'), findsOneWidget);
      await tester.pump(const Duration(seconds: 3));
      expect(find.text('Paused'), findsOneWidget);
      await tester.tap(find.text('Resume'));
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      expect(find.text('Paused'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(find.text('Paused'), findsOneWidget);
      await tester.tap(find.text('Resume'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 3));
      expect(find.text('Game over'), findsOneWidget);
      await tester.tap(find.text('Try again'));
      await tester.pump();
      expect(find.text('Pause'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
    variant: const TargetPlatformVariant({TargetPlatform.windows}),
  );
}
