import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:minecord_standalone/minecord_api.dart';
import 'package:minecord_standalone/native_multiplayer.dart';
import 'package:minecord_standalone/native_multiplayer_screen.dart';

const chessFixtureInvite = {
  'type': 'game_invite',
  'gameType': 'chess',
  'gameId': 'game-1',
  'inviteId': 'invite-1',
  'from': 'friend',
};

MineCordRecord snapshot({
  String gameId = 'game-1',
  String color = 'black',
  String turn = 'b',
  bool moved = false,
  MineCordRecord? lastAction,
  List<Object?>? moveHistory,
}) => {
  'type': 'game_state',
  'gameType': 'chess',
  'gameId': gameId,
  'state': 'playing',
  'yourColor': color,
  'gameData': {
    'currentTurn': turn,
    if (moveHistory != null) 'moveHistory': moveHistory,
    'board': List.generate(
      8,
      (index) => switch (index) {
        0 => ['br', 'bn', 'bb', 'bq', 'bk', 'bb', 'bn', 'br'],
        1 => [moved ? null : 'bp', 'bp', 'bp', 'bp', 'bp', 'bp', 'bp', 'bp'],
        3 when moved => ['bp', null, null, null, null, null, null, null],
        6 => List.filled(8, 'wp'),
        7 => ['wr', 'wn', 'wb', 'wq', 'wk', 'wb', 'wn', 'wr'],
        _ => List.filled(8, null),
      },
    ),
  },
  if (lastAction != null) 'lastAction': lastAction,
};

class Fixture {
  Fixture() {
    transport = NativeMultiplayer(
      events: events.stream,
      fetchFriends: () async => [
        {
          'username': 'friend',
          'displayName': 'Fixture Friend',
          'isFriend': true,
        },
        {'username': 'stranger', 'isFriend': false},
      ],
      exchange: exchange,
      leave: (id) async => commands.add({'type': 'game_leave', 'gameId': id}),
    );
    controller = NativeMultiplayerController(transport, username: 'tester');
  }
  final events = StreamController<MineCordRecord>.broadcast();
  final commands = <MineCordRecord>[];
  late NativeMultiplayer transport;
  late NativeMultiplayerController controller;
  Completer<MineCordRecord>? pending;

  Future<MineCordRecord> exchange(
    MineCordRecord command,
    bool Function(MineCordRecord) matches,
  ) async {
    commands.add(command);
    if (command['type'] == 'game_invite') {
      final reply = {
        'type': 'game_invite_sent',
        'opponent': command['opponent'],
        'gameId': 'game-1',
        'inviteId': 'invite-1',
      };
      expect(matches({...reply, 'opponent': 'someone_else'}), isFalse);
      expect(matches(reply), isTrue);
      return reply;
    }
    if (command['type'] == 'game_decline') {
      final reply = {
        'type': 'game_invite_declined',
        'inviteId': command['inviteId'],
      };
      expect(matches({...reply, 'inviteId': 'another-invite'}), isFalse);
      expect(matches(reply), isTrue);
      return reply;
    }
    if (command['type'] == 'game_accept') {
      expect(matches(snapshot(gameId: 'other-game')), isFalse);
      final reply = snapshot();
      expect(matches(reply), isTrue);
      return reply;
    }
    expect(command['type'], 'game_action');
    final action = command['action'] as MineCordRecord;
    expect(
      matches(snapshot(lastAction: {'by': 'friend', 'action': action})),
      isFalse,
    );
    expect(
      matches(
        snapshot(
          gameId: 'other',
          lastAction: {'by': 'tester', 'action': action},
        ),
      ),
      isFalse,
    );
    expect(
      matches(
        snapshot(
          lastAction: {
            'by': 'tester',
            'action': {
              'type': 'move',
              'from': {'row': 2, 'col': 0},
              'to': {'row': 3, 'col': 0},
            },
          },
        ),
      ),
      isFalse,
    );
    pending = Completer<MineCordRecord>();
    final reply = await pending!.future;
    expect(matches(reply), isTrue);
    return reply;
  }

  void dispose() {
    controller.dispose();
    unawaited(events.close());
  }
}

