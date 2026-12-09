import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecord_api.dart';
import 'native_online_flappy.dart';

class NativeOnlineFlappyScreen extends StatefulWidget {
  const NativeOnlineFlappyScreen({super.key, required this.controller});
  final NativeOnlineFlappyController controller;
  @override
  State<NativeOnlineFlappyScreen> createState() =>
      _NativeOnlineFlappyScreenState();
}

class _NativeOnlineFlappyScreenState extends State<NativeOnlineFlappyScreen> {
  late Future<List<MineCordRecord>> _friends = widget.controller.api
      .fetchFriends();

  KeyEventResult _key(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent ||
        widget.controller.game == null ||
        (event.logicalKey != LogicalKeyboardKey.space &&
            event.logicalKey != LogicalKeyboardKey.arrowUp))
      return KeyEventResult.ignored;
    unawaited(widget.controller.flap());
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Online Flappy')),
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
                      constraints: const BoxConstraints(maxWidth: 320),
                      child: AspectRatio(
                        aspectRatio: 2 / 3,
                        child: GestureDetector(
                          key: const Key('online-flappy-board'),
                          onTap:
                              !game.finished &&
                                  controller.connected &&
                                  game.you.alive
                              ? () => unawaited(controller.flap())
                              : null,
                          child: RepaintBoundary(
                            child: CustomPaint(
                              painter: _OnlineFlappyBoard(game),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (!game.finished)
                    FilledButton.tonal(
                      onPressed: controller.connected && game.you.alive
                          ? () => unawaited(controller.flap())
                          : null,
                      child: const Text('Flap'),
                    ),
                  TextButton(
                    onPressed: controller.busy ? null : controller.leave,
                    child: Text(game.finished ? 'Done' : 'Leave match'),
                  ),
                ] else if (invitation != null) ...[
                  Text(
                    invitation.incoming
                        ? '${invitation.friend} invited you to Flappy.'
                        : 'Waiting for ${invitation.friend} to accept.',
                  ),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (invitation.incoming)
                        FilledButton(
                          onPressed: controller.busy ? null : controller.accept,
                          child: const Text('Accept Flappy invite'),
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

class _OnlineFlappyBoard extends CustomPainter {
  _OnlineFlappyBoard(this.game);
  final OnlineFlappyFrame game;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 400, size.height / 600);
    final paint = Paint()..color = const Color(0xff70c5ce);
    canvas.drawRect(const Rect.fromLTWH(0, 0, 400, 600), paint);
    paint.color = const Color(0xff218348);
    for (final pipe in game.pipes) {
      canvas.drawRect(Rect.fromLTWH(pipe.x, 0, 60, pipe.top), paint);
      canvas.drawRect(
        Rect.fromLTWH(pipe.x, pipe.bottom, 60, 600 - pipe.bottom),
        paint,
      );
    }
    void bird(FlappyBird point, Color color) {
      if (!point.alive) return;
      paint.color = color;
      canvas.drawCircle(Offset(point.x, point.y), 15, paint);
      paint.color = Colors.black87;
      canvas.drawCircle(Offset(point.x + 5, point.y - 4), 4, paint);
    }

    bird(game.friend, const Color(0xff8d3dba));
    bird(game.you, const Color(0xfff7cd31));
  }

  @override
  bool shouldRepaint(covariant _OnlineFlappyBoard oldDelegate) =>
      !identical(oldDelegate.game, game);
}
