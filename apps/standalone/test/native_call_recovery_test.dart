import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_calls.dart';

const _offer = {
  'description': {'type': 'offer', 'sdp': 'v=0\r\na=minecord-test-offer\r\n'},
};
const _answer = {
  'description': {'type': 'answer', 'sdp': 'v=0\r\na=minecord-test-answer\r\n'},
};
const _earlyCandidate = {
  'candidate': {
    'candidate': 'candidate:fixture',
    'sdpMid': '0',
    'sdpMLineIndex': 0,
  },
};

class _Media implements NativeCallPeer {
  _Media(this.out, this.connection);
  final void Function(CallFrame) out;
  final void Function(bool) connection;
  bool closed = false;
  bool mike = true;
  bool camera = true;
  int offers = 0;
  final events = <CallFrame>[];

  @override
  Future<void> offer({bool iceRestart = false}) async {
    offers++;
    out(_offer);
    out(_earlyCandidate);
  }

  @override
  Future<void> receive(CallFrame signal) async {
    events.add(signal);
    final description = signal['description'];
    if (description is CallFrame && description['type'] == 'offer')
      out(_answer);
  }

  @override
  void setMicrophoneEnabled(bool enabled) => mike = enabled;
  @override
  void setCameraEnabled(bool enabled) => camera = enabled;
  @override
  Future<void> close() async {
    closed = true;
  }
}

class _FakeTransport implements NativeCallTransport {
  final controller = StreamController<CallFrame>.broadcast();
  final sent = <CallFrame>[];
  @override
  Stream<CallFrame> get callFrames => controller.stream;
  @override
  Future<List<CallFrame>> callIceServers() async => [];
  @override
  Future<CallFrame> startPrivateCall(String peer, NativeCallMedia media) =>
      throw StateError('unexpected call start');
  @override
  Future<CallFrame> acceptPrivateCall(String callId) =>
      throw StateError('unexpected acceptance');
  @override
  Future<void> sendCallFrame(CallFrame frame) async {
    sent.add(frame);
  }
}

class _RestartableMedia extends _Media implements NativeCallIceRecovery {
  _RestartableMedia(super.out, super.connection);
  final restarts = <List<CallFrame>>[];

  @override
  Future<void> restartIce(
    List<CallFrame> freshServers,
    bool Function() isStillDisconnected,
  ) async {
    if (isStillDisconnected()) restarts.add(freshServers);
  }
}

class _RecoveryTransport extends _FakeTransport {
  _RecoveryTransport({this.self = 'Alice', this.remote = 'Bob'});
  final String self;
  final String remote;
  int iceRequests = 0;
  Completer<List<CallFrame>>? refresh;
  static const ice = [
    {
      'urls': ['turn:fixture.invalid:443'],
      'username': 'new',
      'credential': 'fake',
    },
  ];

  @override
  Future<List<CallFrame>> callIceServers() async {
    if (++iceRequests == 1) return [];
    return refresh == null ? ice : await refresh!.future;
  }

  @override
  Future<CallFrame> acceptPrivateCall(String callId) async => {
    'type': 'call_accepted',
    'callId': callId,
    'typeName': 'private',
    'participants': [self, remote],
  };
}

class _GroupRecoveryTransport extends _RecoveryTransport
    implements NativeGroupCallTransport {
  @override
  bool get groupCallsSupported => true;

  @override
  Future<CallFrame> acceptGroupCall(String callId) async => {
    'type': 'call_accepted',
    'callId': callId,
    'typeName': 'group',
    'participants': ['Alice', 'Bob', 'Carol'],
  };

  @override
  Future<CallFrame> startGroupCall(List<String> peers, NativeCallMedia media) =>
      throw StateError('unexpected call start');
}

class _RecoveryCapture implements NativeCallGroupCapture {
  final peers = <_RestartableMedia>[];
  bool closed = false;

  @override
  Future<NativeCallPeer> connectPeer(
    void Function(CallFrame) onSignal,
    void Function(bool) onConnection,
    bool Function() isCurrent,
  ) async {
    final peer = _RestartableMedia(onSignal, onConnection);
    peers.add(peer);
    return peer;
  }

