import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'minecord_api.dart';
import 'native_online_paintball.dart';

class NativeOnlinePaintballScreen extends StatefulWidget {
  const NativeOnlinePaintballScreen({super.key, required this.controller});
  final NativeOnlinePaintballController controller;
  @override
  State<NativeOnlinePaintballScreen> createState() =>
      _NativeOnlinePaintballScreenState();
}

class _NativeOnlinePaintballScreenState
    extends State<NativeOnlinePaintballScreen>
    with WidgetsBindingObserver {
  late Future<List<MineCordRecord>> _friends = widget.controller.api
      .fetchFriends();
  final _focus = FocusNode();
  final _keys = <LogicalKeyboardKey>{};
  final _touch = <int, OnlinePaintballDirection>{};
  Timer? _heartbeat;
  double _angle = 0;
  bool _visible = true;

  static final _keyDirection = {
    LogicalKeyboardKey.keyW: OnlinePaintballDirection.up,
    LogicalKeyboardKey.arrowUp: OnlinePaintballDirection.up,
    LogicalKeyboardKey.keyS: OnlinePaintballDirection.down,
    LogicalKeyboardKey.arrowDown: OnlinePaintballDirection.down,
    LogicalKeyboardKey.keyA: OnlinePaintballDirection.left,
    LogicalKeyboardKey.arrowLeft: OnlinePaintballDirection.left,
    LogicalKeyboardKey.keyD: OnlinePaintballDirection.right,
    LogicalKeyboardKey.arrowRight: OnlinePaintballDirection.right,
  };

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.controller.addListener(_stopIfFinished);
    final state = WidgetsBinding.instance.lifecycleState;
    _visible = state == null || state == AppLifecycleState.resumed;
  }

  void _stopIfFinished() {
    if (!canPlay) _stop(send: false);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) _stop();
    _visible = state == AppLifecycleState.resumed;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.controller.removeListener(_stopIfFinished);
    _stop();
    _focus.dispose();
    super.dispose();
  }

  bool get canPlay {
    final controller = widget.controller;
    final game = controller.game;
    return _visible &&
        controller.connected &&
        game != null &&
        !game.finished &&
        game.you.alive;
  }

  void _transmit({bool shoot = false, bool reload = false}) {
    if (!canPlay) return;
    final held = {..._keys.map((key) => _keyDirection[key]!), ..._touch.values};
    unawaited(
      widget.controller.controls(
        PaintballInput(
          _angle,
          up: held.contains(OnlinePaintballDirection.up),
          down: held.contains(OnlinePaintballDirection.down),
          left: held.contains(OnlinePaintballDirection.left),
          right: held.contains(OnlinePaintballDirection.right),
          shoot: shoot,
          reload: reload,
        ),
      ),
    );
  }

  void _movement() {
    _transmit();
    if (!canPlay || (_keys.isEmpty && _touch.isEmpty)) {
      _heartbeat?.cancel();
      _heartbeat = null;
    } else {
      _heartbeat ??= Timer.periodic(
        const Duration(milliseconds: 120),
        (_) => _transmit(),
      );
    }
  }

  void _stop({bool send = true}) {
    final held = _keys.isNotEmpty || _touch.isNotEmpty;
    _heartbeat?.cancel();
    _heartbeat = null;
    _keys.clear();
    _touch.clear();
    if (held && send) _transmit();
  }

  KeyEventResult _key(FocusNode _, KeyEvent event) {
    if (!canPlay) return KeyEventResult.ignored;
    final key = event.logicalKey;
    if (_keyDirection.containsKey(key)) {
      if (event is KeyDownEvent && _keys.add(key)) _movement();
      if (event is KeyUpEvent && _keys.remove(key)) _movement();
      return KeyEventResult.handled;
    }
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (key == LogicalKeyboardKey.space) {
      _transmit(shoot: true);
    } else if (key == LogicalKeyboardKey.keyR) {
      _transmit(reload: true);
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Widget _direction(OnlinePaintballDirection direction, IconData icon) =>
      Listener(
        key: ValueKey('online-paintball-${direction.name}'),
        behavior: HitTestBehavior.opaque,
        onPointerDown: (event) {
          if (!canPlay) return;
          _touch[event.pointer] = direction;
          _movement();
        },
        onPointerUp: (event) {
          if (_touch.remove(event.pointer) != null) _movement();
        },
        onPointerCancel: (event) {
          if (_touch.remove(event.pointer) != null) _movement();
        },
        child: SizedBox(
          width: 48,
          height: 48,
          child: Tooltip(message: 'Move ${direction.name}', child: Icon(icon)),
        ),
      );

  Widget _board(OnlinePaintballFrame game) => AspectRatio(
    aspectRatio: 4 / 3,
    child: LayoutBuilder(
      builder: (context, constraints) {
        void aim(Offset point) {
          if (!canPlay ||
              constraints.maxWidth <= 0 ||
              constraints.maxHeight <= 0)
            return;
          final x = point.dx * 800 / constraints.maxWidth - game.you.x;
          final y = point.dy * 600 / constraints.maxHeight - game.you.y;
          if (x != 0 || y != 0) _angle = math.atan2(y, x);
        }

        return MouseRegion(
          onHover: (event) => aim(event.localPosition),
          child: GestureDetector(
            key: const Key('online-paintball-board'),
            onTapUp: (event) {
              if (!canPlay) return;
              _focus.requestFocus();
              aim(event.localPosition);
              _transmit(shoot: true);
            },
            child: RepaintBoundary(
              child: CustomPaint(painter: _OnlinePaintballBoard(game)),
            ),
          ),
        );
      },
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Online Paintball')),
    body: Focus(
      focusNode: _focus,
      autofocus: true,
      onFocusChange: (focused) {
        if (!focused) _stop();
      },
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
                    'You: ${game.you.hp} HP · ${game.you.ammo} paintballs · ${game.you.score} points',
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
                    const Text('Waiting for the match result.'),
                  Text(
                    '${game.friendName}: ${game.friend.hp} HP · ${game.friend.score} points',
                  ),
                  const SizedBox(height: 8),
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 560),
                      child: _board(game),
                    ),
                  ),
                  if (!game.finished)
                    Wrap(
                      alignment: WrapAlignment.center,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        _direction(
                          OnlinePaintballDirection.left,
                          Icons.arrow_back,
                        ),
                        _direction(
                          OnlinePaintballDirection.up,
                          Icons.arrow_upward,
                        ),
                        _direction(
                          OnlinePaintballDirection.down,
                          Icons.arrow_downward,
                        ),
                        _direction(
                          OnlinePaintballDirection.right,
                          Icons.arrow_forward,
                        ),
                        TextButton(
                          onPressed: canPlay
                              ? () => _transmit(reload: true)
                              : null,
                          child: const Text('Reload'),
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
                        ? '${invitation.friend} invited you to Paintball.'
                        : 'Waiting for ${invitation.friend} to accept.',
                  ),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (invitation.incoming)
                        FilledButton(
                          onPressed: controller.busy
                              ? null
                              : () async {
                                  await controller.accept();
                                  if (mounted) _focus.requestFocus();
                                },
                          child: const Text('Accept Paintball invite'),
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

class _OnlinePaintballBoard extends CustomPainter {
  _OnlinePaintballBoard(this.game);
  final OnlinePaintballFrame game;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 800, size.height / 600);
    final brush = Paint()..color = const Color(0xff26332a);
    canvas.drawRect(const Rect.fromLTWH(0, 0, 800, 600), brush);
    brush.color = const Color(0xff637365);
    for (final wall in game.cover) {
      canvas.drawRect(
        Rect.fromLTWH(wall.x, wall.y, wall.width, wall.height),
        brush,
      );
    }
    for (final shot in game.shots) {
      brush.color = shot.own
          ? const Color(0xffb5ed6c)
          : const Color(0xfff58abb);
      canvas.drawCircle(Offset(shot.x, shot.y), 5, brush);
    }
    void player(PaintballPlayer player, Color color) {
      final center = Offset(player.x, player.y);
      brush.color = color;
      canvas.drawCircle(center, 16, brush);
      if (player.alive) {
        brush.strokeWidth = 4;
        canvas.drawLine(
          center,
          center.translate(
            25 * math.cos(player.angle),
            25 * math.sin(player.angle),
          ),
          brush,
        );
      }
    }

    player(
      game.friend,
      game.friend.alive ? const Color(0xfff58abb) : const Color(0xff7f5d70),
    );
    player(
      game.you,
      game.you.alive ? const Color(0xffb5ed6c) : const Color(0xff5d7057),
    );
  }

  @override
  bool shouldRepaint(covariant _OnlinePaintballBoard oldDelegate) =>
      !identical(oldDelegate.game, game);
}
