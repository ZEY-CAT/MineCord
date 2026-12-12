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
}