  @override
  void setCameraEnabled(bool enabled) {}

  @override
  void setMicrophoneEnabled(bool enabled) {}

  @override
  Future<void> close() async {
    closed = true;
  }
}

void main() {
  for (final self in ['Alice', 'Bob']) {
    testWidgets('debounces ICE recovery and keeps a single offerer on $self', (
      tester,
    ) async {
      final remote = self == 'Alice' ? 'Bob' : 'Alice';
      final transport = _RecoveryTransport(self: self, remote: remote);
      late _RestartableMedia media;
      final calls = NativeCallController(
        transport,
        (kind, ice, out, connection, current) async =>
            media = _RestartableMedia(out, connection),
        iceRecoveryDelay: const Duration(milliseconds: 300),
      )..setAccount(self);
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      transport.controller.add({
        'type': 'incoming_call',
        'from': remote,
        'callId': 'call_restart',
        'typeName': 'private',
        'mediaType': 'video',
        'participants': [remote],
      });
      await tester.pump();
      await calls.accept();
      await tester.pump();
      expect(calls.session?.phase, NativeCallPhase.connecting);
      expect(transport.iceRequests, 1);
      media.connection(true);
      calls.toggleMicrophone();
      calls.toggleCamera();
      media.connection(false);
      await tester.pump(const Duration(milliseconds: 200));
      media.connection(true);
      await tester.pump(const Duration(milliseconds: 500));
      expect(transport.iceRequests, 1, reason: 'short outage healed');
      media.connection(false);
      await tester.pump(const Duration(milliseconds: 500));
      expect(transport.iceRequests, self == 'Alice' ? 2 : 1);
      expect(
        media.restarts,
        self == 'Alice' ? [_RecoveryTransport.ice] : isEmpty,
      );
      expect(media.mike, false);
      expect(media.camera, false);
      expect(media.closed, false);
      expect(calls.session?.phase, NativeCallPhase.connecting);
      media.connection(true);
      await tester.pump();
      expect(calls.session?.phase, NativeCallPhase.connected);

      // If a refresh is in flight, leaving must fence the eventual result.
      transport.refresh = Completer<List<CallFrame>>();
      media.connection(false);
      await tester.pump(const Duration(milliseconds: 500));
      expect(transport.iceRequests, self == 'Alice' ? 3 : 1);
      calls.end();
      transport.refresh!.complete(_RecoveryTransport.ice);
      await tester.pump();
      expect(media.restarts, hasLength(self == 'Alice' ? 1 : 0));
      expect(media.closed, true);
      expect(calls.session, isNull);
    });
  }

  testWidgets(
    'a single lost group link restarts without interrupting its other member',
    (tester) async {
      final transport = _GroupRecoveryTransport();
      final capture = _RecoveryCapture();
      final calls = NativeCallController(
        transport,
        (kind, ice, out, connection, current) async =>
            throw StateError('private device should not be created'),
        createGroupMedia: (kind, ice, current) async => capture,
        iceRecoveryDelay: const Duration(milliseconds: 300),
      )..setAccount('Alice');
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      transport.controller.add({
        'type': 'incoming_call',
        'from': 'Bob',
        'callId': 'group_restart',
        'typeName': 'group',
        'mediaType': 'audio',
        'participants': ['Bob', 'Carol'],
      });
      await tester.pump();
      await calls.accept();
      await tester.pump();
      final bob = calls.session!.groupPeers['Bob']! as _RestartableMedia;
      final carol = calls.session!.groupPeers['Carol']! as _RestartableMedia;
      bob.connection(true);
      carol.connection(true);
      expect(calls.session?.groupConnectedCount, 2);
      bob.connection(false);
      await tester.pump(const Duration(milliseconds: 500));
      expect(bob.restarts, [_RecoveryTransport.ice]);
      expect(carol.restarts, isEmpty);
      expect(carol.closed, false);
      expect(capture.closed, false);
      expect(calls.session?.phase, NativeCallPhase.connected);
      expect(calls.session?.groupConnectedCount, 1);
      calls.end();
      await tester.pump();
      expect(capture.closed, true);
      expect(transport.sent.last['type'], 'call_leave');
    },
  );
}
