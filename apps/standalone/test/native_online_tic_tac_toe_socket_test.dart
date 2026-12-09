import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_online_tic_tac_toe.dart';

MineCordRecord board({required int revision, bool marked = false}) => {
  'type': 'game_state',
  'gameType': 'tic_tac_toe',
  'gameId': 'match-1',
  'state': 'playing',
  'yourColor': 'x',
  'players': [
    {'username': 'tester', 'color': 'x'},
    {'username': 'friend', 'color': 'o'},
  ],
  'gameData': {
    'board': [marked ? 'x' : null, ...List.filled(8, null)],
    'round': 1,
    'revision': revision,
    'turn': marked ? 'o' : 'x',
    'scores': {'x': 0, 'o': 0, 'draws': 0},
    'rematch': [],
  },
};

void main() {
  test(
    'native transport registers, receives invite and changes only on a matching server confirmation',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final api = HttpMineCordApi.loopbackForTest(
        Uri(scheme: 'http', host: '127.0.0.1', port: server.port),
      );
      final openSocket = Completer<WebSocket>();
      final registered = Completer<void>();
      final actionSent = Completer<MineCordRecord>();
      final controller = NativeOnlineTicTacToeController(
        api.onlineTicTacToe,
        username: 'tester',
      );
      addTearDown(() async {
        controller.dispose();
        api.close();
        await server.close(force: true);
      });
      const ready = {
        'type': 'ready',
        'onlineTicTacToe': true,
        'members': <String, dynamic>{},
        'friends': <String>[],
        'dmPeers': <String>[],
        'me': {'username': 'tester', 'id': 'fixture'},
      };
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
        final ws = await WebSocketTransformer.upgrade(request);
        ws.add(jsonEncode(ready));
        openSocket.complete(ws);
        ws.listen((raw) {
          final command = jsonDecode(raw as String) as MineCordRecord;
          switch (command['type']) {
            case 'hello':
              ws.add(jsonEncode(ready));
            case 'tic_tac_toe_ready':
              if (!registered.isCompleted) registered.complete();
            case 'game_accept':
              expect(command['inviteId'], 'invite-1');
              ws.add(jsonEncode(board(revision: 0)));
            case 'game_action':
              actionSent.complete(command);
          }
        });
      });
      await api.login('tester', 'fixture-password');
      await api.onlineTicTacToe.fetchFriends();
      await registered.future;
      expect(api.onlineTicTacToe.available, isTrue);
      final socket = await openSocket.future;
      final inviteReceived = api.events.firstWhere(
        (e) => e['type'] == 'game_invite',
      );
      socket.add(
        jsonEncode({
          'type': 'game_invite',
          'gameType': 'tic_tac_toe',
          'inviteId': 'invite-1',
          'gameId': 'match-1',
          'from': 'friend',
        }),
      );
      await inviteReceived;
      expect(controller.hasIncomingInvite, isTrue);
      await controller.accept();
      expect(controller.game?.board, everyElement(isNull));
      final move = controller.move(0);
      expect(await actionSent.future, {
        'type': 'game_action',
        'gameId': 'match-1',
        'action': {'type': 'move', 'cell': 0, 'round': 1, 'revision': 0},
      });
      expect(controller.game?.board.first, isNull);
      final wrong = api.events.firstWhere((e) => e['gameId'] == 'other-match');
      socket.add(
        jsonEncode({
          ...board(revision: 1, marked: true),
          'gameId': 'other-match',
        }),
      );
      await wrong;
      expect(controller.busy, isTrue);
      expect(controller.game?.board.first, isNull);
      socket.add(jsonEncode(board(revision: 1, marked: true)));
      await move;
      expect(controller.game?.board.first, 'x');

      final gone = api.events.firstWhere(
        (e) => e['type'] == 'tic_tac_toe_peer_connection',
      );
      socket.add(
        jsonEncode({
          'type': 'tic_tac_toe_peer_connection',
          'gameId': 'match-1',
          'connected': false,
        }),
      );
      await gone;
      expect(controller.opponentOnline, isFalse);
      await socket.close();
    },
  );
}
