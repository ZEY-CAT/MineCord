import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'widget_test.dart' show FixtureApi, signIn;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('net.minecord/local-player');
  final bus = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  testWidgets(
    'opens Android player from directory and never plays until asked',
    (tester) async {
      final commands = <String>[];
      String? title;
      var state = 'empty';
      bus.setMockMethodCallHandler(channel, (call) async {
        commands.add(call.method);
        switch (call.method) {
          case 'choose':
            title = 'fixture.wav';
            state = 'ready';
          case 'play':
            state = 'playing';
          case 'pause':
            state = 'ready';
          case 'clear':
            title = null;
            state = 'empty';
        }
        return {'title': title, 'state': state};
      });
      addTearDown(() {
        bus.setMockMethodCallHandler(channel, null);
      });

      await signIn(tester, FixtureApi());
      await tester.tap(find.text('MineCord Player'));
      await tester.pumpAndSettle();
      expect(find.text('Play'), findsNothing);
      await tester.tap(find.text('Choose audio'));
      await tester.pumpAndSettle();
      expect(find.text('fixture.wav'), findsOneWidget);
      expect(commands, ['state', 'choose']);
      await tester.tap(find.text('Play'));
      await tester.pumpAndSettle();
      expect(find.text('Pause'), findsOneWidget);
      await tester.tap(find.byTooltip('Close player panel'));
      await tester.pumpAndSettle();
      expect(state, 'playing');
      await tester.tap(find.text('MineCord Player'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Pause'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Clear'));
      await tester.pumpAndSettle();
      expect(find.text('fixture.wav'), findsNothing);
      expect(commands, ['state', 'choose', 'play', 'state', 'pause', 'clear']);
    },
    variant: const TargetPlatformVariant({TargetPlatform.android}),
  );

  testWidgets(
    'does not advertise this Android player on Windows',
    (tester) async {
      await signIn(tester, FixtureApi());
      expect(find.text('MineCord Player'), findsNothing);
    },
    variant: const TargetPlatformVariant({TargetPlatform.windows}),
  );
  testWidgets(
    'uses native progress, seek and app volume and stops polling when closed',
    (tester) async {
      var state = 'ready';
      var position = 5000;
      var volume = 1.0;
      var reads = 0;
      final seeks = <int>[];
      final volumes = <double>[];
      bus.setMockMethodCallHandler(channel, (call) async {
        switch (call.method) {
          case 'state':
            reads++;
            if (state == 'playing') position += 1000;
          case 'play':
            state = 'playing';
          case 'pause':
            state = 'ready';
          case 'seek':
            position = call.arguments as int;
            seeks.add(position);
          case 'volume':
            volume = call.arguments as double;
            volumes.add(volume);
        }
        return {
          'title': 'fixture.wav',
          'state': state,
          'positionMs': position,
          'durationMs': 20000,
          'canSeek': true,
          'volume': volume,
        };
      });
      addTearDown(() => bus.setMockMethodCallHandler(channel, null));
      await signIn(tester, FixtureApi());
      await tester.tap(find.text('MineCord Player'));
      await tester.pumpAndSettle();
      expect(find.text('0:05 / 0:20'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(reads, 1, reason: 'paused audio requires no polling');

      final sliders = find.byType(Slider);
      expect(sliders, findsNWidgets(2));
      final timeline = tester.getRect(sliders.at(0));
      await tester.tapAt(timeline.center);
      await tester.pumpAndSettle();
      expect(seeks.single, closeTo(10000, 150));
      final volumeSlider = tester.getRect(sliders.at(1));
      await tester.tapAt(volumeSlider.center);
      await tester.pumpAndSettle();
      expect(volumes, [0.5]);
      expect(find.text('Player volume: 50%'), findsOneWidget);

      await tester.tap(find.text('Play'));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(reads, 2);
      expect(find.text('0:11 / 0:20'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump(const Duration(seconds: 2));
      expect(reads, 2, reason: 'inactive app does not poll the audio panel');
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(reads, 3, reason: 'resuming refreshes authoritative native state');
      await tester.tap(find.byTooltip('Close player panel'));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 2));
      expect(reads, 3, reason: 'chat does not keep polling the audio panel');
      expect(state, 'playing');
    },
    variant: const TargetPlatformVariant({TargetPlatform.android}),
  );
}
