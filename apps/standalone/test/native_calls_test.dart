import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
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

Future<void> _until(bool Function() condition) async {
  for (var i = 0; i < 350; i++) {
    if (condition()) return;
    await Future<void>.delayed(const Duration(milliseconds: 8));
  }
  fail('Expected call state or event was not observed.');
}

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

class _Fixture {
  final peers = <String, WebSocket>{};
  final sent = <CallFrame>[];
  final rtcRequests = <String>[];
  late final HttpServer server;

  Uri get uri => Uri.parse('http://127.0.0.1:${server.port}');
  static String token(String user) => user.padRight(43, '_');

  Future<void> bind() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      final response = request.response;
      final path = request.uri.path;
      if (path == '/api/auth/login') {
        final body =
            jsonDecode(await utf8.decoder.bind(request).join()) as CallFrame;
        final name = body['username'] as String;
        response.cookies.add(
          Cookie('mc_session', token(name))
            ..httpOnly = true
            ..path = '/',
        );
        response
          ..headers.contentType = ContentType.json
          ..write(
            jsonEncode({
              'user': {'username': name},
            }),
          );
        await response.close();
        return;
      }
      final tokenValue = request.cookies
          .where((c) => c.name == 'mc_session')
          .firstOrNull
          ?.value;
      final name = [
        'Alice',
        'Bob',
      ].where((v) => token(v) == tokenValue).firstOrNull;
      if (name == null) {
        response.statusCode = 401;
        await response.close();
        return;
      }
      if (path == '/api/rtc-config') {
        rtcRequests.add(name);
        response.headers.contentType = ContentType.json;
        response.write(
          jsonEncode({
            'iceServers': [
              {'urls': 'stun:validated.example:3478'},
              {
                'urls': 'turn:relay.example:443?transport=tcp',
                'username': 'demo',
                'credential': 'test-only',
              },
              {'urls': 'turn:unauthenticated.example:3478'},
              {'urls': 'https://invalid.example'},
            ],
          }),
        );
        await response.close();
        return;
      }
      final socket = await WebSocketTransformer.upgrade(request);
      peers[name] = socket;
      final remote = name == 'Alice' ? 'Bob' : 'Alice';
      final ready = {
        'type': 'ready',
        'members': {
          remote: {'username': remote},
        },
        'friends': [remote],
        'dmPeers': <String>[],
        'servers': <CallFrame>[],
      };
      void send(String user, CallFrame frame) {
        peers[user]?.add(jsonEncode(frame));
      }

      send(name, ready);
      socket.listen(
        (raw) {
          final frame = jsonDecode(raw as String) as CallFrame;
          sent.add({...frame, 'fixtureSender': name});
          const id = 'call_loopback';
          switch (frame['type']) {
            case 'hello':
              send(name, ready);
            case 'call_start':
              final media = frame['mediaType'];
              send(name, {
                'type': 'call_started',
                'callId': id,
                'participants': [name],
                'invited': [remote],
                'mediaType': media,
                'typeName': 'private',
                'expiresInMs': 45000,
              });
              send(remote, {
                'type': 'incoming_call',
                'callId': id,
                'from': name,
                'participants': [name],
                'mediaType': media,
                'typeName': 'private',
                'recipientPresence': 'online',
                'expiresInMs': 45000,
              });
            case 'call_accept':
              send(remote, {
                'type': 'call_member_joined',
                'callId': id,
                'user': name,
                'participants': [remote, name],
                'typeName': 'private',
              });
              // Intentionally send valid ICE before the acceptance ACK, to
              // exercise the client's early-signal path with an actual socket.
              send(name, {
                'type': 'call_signal',
                'from': remote,
                'callId': id,
                'data': _earlyCandidate,
              });
              send(name, {
                'type': 'call_accepted',
                'callId': id,
                'participants': [name, remote],
                'typeName': 'private',
              });
            case 'call_signal':
              send(remote, {
                'type': 'call_signal',
                'callId': id,
                'from': name,
                'data': frame['data'],
              });
            case 'call_end':
              send(remote, {'type': 'call_ended', 'callId': id, 'by': name});
          }
        },
        onDone: () {
          peers.remove(name);
        },
      );
    });
  }

  Future<void> close() async {
    final live = peers.values.toList();
    await Future.wait(live.map((ws) => ws.close()));
    await server.close(force: true);
  }
}

