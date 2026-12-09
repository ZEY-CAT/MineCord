import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_call_macos_share.dart';
import 'package:minecord_standalone/native_screen_share.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('net.minecord/call-display');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    messenger.setMockMethodCallHandler(channel, null);
  });

  test(
    'preview gate and unsupported OS never contact capture bridge',
    () async {
      int calls = 0;
      messenger.setMockMethodCallHandler(channel, (_) async => ++calls);
      debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
      expect(
        await MacOsCallDisplayProvider.forTest(enabled: false).probe(),
        false,
      );
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      expect(
        await MacOsCallDisplayProvider.forTest(enabled: true).probe(),
        false,
      );
      expect(calls, 0);
    },
  );

  test(
    'only an OS receipt starts the native track; OS stop invalidates it',
    () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
      final called = <MethodCall>[];
      final start = Completer<String>();
      final ended = Completer<void>();
      messenger.setMockMethodCallHandler(channel, (call) async {
        called.add(call);
        return switch (call.method) {
          'supported' => true,
          'choose' => 'one-os-receipt',
          'start' => start.future,
          'waitEnded' => ended.future,
          'beginFrames' => true,
          'stop' || 'cancelPending' => null,
          _ => throw StateError(call.method),
        };
      });
      final provider = MacOsCallDisplayProvider.forTest(enabled: true);
      expect(await provider.probe(), true);
      final selected = (await provider.chooseSource())!;
      await expectLater(
        provider.startSelected(NativeDisplaySelection()),
        throwsStateError,
      );
      expect(called.map((call) => call.method), ['supported', 'choose']);
      bool built = false;
      final pending = provider.startSelected(selected).then((value) {
        built = true;
        return value;
      });
      await Future<void>.delayed(Duration.zero);
      expect(built, false);
      expect(called.last.arguments, 'one-os-receipt');
      start.complete('native-track-1');
      final capture = await pending;
      expect(capture.isLive, true);
      expect(capture.videoTrack.id, 'native-track-1');
      expect(called.last.arguments, 'native-track-1');
      expect(called.any((call) => call.method == 'beginFrames'), false);
      await capture.startSending();
      expect(called.last.method, 'beginFrames');
      expect(called.last.arguments, 'native-track-1');
      ended.complete();
      await capture.ended;
      expect(capture.isLive, false);
      await expectLater(capture.startSending(), throwsStateError);
      expect(
        called.where((call) => call.method == 'beginFrames'),
        hasLength(1),
      );
      await capture.stop();
      expect(called.last.method, 'stop');
      await provider.cancelPending();
      expect(called.last.method, 'cancelPending');
      expect(called.last.arguments, called[1].arguments);
    },
  );
}
