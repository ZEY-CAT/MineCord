import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecord_api.dart';
import 'native_online_snake.dart';
import 'native_snake.dart';

class NativeOnlineSnakeScreen extends StatefulWidget {
  const NativeOnlineSnakeScreen({super.key, required this.controller});
  final NativeOnlineSnakeController controller;
  @override
  State<NativeOnlineSnakeScreen> createState() =>
      _NativeOnlineSnakeScreenState();
}

class _NativeOnlineSnakeScreenState extends State<NativeOnlineSnakeScreen> {
  late Future<List<MineCordRecord>> _friends = widget.controller.api
      .fetchFriends();

  KeyEventResult _key(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent || widget.controller.game == null)
      return KeyEventResult.ignored;
    final direction = switch (event.logicalKey) {
      LogicalKeyboardKey.arrowUp ||
      LogicalKeyboardKey.keyW => SnakeDirection.up,
      LogicalKeyboardKey.arrowDown ||
      LogicalKeyboardKey.keyS => SnakeDirection.down,
      LogicalKeyboardKey.arrowLeft ||
      LogicalKeyboardKey.keyA => SnakeDirection.left,
      LogicalKeyboardKey.arrowRight ||
      LogicalKeyboardKey.keyD => SnakeDirection.right,
      _ => null,
    };
    if (direction == null) return KeyEventResult.ignored;
    unawaited(widget.controller.steer(direction));
    return KeyEventResult.handled;
  }

  Widget _direction(SnakeDirection direction, IconData icon, bool enabled) =>
      IconButton.filledTonal(
        tooltip: 'Move ${direction.name}',
        onPressed: enabled
            ? () => unawaited(widget.controller.steer(direction))
            : null,
        icon: Icon(icon),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Online Snake')),
    body: Focus(
      autofocus: true,
      onKeyEvent: _key,
      child: SafeArea(
        child: ListenableBuilder(
          listenable: widget.controller,
          builder: (context, _) {
            final controller = widget.controller;
            final game = controller.game, invitation = controller.invitation;
            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (controller.busy) const LinearProgressIndicator(),
                if (controller.notice case final notice?)
                  Semantics(liveRegion: true, child: Text(notice)),
                if (game != null) ...[
                  Text(
                    'You: ${game.you.score} · ${game.friendName}: ${game.friend.score}',
                  ),
                  if (game.finished)
                    Text(
                      game.winner == null
                          ? 'Draw'
                          : game.winner == controller.username
                          ? 'You won!'
                          : '${game.friendName} won.',
                    ),
                  if (!game.finished && !game.you.alive)
                    const Text('You crashed. Waiting for the round to end.'),
                  const SizedBox(height: 8),
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 460),
                      child: AspectRatio(
                        aspectRatio: 1,
                        child: RepaintBoundary(
                          child: CustomPaint(
                            key: const Key('online-snake-board'),
                            painter: _OnlineSnakeBoard(game),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (!game.finished)
                    Wrap(
                      spacing: 8,
                      alignment: WrapAlignment.center,
                      children: [
                        _direction(
                          SnakeDirection.left,
                          Icons.arrow_back,
                          controller.connected && game.you.alive,
                        ),
                        _direction(
                          SnakeDirection.up,
                          Icons.arrow_upward,
                          controller.connected && game.you.alive,
                        ),
                        _direction(
                          SnakeDirection.down,
                          Icons.arrow_downward,
                          controller.connected && game.you.alive,
                        ),
                        _direction(
                          SnakeDirection.right,
                          Icons.arrow_forward,
                          controller.connected && game.you.alive,
                        ),
                      ],
                    ),
                  TextButton(
                    onPressed: controller.busy ? null : controller.leave,
                    child: Text(game.finished ? 'Done' : 'Leave match'),
                  ),
                ] else if (invitation != null) ...[
                  Text(
                    invitation.incoming
                        ? '${invitation.friend} invited you to Snake.'
                        : 'Waiting for ${invitation.friend} to accept.',
                  ),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (invitation.incoming)
                        FilledButton(
                          onPressed: controller.busy ? null : controller.accept,
                          child: const Text('Accept Snake invite'),
                        ),
                      TextButton(
                        onPressed: controller.busy ? null : controller.decline,
                        child: Text(
                          invitation.incoming ? 'Decline' : 'Cancel invite',
                        ),
                      ),
                    ],
                  ),
                ] else ...[
                  const Text(
                    'Invite an online friend. Both players share the server’s board and scores.',
                  ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: controller.busy
                          ? null
                          : () => setState(
                              () => _friends = controller.api.fetchFriends(),
                            ),
                      child: const Text('Refresh friends'),
                    ),
                  ),
                  FutureBuilder<List<MineCordRecord>>(
                    future: _friends,
                    builder: (context, snapshot) {
                      if (snapshot.hasError)
                        return const Text(
                          'Could not load friends. Try Refresh friends.',
                        );
                      if (!snapshot.hasData)
                        return const LinearProgressIndicator();
                      final friends = snapshot.requireData
                          .where(
                            (friend) =>
                                friend['isFriend'] == true &&
                                friend['username'] is String,
                          )
                          .toList();
                      if (friends.isEmpty)
                        return const Text(
                          'Add a MineCord friend to play online.',
                        );
                      return Column(
                        children: [
                          for (final friend in friends)
                            ListTile(
                              title: Text(
                                friend['displayName'] is String
                                    ? friend['displayName'] as String
                                    : friend['username'] as String,
                              ),
                              trailing: TextButton(
                                onPressed: controller.busy
                                    ? null
                                    : () => unawaited(
                                        controller.invite(
                                          friend['username'] as String,
                                        ),
                                      ),
                                child: const Text('Invite'),
                              ),
                            ),
                        ],
                      );
                    },
                  ),
                ],
              ],
            );
          },
        ),
      ),
    ),
  );
}

class _OnlineSnakeBoard extends CustomPainter {
  _OnlineSnakeBoard(this.game);
  final OnlineSnakeFrame game;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = const Color(0xff182820);
    canvas.drawRect(Offset.zero & size, paint);
    final step = size.width / game.boardSize;
    void cell(SnakeCell point) => canvas.drawRect(
      Rect.fromLTWH(
        point.x * step,
        point.y * step,
        step,
        step,
      ).deflate(step * .06),
      paint,
    );
    if (game.food case final food?) {
      paint.color = const Color(0xffffcc4d);
      cell(food);
    }
    paint.color = game.friend.alive
        ? const Color(0xffff859c)
        : const Color(0xff9b626f);
    for (final point in game.friend.body) {
      cell(point);
    }
    paint.color = game.you.alive
        ? const Color(0xff86e26d)
        : const Color(0xff577755);
    for (final point in game.you.body) {
      cell(point);
    }
  }

  @override
  bool shouldRepaint(covariant _OnlineSnakeBoard oldDelegate) =>
      !identical(oldDelegate.game, game);
}