void main() {
  test(
    'display clock only charges the active turn and never goes negative',
    () {
      final clock = ChessClock.fromData(
        {
          'whiteTime': 600,
          'blackTime': 35.5,
          'lastMoveTime': 1000,
          'timersRunning': true,
        },
        'b',
        playing: true,
      )!;
      expect(clock.remaining('b', 6000), 31);
      expect(clock.remaining('w', 6000), 600);
      expect(clock.remaining('b', 99999), 0);
      expect(clock.remaining('b', 0), 36);
    },
  );

  test(
    'validates whole board and converts display square without flipping server coordinates',
    () {
      expect(
        ChessSnapshot.fromFrame({
          ...snapshot(),
          'gameData': {'board': [], 'currentTurn': 'w'},
        }),
        isNull,
      );
      final board = ChessSnapshot.fromFrame(snapshot())!;
      expect(board.squareAt(0), (row: 7, col: 7));
      expect(board.squareAt(63), (row: 0, col: 0));
      expect(board.pieceAt((row: 1, col: 0)), 'bp');
      expect(board.yourTurn, isTrue);
      expect(ChessSnapshot.fromFrame(snapshot(color: 'white'))!.squareAt(0), (
        row: 0,
        col: 0,
      ));
      expect(
        NativeMultiplayer.move(
          (row: 1, col: 0),
          (row: 0, col: 0),
          promotion: 'n',
        ),
        {
          'type': 'move',
          'from': {'row': 1, 'col': 0},
          'to': {'row': 0, 'col': 0},
          'promotion': 'n',
        },
      );
    },
  );

  test('formats a bounded, immutable history from confirmed server moves', () {
    final pawn = {
      'from': {'row': 1, 'col': 0},
      'to': {'row': 0, 'col': 1},
      'piece': 'wp',
      'captured': 'br',
      'promotion': 'n',
    };
    final castle = {
      'from': {'row': 0, 'col': 4},
      'to': {'row': 0, 'col': 2},
      'piece': 'bk',
      'castle': true,
    };
    final moves = [...List.filled(30, pawn), castle];
    final game = ChessSnapshot.fromFrame(snapshot(moveHistory: moves))!;
    expect(game.history, hasLength(12));
    expect(game.history.first.ply, 20);
    expect(game.history.first.label, 'a7×b8=N');
    expect(game.lastMove!.label, 'O-O-O');
    expect(game.lastMove!.to, (row: 0, col: 2));
    expect(() => game.history.clear(), throwsUnsupportedError);
    expect(
      ChessSnapshot.fromFrame(
        snapshot(moveHistory: [...moves, 'malformed']),
      )!.lastMove,
      isNull,
    );
  });

  testWidgets(
    'invites only accepted friends, cancels the right invite, and ignores non-chess invites',
    (tester) async {
      final fixture = Fixture();
      addTearDown(fixture.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: NativeMultiplayerScreen(controller: fixture.controller),
        ),
      );
      await tester.pumpAndSettle();
      fixture.events.add({...chessFixtureInvite, 'gameType': 'snake'});
      await tester.pump();
      expect(find.text('Fixture Friend'), findsOneWidget);
      expect(find.text('stranger'), findsNothing);
      await tester.tap(find.text('Invite'));
      await tester.pumpAndSettle();
      expect(fixture.commands.single, {
        'type': 'game_invite',
        'gameType': 'chess',
        'opponent': 'friend',
      });
      expect(find.text('Waiting for friend to accept.'), findsOneWidget);
      await tester.tap(find.text('Cancel invite'));
      await tester.pumpAndSettle();
      expect(fixture.commands.last, {
        'type': 'game_decline',
        'inviteId': 'invite-1',
      });
      expect(find.text('Invite'), findsOneWidget);
    },
  );

  testWidgets(
    'accepts an incoming game, waits for authoritative move, and handles opponent leave',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(800, 1024));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final fixture = Fixture();
      addTearDown(fixture.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: NativeMultiplayerScreen(controller: fixture.controller),
        ),
      );
      await tester.pumpAndSettle();
      fixture.events.add(chessFixtureInvite);
      await tester.pumpAndSettle();
      expect(fixture.controller.hasIncomingInvite, isTrue);
      await tester.tap(find.text('Accept chess invite'));
      await tester.pumpAndSettle();
      expect(fixture.commands.single, {
        'type': 'game_accept',
        'inviteId': 'invite-1',
      });
      expect(find.text('Your turn · You play black'), findsOneWidget);
      // A fresh authoritative frame invalidates a selection from the old board.
      await tester.tap(find.byKey(const ValueKey('chess-a7')));
      fixture.events.add(snapshot());
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('chess-a5')));
      expect(fixture.commands, hasLength(1));

      await tester.tap(find.byKey(const ValueKey('chess-a7')));
      await tester.tap(find.byKey(const ValueKey('chess-a5')));
      await tester.pump();
      final sent = fixture.commands.last;
      expect(sent, {
        'type': 'game_action',
        'gameId': 'game-1',
        'action': {
          'type': 'move',
          'from': {'row': 1, 'col': 0},
          'to': {'row': 3, 'col': 0},
        },
      });
      expect(fixture.controller.game!.pieceAt((row: 1, col: 0)), 'bp');
      expect(fixture.controller.game!.pieceAt((row: 3, col: 0)), isNull);
      fixture.events.add(snapshot(gameId: 'other-game', moved: true));
      await tester.pump();
      expect(fixture.controller.game!.pieceAt((row: 3, col: 0)), isNull);
      final reply = snapshot(
        turn: 'w',
        moved: true,
        lastAction: {'by': 'tester', 'action': sent['action']},
        moveHistory: [
          {
            'from': {'row': 6, 'col': 4},
            'to': {'row': 5, 'col': 4},
            'piece': 'wp',
          },
          {
            'from': {'row': 1, 'col': 0},
            'to': {'row': 3, 'col': 0},
            'piece': 'bp',
          },
        ],
      );
      fixture.events.add(reply);
      fixture.pending!.complete(reply);
      await tester.pumpAndSettle();
      expect(find.text('Opponent’s turn · You play black'), findsOneWidget);
      expect(find.text('Last move: a7–a5'), findsOneWidget);
      await tester.ensureVisible(find.text('Last move: a7–a5'));
      await tester.tap(find.text('Last move: a7–a5'));
      await tester.pumpAndSettle();
      expect(find.text('1. Black · a7–a5'), findsOneWidget);
      expect(fixture.controller.game!.pieceAt((row: 3, col: 0)), 'bp');
      fixture.events.add({'type': 'game_leave', 'gameId': 'other-game'});
      await tester.pumpAndSettle();
      expect(fixture.controller.game, isNotNull);
      fixture.events.add({'type': 'game_leave', 'gameId': 'game-1'});
      await tester.pumpAndSettle();
      expect(
        find.text('The other player left the chess match.'),
        findsOneWidget,
      );
      expect(fixture.controller.game, isNull);
    },
  );
}
