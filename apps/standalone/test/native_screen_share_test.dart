import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_screen_share.dart';

class _Capture implements NativeStartedDisplayCapture<String> {
  _Capture(this.selection);
  final expired = Completer<void>();
  bool stopped = false;

  @override
  final NativeDisplaySelection selection;
  @override
  final String videoTrack = 'selected screen';
  @override
  bool get isLive => !expired.isCompleted && !stopped;
  @override
  Future<void> get ended => expired.future;
  @override
  Future<void> stop() async {
    stopped = true;
  }
}

class _Provider implements NativeConsentedDisplayProvider<String> {
  final consent = Completer<NativeDisplaySelection?>();
  final started = Completer<NativeStartedDisplayCapture<String>>();
  NativeDisplaySelection? received;

  @override
  bool get isSupported => true;
  @override
  Future<NativeDisplaySelection?> chooseSource() => consent.future;
  @override
  Future<NativeStartedDisplayCapture<String>> startSelected(
    NativeDisplaySelection selection,
  ) {
    received = selection;
    return started.future;
  }
}

Future<void> _tick() => Future<void>.delayed(Duration.zero);

void main() {
  test('production native Dart does not call the unaudited display picker', () {
    final unsafe = RegExp(
      r'\b(?:getDisplayMedia|desktopCapturer|requestCapturePermission)\b',
    );
    for (final item in Directory('lib').listSync(recursive: true)) {
      if (item is! File || !item.path.endsWith('.dart')) continue;
      expect(
        item.readAsStringSync(),
        isNot(matches(unsafe)),
        reason: item.path,
      );
    }
  });

  test(
    'an omitted provider remains unsupported and does not switch tracks',
    () async {
      final controller = NativeScreenShareController<String>(
        cameraTrack: 'camera',
        replaceOutgoingVideo: (track) async => fail('Unexpected sender switch'),
      );
      expect(controller.supported, false);
      expect(await controller.start(), NativeScreenShareResult.unsupported);
      await controller.dispose();
    },
  );

  test(
    'waits for picker and start acknowledgement, restores camera on OS end',
    () async {
      final provider = _Provider();
      final outbound = <String?>[];
      final controller = NativeScreenShareController<String>(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: (track) async => outbound.add(track),
      );
      final action = controller.start();
      await _tick();
      expect(provider.received, isNull);
      expect(outbound, isEmpty);
      final selection = NativeDisplaySelection();
      provider.consent.complete(selection);
      await _tick();
      expect(provider.received, same(selection));
      expect(outbound, isEmpty);
      final capture = _Capture(selection);
      provider.started.complete(capture);
      expect(await action, NativeScreenShareResult.sharing);
      expect(controller.sharing, true);
      expect(outbound, ['selected screen']);
      capture.expired.complete();
      await _tick();
      expect(capture.stopped, true);
      expect(controller.sharing, false);
      expect(outbound, ['selected screen', 'camera']);
      await controller.dispose();
    },
  );

  test(
    'picker dismissal, mismatched source, and late capture fail closed',
    () async {
      for (final mode in ['cancelled', 'mismatch', 'late']) {
        final provider = _Provider();
        final controller = NativeScreenShareController<String>(
          provider: provider,
          cameraTrack: 'camera',
          replaceOutgoingVideo: (track) async =>
              fail('Unexpected sender switch'),
        );
        final action = controller.start();
        final selected = NativeDisplaySelection();
        provider.consent.complete(mode == 'cancelled' ? null : selected);
        if (mode == 'cancelled') {
          expect(await action, NativeScreenShareResult.cancelled);
          expect(provider.received, isNull);
          continue;
        }
        await _tick();
        if (mode == 'late') await controller.dispose();
        final capture = _Capture(
          mode == 'mismatch' ? NativeDisplaySelection() : selected,
        );
        provider.started.complete(capture);
        expect(
          await action,
          mode == 'mismatch'
              ? NativeScreenShareResult.failed
              : NativeScreenShareResult.cancelled,
        );
        expect(capture.stopped, true);
        expect(controller.sharing, false);
      }
    },
  );

  test(
    'a stop during the sender swap stops capture first and detaches if camera restore fails',
    () async {
      final provider = _Provider();
      final swap = Completer<void>();
      final outbound = <String?>[];
      final controller = NativeScreenShareController<String>(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: (track) async {
          outbound.add(track);
          if (track == 'selected screen') await swap.future;
          if (track == 'camera') throw StateError('restore failed');
        },
      );
      final selected = NativeDisplaySelection();
      final capture = _Capture(selected);
      provider.consent.complete(selected);
      provider.started.complete(capture);
      final action = controller.start();
      await _tick();
      expect(outbound, ['selected screen']);
      final stopping = controller.stop();
      expect(capture.stopped, true);
      expect(controller.sharing, false);
      swap.complete();
      await stopping;
      expect(await action, NativeScreenShareResult.cancelled);
      expect(outbound, ['selected screen', 'camera', null]);
    },
  );

  test('a picker result received after hangup cannot start capture', () async {
    final provider = _Provider();
    final controller = NativeScreenShareController<String>(
      provider: provider,
      cameraTrack: 'camera',
      replaceOutgoingVideo: (track) async => fail('Unexpected sender switch'),
    );
    final action = controller.start();
    await controller.dispose();
    provider.consent.complete(NativeDisplaySelection());
    expect(await action, NativeScreenShareResult.cancelled);
    expect(provider.received, isNull);
  });

  test(
    'system capture failure restores original camera without modifying it',
    () async {
      final provider = _Provider();
      final camera = StringBuffer('muted camera');
      final selection = NativeDisplaySelection();
      final capture = _Capture(selection);
      final outbound = <Object?>[];
      final controller = NativeScreenShareController<Object>(
        provider: provider,
        cameraTrack: camera,
        replaceOutgoingVideo: (track) async => outbound.add(track),
      );
      provider.consent.complete(selection);
      provider.started.complete(capture);
      expect(await controller.start(), NativeScreenShareResult.sharing);
      capture.expired.completeError(StateError('revoked'));
      await _tick();
      expect(capture.stopped, true);
      expect(controller.sharing, false);
      expect(outbound.first, 'selected screen');
      expect(outbound.last, same(camera));
      expect(camera.toString(), 'muted camera');
      await controller.dispose();
    },
  );
}
