import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_online_paintball.dart';
import 'package:minecord_standalone/native_online_paintball_screen.dart';

const invitation = {
  'type': 'game_invite',
  'gameType': 'paintball',
  'gameId': 'paint-fixture',
  'inviteId': 'paint-invitation',
  'from': 'Friend',
};

MineCordRecord board({bool finished = false, int hp = 100, int ammo = 10}) => {
  'type': 'game_state',
  'gameType': 'paintball',
  'gameId': 'paint-fixture',
  'state': finished ? 'finished' : 'playing',
  if (finished) 'winner': 'Tester',
  'gameData': {
    'mapWidth': 800,
    'mapHeight': 600,
    'players': {
      'Tester': {
        'x': 100,
        'y': 100,
        'angle': 0,
        'hp': hp,
        'ammo': ammo,
        'score': finished ? 100 : 0,
        'alive': true,
      },
      'Friend': {
        'x': 700,
        'y': 500,
        'angle': 3.14,
        'hp': finished ? 0 : 100,
        'ammo': 10,
        'score': 0,
        'alive': !finished,
      },
    },
    'obstacles': [
      {'x': 200, 'y': 40, 'width': 35, 'height': 70},
    ],
    'projectiles': [
      {'x': 250, 'y': 85, 'owner': 'Tester'},
    ],
  },
};

void main() {
  test(
    'parses both players, cover and paintballs, without unauthorized or malformed boards',
    () {
      final parsed = OnlinePaintballFrame.parse(
        board(hp: 75, ammo: 9),
        'Tester',
      )!;
      expect(parsed.you.hp, 75);
      expect(parsed.you.ammo, 9);
      expect(parsed.cover.single.width, 35);
      expect(parsed.shots.single.own, isTrue);
      expect(OnlinePaintballFrame.parse(board(), 'Outsider'), isNull);
      expect(OnlinePaintballFrame.parse(board(ammo: -1), 'Tester'), isNull);
      expect(
        OnlinePaintballFrame.parse({
          ...board(),
          'gameType': 'flappy',
        }, 'Tester'),
        isNull,
      );
    },
  );

  testWidgets(
    'accepted online arena sends keyboard and pointer controls and shows only server-confirmed scores',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(810, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final events = StreamController<MineCordRecord>.broadcast();
      final sent = <MineCordRecord>[];
      final api = NativeOnlinePaintball(
        events: events.stream,
        fetchFriends: () async => [
          {'username': 'Friend', 'isFriend': true},
          {'username': 'Outsider', 'isFriend': false},
        ],
        exchange: (request, match) async {
          sent.add(request);
          expect(request, {
            'type': 'game_accept',
            'inviteId': 'paint-invitation',
          });
          expect(match(board()), isTrue);
          return board();
        },
        send: (request) async {
          sent.add(request);
          if (request['type'] == 'paintball_sync')
            events.add(board(finished: true, hp: 75, ammo: 9));
        },
        supportsSync: () => true,
      );
      final controller = NativeOnlinePaintballController(
        api,
        username: 'Tester',
      );
      addTearDown(() async {
        controller.dispose();
        await events.close();
      });
      await tester.pumpWidget(
        MaterialApp(home: NativeOnlinePaintballScreen(controller: controller)),
      );
      await tester.pumpAndSettle();
      expect(find.text('Friend'), findsOneWidget);
      expect(find.text('Outsider'), findsNothing);
      events.add({...invitation, 'gameType': 'snake'});
      await tester.pump();
      expect(controller.hasIncomingInvite, isFalse);
      events.add(invitation);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Accept Paintball invite'));
      await tester.pumpAndSettle();
      await tester.sendKeyDownEvent(LogicalKeyboardKey.keyD);
      await tester.pump(const Duration(milliseconds: 130));
      expect((sent.last['action'] as Map)['right'], isTrue);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.keyD);
      expect((sent.last['action'] as Map)['right'], isFalse);
      final beforeIdle = sent.length;
      await tester.pump(const Duration(milliseconds: 300));
      expect(sent, hasLength(beforeIdle), reason: 'no idle control polling');
      await tester.tap(find.byKey(const Key('online-paintball-board')));
      await tester.pump();
      expect((sent.last['action'] as Map)['shoot'], isTrue);
      expect(
        controller.game!.you.ammo,
        10,
        reason: 'never predicts ammunition',
      );
      events.add(board(hp: 75, ammo: 9));
      await tester.pumpAndSettle();
      expect(find.text('You: 75 HP · 9 paintballs · 0 points'), findsOneWidget);
      events.add({'type': 'call_transport_disconnected'});
      await tester.pumpAndSettle();
      final beforeOffline = sent.length;
      await tester.tap(find.byKey(const Key('online-paintball-board')));
      expect(sent, hasLength(beforeOffline));
      events.add({'type': 'chat_transport_reconnected'});
      await tester.pumpAndSettle();
      expect(sent.last, {'type': 'paintball_sync', 'gameId': 'paint-fixture'});
      expect(find.text('You won!'), findsOneWidget);
      expect(
        find.text('You: 75 HP · 9 paintballs · 100 points'),
        findsOneWidget,
      );
    },
  );
}
