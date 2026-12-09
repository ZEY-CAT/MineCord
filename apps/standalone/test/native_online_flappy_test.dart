import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_online_flappy.dart';
import 'package:minecord_standalone/native_online_flappy_screen.dart';

const offer = {
  'type': 'game_invite',
  'gameType': 'flappy',
  'gameId': 'flappy-fixture',
  'inviteId': 'invite-fixture',
  'from': 'Friend',
};
MineCordRecord board({
  int frame = 0,
  bool finished = false,
  num height = 300,
}) => {
  'type': 'game_state',
  'gameType': 'flappy',
  'gameId': 'flappy-fixture',
  'state': finished ? 'finished' : 'playing',
  if (finished) 'winner': 'Tester',
  'gameData': {
    'frameCount': frame,
    'birds': {
      'Tester': {
        'x': 80,
        'y': height,
        'score': frame == 0 ? 0 : 1,
        'alive': !finished,
      },
      'Friend': {'x': 80, 'y': 350, 'score': 0, 'alive': !finished},
    },
    'pipes': [
      {'x': 350, 'topHeight': 180, 'bottomY': 330},
    ],
  },
};
void main() {
  test(
    'rejects malformed game boards and boards not containing the signed-in player',
    () {
      expect(OnlineFlappyFrame.parse(board(), 'Outsider'), isNull);
      expect(
        OnlineFlappyFrame.parse(board(height: double.infinity), 'Tester'),
        isNull,
      );
      expect(
        OnlineFlappyFrame.parse({...board(), 'gameType': 'snake'}, 'Tester'),
        isNull,
      );
      expect(
        OnlineFlappyFrame.parse(board(), 'Tester')!.pipes.single.bottom,
        330,
      );
    },
  );

  testWidgets(
    'keyboard and touch Flappy use only confirmed state and rejoin at the final result',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(810, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final events = StreamController<MineCordRecord>.broadcast();
      final commands = <MineCordRecord>[];
      final api = NativeOnlineFlappy(
        events: events.stream,
        fetchFriends: () async => [
          {'username': 'Friend', 'isFriend': true},
          {'username': 'Outsider', 'isFriend': false},
        ],
        exchange: (request, match) async {
          commands.add(request);
          expect(request, {
            'type': 'game_accept',
            'inviteId': 'invite-fixture',
          });
          expect(match(board()), isTrue);
          return board();
        },
        send: (request) async {
          commands.add(request);
          if (request['type'] == 'flappy_sync')
            events.add(board(frame: 2, finished: true));
        },
        supportsSync: () => true,
      );
      final controller = NativeOnlineFlappyController(api, username: 'Tester');
      addTearDown(() async {
        controller.dispose();
        await events.close();
      });
      await tester.pumpWidget(
        MaterialApp(home: NativeOnlineFlappyScreen(controller: controller)),
      );
      await tester.pumpAndSettle();
      expect(find.text('Friend'), findsOneWidget);
      expect(find.text('Outsider'), findsNothing);
      events.add({...offer, 'gameType': 'snake'});
      await tester.pump();
      expect(controller.hasIncomingInvite, isFalse);
      events.add(offer);
      await tester.pumpAndSettle();
      expect(controller.hasIncomingInvite, isTrue);
      await tester.tap(find.text('Accept Flappy invite'));
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.space);
      await tester.tap(find.byKey(const Key('online-flappy-board')));
      await tester.pump();
      expect(commands, hasLength(2));
      expect(commands.last, {
        'type': 'game_action',
        'gameId': 'flappy-fixture',
        'action': {'type': 'flap'},
      });
      expect(controller.game!.you.y, 300);
      events.add(board(frame: 1, height: 283));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('online-flappy-board')));
      await tester.pump();
      expect(commands, hasLength(3));
      expect(controller.game!.you.y, 283);
      events.add({'type': 'call_transport_disconnected'});
      await tester.pumpAndSettle();
      await tester.tap(find.text('Flap'));
      expect(commands, hasLength(3));
      events.add({'type': 'chat_transport_reconnected'});
      await tester.pumpAndSettle();
      expect(commands.last, {
        'type': 'flappy_sync',
        'gameId': 'flappy-fixture',
      });
      expect(find.text('You won!'), findsOneWidget);
      await tester.tap(find.text('Done'));
      await tester.pumpAndSettle();
      expect(find.text('Invite'), findsOneWidget);
    },
  );
}
