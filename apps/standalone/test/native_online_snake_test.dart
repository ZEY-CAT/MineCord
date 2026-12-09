import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_online_snake.dart';
import 'package:minecord_standalone/native_online_snake_screen.dart';

const offer = {
  'type': 'game_invite',
  'gameType': 'snake',
  'gameId': 'snake-fixture',
  'inviteId': 'invite-fixture',
  'from': 'Friend',
};

MineCordRecord board({
  int x = 5,
  int y = 5,
  int score = 0,
  int round = 1000,
  bool finished = false,
}) => {
  'type': 'game_state',
  'gameType': 'snake',
  'gameId': 'snake-fixture',
  'state': finished ? 'finished' : 'playing',
  if (finished) 'winner': 'Tester',
  'gameData': {
    'gridSize': 30,
    'nextTickAt': round,
    'food': {'x': 15, 'y': 15},
    'snakes': {
      'Tester': {
        'body': [
          {'x': x, 'y': y},
        ],
        'direction': round == 1000 ? 'right' : 'up',
        'score': score,
        'alive': !finished,
      },
      'Friend': {
        'body': [
          {'x': 25, 'y': 25},
        ],
        'direction': 'left',
        'score': 0,
        'alive': !finished,
      },
    },
  },
};

void main() {
  test('bounds board payload and requires the signed-in player', () {
    expect(OnlineSnakeFrame.parse(board(), 'SomeoneElse'), isNull);
    expect(OnlineSnakeFrame.parse(board(x: -1), 'Tester'), isNull);
    expect(OnlineSnakeFrame.parse(board(y: 30), 'Tester'), isNull);
    expect(
      OnlineSnakeFrame.parse({...board(), 'gameType': 'chess'}, 'Tester'),
      isNull,
    );
    expect(OnlineSnakeFrame.parse(board(score: 10), 'Tester')!.you.score, 10);
  });

  testWidgets(
    'accepts Snake only, uses keyboard and touch, and recovers the authoritative result',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(810, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final events = StreamController<MineCordRecord>.broadcast();
      final commands = <MineCordRecord>[];
      final api = NativeOnlineSnake(
        events: events.stream,
        fetchFriends: () async => [
          {'username': 'Friend', 'isFriend': true},
          {'username': 'Stranger', 'isFriend': false},
        ],
        exchange: (request, match) async {
          commands.add(request);
          if (request['type'] == 'game_invite') {
            final response = {
              'type': 'game_invite_sent',
              'opponent': request['opponent'],
              'gameId': 'snake-fixture',
              'inviteId': 'invite-fixture',
            };
            expect(match(response), isTrue);
            return response;
          }
          expect(request, {
            'type': 'game_accept',
            'inviteId': 'invite-fixture',
          });
          expect(match({...board(), 'gameId': 'wrong'}), isFalse);
          expect(match(board()), isTrue);
          return board();
        },
        send: (request) async {
          commands.add(request);
          if (request['type'] == 'snake_sync') {
            events.add(board(y: 4, score: 10, round: 1100, finished: true));
          }
        },
        supportsSync: () => true,
      );
      final controller = NativeOnlineSnakeController(api, username: 'Tester');
      addTearDown(() async {
        controller.dispose();
        await events.close();
      });
      await tester.pumpWidget(
        MaterialApp(home: NativeOnlineSnakeScreen(controller: controller)),
      );
      await tester.pumpAndSettle();
      expect(find.text('Friend'), findsOneWidget);
      expect(find.text('Stranger'), findsNothing);
      events.add({...offer, 'gameType': 'chess'});
      await tester.pump();
      expect(controller.hasIncomingInvite, isFalse);
      events.add(offer);
      await tester.pumpAndSettle();
      expect(controller.hasIncomingInvite, isTrue);
      await tester.tap(find.text('Accept Snake invite'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('online-snake-board')), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
      expect(commands, hasLength(1), reason: 'no reversing the snake');
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
      await tester.tap(find.byTooltip('Move down'));
      await tester.pump();
      expect(
        commands,
        hasLength(2),
        reason: 'one input per authoritative tick',
      );
      expect(commands.last, {
        'type': 'game_action',
        'gameId': 'snake-fixture',
        'action': {'type': 'direction', 'direction': 'up'},
      });
      expect(controller.game!.you.body.first, (
        x: 5,
        y: 5,
      ), reason: 'input is not local motion');
      events.add(board(y: 4, score: 10, round: 1100));
      await tester.pumpAndSettle();
      expect(find.text('You: 10 · Friend: 0'), findsOneWidget);
      await tester.tap(find.byTooltip('Move right'));
      expect(commands.last['action'], {
        'type': 'direction',
        'direction': 'right',
      });
      events.add({'type': 'call_transport_disconnected'});
      await tester.pumpAndSettle();
      expect(find.textContaining('Waiting for a fresh board'), findsOneWidget);
      final beforeOfflineInput = commands.length;
      await tester.tap(find.byTooltip('Move left'));
      await tester.pump();
      expect(commands, hasLength(beforeOfflineInput));
      events.add({'type': 'chat_transport_reconnected'});
      await tester.pumpAndSettle();
      expect(commands.last, {'type': 'snake_sync', 'gameId': 'snake-fixture'});
      expect(find.text('You won!'), findsOneWidget);
      await tester.tap(find.text('Done'));
      await tester.pumpAndSettle();
      expect(find.text('Invite'), findsOneWidget);
    },
  );
}
