import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_multiplayer.dart';

import 'native_multiplayer_test.dart' show snapshot, chessFixtureInvite;

void main() {
  test(
    'real native socket dispatches invites, matches replies, and sends legal wire coordinates',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final origin = Uri(scheme: 'http', host: '127.0.0.1', port: server.port);
      final api = HttpMineCordApi.loopbackForTest(origin);
      final socketReady = Completer<WebSocket>();
      addTearDown(() async {
        api.close();
        await server.close(force: true);
      });
      const ready = {
        'type': 'ready',
        'members': <String, dynamic>{},
        'friends': <String>[],
        'dmPeers': <String>[],
        'me': {'username': 'tester', 'id': 'fixture'},
      };
      final commands = <MineCordRecord>[];
      server.listen((request) async {
        if (request.uri.path == '/api/auth/login') {
          await request.drain<void>();
          request.response.headers.contentType = ContentType.json;
          request.response.cookies.add(
            Cookie('mc_session', 'test_only_000000000000000000000000000000000')
              ..path = '/'
              ..httpOnly = true,
          );
          request.response.write(jsonEncode({'user': ready['me']}));
          await request.response.close();
          return;
        }
        expect(
          request.cookies.single.value,
          'test_only_000000000000000000000000000000000',
        );
        final socket = await WebSocketTransformer.upgrade(request);
        socketReady.complete(socket);
        socket.add(jsonEncode(ready));
        socket.listen((raw) {
          final command = jsonDecode(raw as String) as MineCordRecord;
          commands.add(command);
          if (command['type'] == 'hello') {
            socket.add(jsonEncode(ready));
          } else if (command['type'] == 'game_accept') {
            socket.add(jsonEncode(snapshot(gameId: 'wrong-game')));
            socket.add(jsonEncode(snapshot()));
          } else if (command['type'] == 'game_action') {
            socket.add(
              jsonEncode(
                snapshot(
                  lastAction: {'by': 'friend', 'action': command['action']},
                ),
              ),
            );
            socket.add(
              jsonEncode(
                snapshot(
                  moved: true,
                  turn: 'w',
                  lastAction: {'by': 'tester', 'action': command['action']},
                ),
              ),
            );
          }
        });
      });
      await api.login('tester', 'fixture-password');
      final transport = api.multiplayer;
      await transport.fetchFriends();
      final socket = await socketReady.future;
      final incoming = transport.events.firstWhere(
        (frame) => frame['type'] == 'game_invite',
      );
      socket.add(jsonEncode(chessFixtureInvite));
      final invite = ChessInvite.fromFrame(await incoming, incoming: true)!;
      expect((await transport.accept(invite)).gameId, 'game-1');
      final movement = NativeMultiplayer.move(
        (row: 1, col: 0),
        (row: 3, col: 0),
      );
      final confirmed = await transport.action('game-1', 'tester', movement);
      expect(confirmed.pieceAt((row: 3, col: 0)), 'bp');
      expect(confirmed.yourTurn, isFalse);
      expect(commands, [
        {'type': 'hello'},
        {'type': 'game_accept', 'inviteId': 'invite-1'},
        {'type': 'game_action', 'gameId': 'game-1', 'action': movement},
      ]);
      await socket.close();
    },
  );
}
