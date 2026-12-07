import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/native_call_panel.dart';
import 'package:minecord_standalone/native_calls.dart';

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
  }

  @override
  Future<void> receive(CallFrame signal) async {
    events.add(signal);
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
  CallFrame? accepted;
  @override
  Stream<CallFrame> get callFrames => controller.stream;
  @override
  Future<List<CallFrame>> callIceServers() async => [];
  @override
  Future<CallFrame> startPrivateCall(String peer, NativeCallMedia media) =>
      throw StateError('unexpected call start');
  @override
  Future<CallFrame> acceptPrivateCall(String callId) async =>
      accepted ?? (throw StateError('unexpected acceptance'));
  @override
  Future<void> sendCallFrame(CallFrame frame) async {
    sent.add(frame);
  }
}

void main() {
  testWidgets(
    'call card waits for consent and reports media state, not ringing ACK',
    (tester) async {
      final transport = _FakeTransport()
        ..accepted = {
          'type': 'call_accepted',
          'callId': 'call_ui',
          'typeName': 'private',
          'participants': ['Bob', 'Alice'],
        };
      _Media? device;
      final calls = NativeCallController(transport, (
        kind,
        ice,
        out,
        connection,
        current,
      ) async {
        expect(kind, NativeCallMedia.audio);
        return device = _Media(out, connection);
      })..setAccount('Bob');
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(bottomNavigationBar: NativeCallPanel(calls: calls)),
        ),
      );
      transport.controller.add({
        'type': 'incoming_call',
        'callId': 'call_ui',
        'typeName': 'private',
        'participants': ['Alice'],
        'from': 'Alice',
        'mediaType': 'audio',
      });
      await tester.pumpAndSettle();
      expect(find.text('Voice call with Alice · Incoming'), findsOneWidget);
      expect(device, isNull);
      await tester.tap(find.text('Accept'));
      await tester.pumpAndSettle();
      expect(
        find.text('Voice call with Alice · Connecting media'),
        findsOneWidget,
      );
      expect(find.byTooltip('Turn off camera'), findsNothing);
      device!.connection(true);
      await tester.pumpAndSettle();
      expect(find.text('Voice call with Alice · Connected'), findsOneWidget);
      await tester.tap(find.byTooltip('Mute microphone'));
      await tester.pumpAndSettle();
      expect(device!.mike, false);
      await tester.tap(find.text('End call'));
      await tester.pumpAndSettle();
      expect(find.text('Voice call with Alice · Connected'), findsNothing);
      expect(device!.closed, true);
      expect(transport.sent.last['type'], 'call_end');
    },
  );

  testWidgets(
    'desktop video call offers an explicit browser or clipboard handoff',
    (tester) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      const bridge = MethodChannel('net.minecord/browser-auth');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final presses = <MethodCall>[];
      String? copied;
      messenger.setMockMethodCallHandler(bridge, (call) async {
        presses.add(call);
        return false;
      });
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String?;
        }
        return null;
      });
      addTearDown(() {
        messenger.setMockMethodCallHandler(bridge, null);
        messenger.setMockMethodCallHandler(SystemChannels.platform, null);
      });

      final transport = _FakeTransport()
        ..accepted = {
          'type': 'call_accepted',
          'callId': 'call_video',
          'typeName': 'private',
          'participants': ['Bob', 'Alice'],
        };
      final calls = NativeCallController(
        transport,
        (kind, ice, out, connection, current) async => _Media(out, connection),
      )..setAccount('Bob');
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(bottomNavigationBar: NativeCallPanel(calls: calls)),
        ),
      );
      transport.controller.add({
        'type': 'incoming_call',
        'callId': 'call_video',
        'typeName': 'private',
        'participants': ['Alice'],
        'from': 'Alice',
        'mediaType': 'video',
      });
      await tester.pumpAndSettle();
      expect(find.byTooltip('Screen sharing options'), findsNothing);
      await tester.tap(find.text('Accept'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Screen sharing options'));
      await tester.pumpAndSettle();
      expect(presses, isEmpty);
      expect(copied, isNull);
      final session = calls.session;
      final before = transport.sent.length;
      await tester.tap(find.text('Open web app'));
      await tester.pumpAndSettle();
      expect(presses.single.method, 'openWebApp');
      expect(presses.single.arguments, isNull);
      expect(
        find.text('Could not open a browser. Copy the link instead.'),
        findsOneWidget,
      );
      await tester.tap(find.text('Copy link'));
      await tester.pumpAndSettle();
      expect(copied, 'https://minecord-8vg2.onrender.com/app');
      expect(calls.session, same(session));
      expect(transport.sent, hasLength(before));
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();
      calls.end();
      await tester.pumpAndSettle();
    },
  );
}
