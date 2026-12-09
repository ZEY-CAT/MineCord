import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_screen_share.dart';

class _Capture implements NativeStartedDisplayCapture<String> {
  _Capture(this.selection, {this.allowFrames});
  final Future<void> Function()? allowFrames;
  int publications = 0;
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
  Future<void> startSending() async {
    publications++;
    await allowFrames?.call();
  }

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
  groupAudienceTests();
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
    'group capture publishes only after all current senders acknowledge',
    () async {
      final provider = _Provider();
      final selected = NativeDisplaySelection();
      final capture = _Capture(selected);
      final finalAttach = Completer<void>();
      final calls = <String>[];
      final audience = NativeGroupDisplayAudience<String>('camera')
        ..add('first', (track) async {
          calls.add('first:$track');
        })
        ..add('last', (track) async {
          calls.add('last:$track');
          if (track == capture.videoTrack) await finalAttach.future;
        });
      expect(audience.selectExistingMembers(), true);
      final controller = NativeScreenShareController<String>(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: audience.replaceOutgoingVideo,
      );
      final action = controller.start();
      provider.consent.complete(selected);
      provider.started.complete(capture);
      await _tick();
      expect(calls, ['first:selected screen', 'last:selected screen']);
      expect(capture.publications, 0);
      expect(controller.sharing, false);
      finalAttach.complete();
      expect(await action, NativeScreenShareResult.sharing);
      expect(capture.publications, 1);
      expect(controller.sharing, true);
      await controller.stop();
    },
  );

  test('a failed group sender swap never starts publishing frames', () async {
    final provider = _Provider();
    final selected = NativeDisplaySelection();
    final capture = _Capture(selected);
    final sent = <String?>[];
    final audience = NativeGroupDisplayAudience<String>('camera')
      ..add('first', (track) async {
        sent.add(track);
      })
      ..add('last', (track) async {
        if (track == capture.videoTrack) throw StateError('sender lost');
      });
    expect(audience.selectExistingMembers(), true);
    final controller = NativeScreenShareController<String>(
      provider: provider,
      cameraTrack: 'camera',
      replaceOutgoingVideo: audience.replaceOutgoingVideo,
    );
    final action = controller.start();
    provider.consent.complete(selected);
    provider.started.complete(capture);
    expect(await action, NativeScreenShareResult.failed);
    expect(capture.publications, 0);
    expect(capture.stopped, true);
    expect(controller.sharing, false);
    expect(sent, ['selected screen', 'camera']);
  });

  test(
    'frame authorization failure resets every sender and stops capture',
    () async {
      final provider = _Provider();
      final selected = NativeDisplaySelection();
      final capture = _Capture(
        selected,
        allowFrames: () async {
          throw StateError('native capture ended');
        },
      );
      final sent = <String?>[];
      final controller = NativeScreenShareController<String>(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: (track) async {
          sent.add(track);
        },
      );
      final action = controller.start();
      provider.consent.complete(selected);
      provider.started.complete(capture);
      expect(await action, NativeScreenShareResult.failed);
      expect(capture.publications, 1);
      expect(capture.stopped, true);
      expect(controller.sharing, false);
      expect(sent, ['selected screen', 'camera']);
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
      expect(capture.publications, 0);
      expect(controller.sharing, false);
      swap.complete();
      await stopping;
      expect(await action, NativeScreenShareResult.cancelled);
      expect(outbound, ['selected screen', 'camera', null]);
      expect(capture.publications, 0);
    },
  );

  test('the call control can cancel an open picker exactly once', () async {
    final provider = _Provider();
    final cancellation = Completer<void>();
    int cancelCount = 0;
    final controller = NativeScreenShareController<String>(
      provider: provider,
      cameraTrack: 'camera',
      replaceOutgoingVideo: (track) async => fail('Unexpected sender switch'),
      cancelPending: () {
        cancelCount++;
        return cancellation.future;
      },
    );
    final starting = controller.start();
    expect(controller.canCancelStart, true);
    final stopping = controller.stop();
    expect(controller.canCancelStart, false);
    expect(controller.stop(), same(stopping));
    expect(cancelCount, 1);
    expect(await controller.start(), NativeScreenShareResult.busy);
    provider.consent.complete(NativeDisplaySelection());
    expect(await starting, NativeScreenShareResult.cancelled);
    expect(provider.received, isNull);
    expect(controller.canStart, false);
    cancellation.complete();
    await stopping;
    expect(controller.canStart, true);
  });

  test(
    'cancel after consent but before native start stops both paths',
    () async {
      final provider = _Provider();
      int cancelCount = 0;
      final controller = NativeScreenShareController<String>(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: (track) async => fail('Unexpected sender switch'),
        cancelPending: () async {
          cancelCount++;
        },
      );
      final selection = NativeDisplaySelection();
      provider.consent.complete(selection);
      final starting = controller.start();
      await _tick();
      expect(provider.received, same(selection));
      expect(controller.canCancelStart, true);
      await controller.stop();
      expect(cancelCount, 1);
      final lateCapture = _Capture(selection);
      provider.started.complete(lateCapture);
      expect(await starting, NativeScreenShareResult.cancelled);
      expect(lateCapture.stopped, true);
      expect(controller.sharing, false);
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

void groupAudienceTests() {
  test(
    'group share restores each fixed sender on a membership change',
    () async {
      final provider = _Provider();
      final audience = NativeGroupDisplayAudience('camera');
      final first = <String?>[], second = <String?>[], newcomer = <String?>[];
      audience.add('first', (track) async => first.add(track));
      audience.add('second', (track) async {
        second.add(track);
        if (track == 'camera') throw StateError('Peer already closed');
      });
      final selection = NativeDisplaySelection();
      final capture = _Capture(selection);
      provider.consent.complete(selection);
      provider.started.complete(capture);
      final controller = NativeScreenShareController(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: audience.replaceOutgoingVideo,
      );
      audience.onAudienceChanged = () => unawaited(controller.stop());
      expect(audience.selectExistingMembers(), true);
      expect(await controller.start(), NativeScreenShareResult.sharing);
      expect(first, ['selected screen']);
      expect(second, ['selected screen']);
      audience.openingPeer();
      expect(capture.stopped, true);
      expect(audience.selectExistingMembers(), false);
      audience.add('newcomer', (track) async => newcomer.add(track));
      audience.finishedOpeningPeer();
      await controller.stop();
      expect(first, ['selected screen', 'camera']);
      expect(second, ['selected screen', 'camera', null]);
      expect(newcomer, isEmpty);
      await controller.dispose();
    },
  );

  test(
    'membership changing while picker is open never starts capture',
    () async {
      final provider = _Provider();
      final audience = NativeGroupDisplayAudience('camera');
      audience.add('first', (_) async => fail('Unexpected video swap'));
      final controller = NativeScreenShareController(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: audience.replaceOutgoingVideo,
      );
      audience.onAudienceChanged = () => unawaited(controller.stop());
      expect(audience.selectExistingMembers(), true);
      final starting = controller.start();
      audience.remove('first');
      provider.consent.complete(NativeDisplaySelection());
      expect(await starting, NativeScreenShareResult.cancelled);
      expect(provider.received, isNull);
      expect(audience.canSelect, false);
      await controller.dispose();
    },
  );

  test(
    'an audience change during one sender swap blocks all later swaps',
    () async {
      final provider = _Provider();
      final audience = NativeGroupDisplayAudience('camera');
      final swap = Completer<void>();
      final first = <String?>[], second = <String?>[];
      audience.add('first', (track) async {
        first.add(track);
        if (track == 'selected screen') await swap.future;
      });
      audience.add('second', (track) async => second.add(track));
      final selection = NativeDisplaySelection();
      final capture = _Capture(selection);
      provider.consent.complete(selection);
      provider.started.complete(capture);
      final controller = NativeScreenShareController(
        provider: provider,
        cameraTrack: 'camera',
        replaceOutgoingVideo: audience.replaceOutgoingVideo,
      );
      audience.onAudienceChanged = () => unawaited(controller.stop());
      expect(audience.selectExistingMembers(), true);
      final start = controller.start();
      await _tick();
      expect(first, ['selected screen']);
      expect(second, isEmpty);
      audience.remove('first');
      expect(capture.stopped, true);
      swap.complete();
      expect(await start, NativeScreenShareResult.cancelled);
      await controller.stop();
      expect(first, ['selected screen', 'camera']);
      expect(second, ['camera']);
      await controller.dispose();
    },
  );
}