void main() {
  test(
    'actual signed-in WebSocket transport routes a private video call end to end',
    () async {
      final server = _Fixture();
      await server.bind();
      final left = HttpMineCordApi.loopbackForTest(server.uri);
      final right = HttpMineCordApi.loopbackForTest(server.uri);
      final local = <String, _Media>{};
      NativeCallController make(String name, NativeCallTransport api) =>
          NativeCallController(api, (
            kind,
            ice,
            out,
            connection,
            isCurrent,
          ) async {
            expect(kind, NativeCallMedia.video);
            expect(isCurrent(), isTrue);
            expect(ice, [
              {
                'urls': ['stun:validated.example:3478'],
              },
              {
                'urls': ['turn:relay.example:443?transport=tcp'],
                'username': 'demo',
                'credential': 'test-only',
              },
            ]);
            final device = _Media(out, connection);
            local[name] = device;
            return device;
          })..setAccount(name);
      final alice = make('Alice', left), bob = make('Bob', right);
      addTearDown(() async {
        alice.dispose();
        bob.dispose();
        left.close();
        right.close();
        await server.close();
      });
      await left.login('Alice', 'fixture-password');
      await right.login('Bob', 'fixture-password');
      await Future.wait([left.fetchFriends(), right.fetchFriends()]);
      await alice.start('Bob', NativeCallMedia.video);
      await _until(() => bob.session?.phase == NativeCallPhase.incoming);
      expect(alice.session?.phase, NativeCallPhase.ringing);
      expect(
        local.containsKey('Bob'),
        isFalse,
        reason: 'No recording before explicit consent.',
      );
      await bob.accept();
      await _until(
        () =>
            local['Alice']?.events.any(
              (event) => event['description']?['type'] == 'answer',
            ) ==
            true,
      );
      expect(local['Bob']!.events.first, _earlyCandidate);
      expect(local['Bob']!.events, contains(equals(_offer)));
      expect(local['Alice']!.offers, 1);
      expect(local['Bob']!.offers, 0);
      expect(server.rtcRequests, ['Alice', 'Bob']);

      expect(
        alice.session?.phase,
        NativeCallPhase.connecting,
        reason: 'Signaling success must not be displayed as working audio.',
      );
      local['Alice']!.connection(true);
      local['Bob']!.connection(true);
      expect(alice.session?.phase, NativeCallPhase.connected);
      expect(bob.session?.phase, NativeCallPhase.connected);

      alice.toggleMicrophone();
      bob.toggleCamera();
      expect(local['Alice']!.mike, isFalse);
      expect(local['Bob']!.camera, isFalse);
      await _until(
        () => server.sent.any(
          (frame) => frame['type'] == 'call_media' && frame['audio'] == false,
        ),
      );
      alice.end();
      await _until(() => bob.session == null);
      expect(local.values.map((media) => media.closed), everyElement(isTrue));
    },
  );

  test(
    'wrong call, group ring, and expired/other-device frames cannot start capture',
    () async {
      final transport = _FakeTransport();
      var capture = 0;
      final calls = NativeCallController(transport, (_, _, _, _, _) async {
        capture++;
        throw StateError('unexpected capture');
      })..setAccount('Bob');
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      void incoming(String id, {String type = 'private', int expiry = 45000}) =>
          transport.controller.add({
            'type': 'incoming_call',
            'callId': id,
            'from': 'Alice',
            'participants': ['Alice'],
            'mediaType': 'audio',
            'typeName': type,
            'expiresInMs': expiry,
          });
      incoming('group', type: 'group');
      await Future<void>.delayed(Duration.zero);
      expect(calls.session, isNull);
      incoming('private');
      await _until(() => calls.session != null);
      transport.controller.add({
        'type': 'call_state_sync',
        'callId': 'wrong',
        'state': 'accepted',
      });
      await Future<void>.delayed(Duration.zero);
      expect(calls.session?.id, 'private');
      transport.controller.add({
        'type': 'call_state_sync',
        'callId': 'private',
        'state': 'accepted',
      });
      await _until(() => calls.session == null);
      expect(capture, 0);
      expect(transport.sent, isEmpty);
      incoming('expired', expiry: 100);
      await _until(() => calls.session?.id == 'expired');
      await _until(() => calls.session == null);
      expect(transport.sent.single['type'], 'call_decline');
    },
  );

  test(
    'hanging up while media permission is pending releases a late device',
    () async {
      final transport = _FakeTransport();
      final started = Completer<bool Function()>();
      final pending = Completer<NativeCallPeer>();
      final calls = NativeCallController(transport, (_, _, _, _, current) {
        started.complete(current);
        return pending.future;
      })..setAccount('Bob');
      addTearDown(() async {
        calls.dispose();
        await transport.controller.close();
      });
      final operation = calls.start('Alice', NativeCallMedia.audio);
      final current = await started.future;
      expect(current(), true);
      calls.end();
      expect(current(), false);
      final media = _Media((_) {}, (_) {});
      pending.complete(media);
      await operation;
      expect(media.closed, true);
      expect(transport.sent, isEmpty);
    },
  );
}
