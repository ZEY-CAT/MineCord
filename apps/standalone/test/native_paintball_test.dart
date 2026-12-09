import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_paintball.dart';

import 'widget_test.dart' show FixtureApi, signIn;

void main() {
  test(
    'locally tags each target once, respects cover, and ends with victory',
    () {
      final game = NativePaintball()..start();
      game.aimAt(game.targets.first.center);
      game.shoot();
      for (var i = 0; i < 5; i++) {
        game.tick({});
      }
      expect(game.score, 1);
      game.shoot();
      for (var i = 0; i < 5; i++) {
        game.tick({});
      }
      expect(game.score, 1);

      game.aimAt(game.targets[1].center);
      game.shoot();
      for (var i = 0; i < 20; i++) {
        game.tick({});
      }
      expect(game.score, 1, reason: 'cover stops the paintball');
      expect(game.shots, isEmpty);

      for (final target in game.targets.skip(1)) {
        game.player = target.center.translate(0, 40);
        game.aimAt(target.center);
        game.shoot();
        for (var i = 0; i < 6; i++) {
          game.tick({});
        }
      }
      expect(game.phase, PaintballPhase.won);
      expect(game.score, 6);
      expect(game.shots, isEmpty);
      game.start();
      expect(game.phase, PaintballPhase.playing);
      expect(game.score, 0);
      expect(game.targets.every((target) => !target.tagged), isTrue);
      expect(game.ammo, NativePaintball.maxAmmo);
    },
  );

  test(
    'movement cannot cross cover, and pausing stops reload and countdown',
    () {
      final game = NativePaintball()
        ..start()
        ..aimAt(const Offset(150, 100))
        ..shoot()
        ..reload();
      for (var i = 0; i < 14; i++) {
        game.tick({PaintballDirection.right});
      }
      expect(game.player.dx, lessThan(230 - NativePaintball.playerRadius));
      final left = game.remaining;
      game.pause();
      for (var i = 0; i < 25; i++) {
        game.tick({PaintballDirection.down});
      }
      expect(game.remaining, left);
      expect(game.ammo, 9);
      expect(game.reloading, isTrue);
      game.resume();
      for (var i = 0; i < NativePaintball.reloadTime; i++) {
        game.tick({});
      }
      expect(game.reloading, isFalse);
      expect(game.ammo, NativePaintball.maxAmmo);
      game.remaining = 1;
      game.tick({});
      expect(game.phase, PaintballPhase.lost);
      expect(game.secondsLeft, 0);
      game.tick({});
      expect(game.secondsLeft, 0);
    },
  );

  testWidgets(
    'opens target arena via the desktop menu and exercises input, pause, loss and replay',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(1100, 780));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await signIn(tester, FixtureApi());
      final entry = find.text('Paintball (target arena)');
      await tester.ensureVisible(entry);
      await tester.tap(entry);
      await tester.pumpAndSettle();
      expect(find.text('Paintball: Target Arena'), findsOneWidget);
      await tester.tap(find.text('Start'));
      await tester.pump();
      final box = tester.getRect(find.byKey(const Key('paintball-board')));
      await tester.tapAt(
        Offset(
          box.left + box.width * 112 / NativePaintball.width,
          box.top + box.height * 48 / NativePaintball.height,
        ),
      );
      await tester.pump(const Duration(milliseconds: 200));
      expect(
        find.textContaining('Targets: 1/6 · Paintballs: 9'),
        findsOneWidget,
      );
      await tester.sendKeyEvent(LogicalKeyboardKey.keyR);
      await tester.pump();
      expect(find.text('Reloading…'), findsOneWidget);
      await tester.pump(const Duration(seconds: 1));
      expect(find.textContaining('Paintballs: 10'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      expect(find.text('Paused'), findsOneWidget);
      await tester.pump(const Duration(seconds: 46));
      expect(find.text('Paused'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.tap(find.text('Resume'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 46));
      expect(find.text('Time’s up'), findsOneWidget);
      await tester.tap(find.text('Play again'));
      await tester.pump();
      expect(
        find.textContaining('Targets: 0/6 · Paintballs: 10'),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox.shrink());
    },
    variant: const TargetPlatformVariant({TargetPlatform.windows}),
  );
}
