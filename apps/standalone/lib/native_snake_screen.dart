import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'native_snake.dart';

class NativeSnakeScreen extends StatefulWidget {
  const NativeSnakeScreen({super.key});

  @override
  State<NativeSnakeScreen> createState() => _NativeSnakeScreenState();
}

class _NativeSnakeScreenState extends State<NativeSnakeScreen>
    with WidgetsBindingObserver {
  final _game = NativeSnake();
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed &&
        _game.phase == SnakePhase.playing) {
      _pause();
    }
  }

  void _startClock() {
    _timer?.cancel();
    _timer = Timer.periodic(NativeSnake.tickLength, (timer) {
      setState(_game.tick);
      if (_game.phase != SnakePhase.playing) {
        timer.cancel();
        _timer = null;
      }
    });
  }

  void _start() {
    if (!_game.start()) return;
    setState(() {});
    _startClock();
  }

  void _pause() {
    _timer?.cancel();
    _timer = null;
    setState(_game.pause);
  }

  void _resume() {
    setState(_game.resume);
    _startClock();
  }

  void _steer(SnakeDirection direction) {
    final wasReady = _game.phase == SnakePhase.ready;
    if (_game.steer(direction) && wasReady) {
      setState(() {});
      _startClock();
    }
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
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
    if (direction != null &&
        (_game.phase == SnakePhase.ready ||
            _game.phase == SnakePhase.playing)) {
      _steer(direction);
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.escape &&
        _game.phase == SnakePhase.playing) {
      _pause();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  Widget _direction(String label, IconData icon, SnakeDirection direction) =>
      IconButton.filledTonal(
        tooltip: 'Move $label',
        constraints: const BoxConstraints.tightFor(width: 48, height: 48),
        onPressed:
            _game.phase == SnakePhase.ready || _game.phase == SnakePhase.playing
            ? () => _steer(direction)
            : null,
        icon: Icon(icon),
      );

  @override
  Widget build(BuildContext context) {
    final phaseLabel = switch (_game.phase) {
      SnakePhase.ready => 'Ready. Press a direction or Start.',
      SnakePhase.playing => 'Playing',
      SnakePhase.paused => 'Paused',
      SnakePhase.gameOver => 'Game over',
      SnakePhase.won => 'Board cleared!',
    };
    final colors = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(title: const Text('Snake')),
      body: Focus(
        autofocus: true,
        onKeyEvent: _onKey,
        child: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              // Keep the direction buttons visible on typical small windows.
              // Scroll remains available for larger text or very short windows.
              final boardExtent = math
                  .min(
                    (constraints.maxHeight - 235).clamp(80, 420),
                    (constraints.maxWidth - 32).clamp(0, 420),
                  )
                  .toDouble();
              return SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 420),
                    child: Column(
                      children: [
                        const Text('Solo game · No internet needed'),
                        const SizedBox(height: 12),
                        Semantics(
                          liveRegion: true,
                          child: Text(
                            '$phaseLabel · Score: ${_game.score} · Session best: ${_game.best}',
                            textAlign: TextAlign.center,
                          ),
                        ),
                        const SizedBox(height: 12),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(12),
                          child: RepaintBoundary(
                            child: SizedBox.square(
                              dimension: boardExtent,
                              child: ColoredBox(
                                color: colors.surfaceContainerHighest,
                                child: CustomPaint(
                                  painter: _SnakeBoard(
                                    game: _game,
                                    snake: colors.primary,
                                    head: colors.onPrimary,
                                    food: colors.error,
                                    grid: colors.outline.withValues(
                                      alpha: 0.18,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 12),
                        Wrap(
                          alignment: WrapAlignment.center,
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            switch (_game.phase) {
                              SnakePhase.playing => FilledButton(
                                onPressed: _pause,
                                child: const Text('Pause'),
                              ),
                              SnakePhase.paused => FilledButton(
                                onPressed: _resume,
                                child: const Text('Resume'),
                              ),
                              _ => FilledButton(
                                onPressed: _start,
                                child: Text(
                                  _game.phase == SnakePhase.ready
                                      ? 'Start'
                                      : 'Play again',
                                ),
                              ),
                            },
                            _direction(
                              'left',
                              Icons.arrow_back,
                              SnakeDirection.left,
                            ),
                            _direction(
                              'up',
                              Icons.arrow_upward,
                              SnakeDirection.up,
                            ),
                            _direction(
                              'down',
                              Icons.arrow_downward,
                              SnakeDirection.down,
                            ),
                            _direction(
                              'right',
                              Icons.arrow_forward,
                              SnakeDirection.right,
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        const Text(
                          'Use the direction buttons, arrow keys, or WASD.',
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

class _SnakeBoard extends CustomPainter {
  _SnakeBoard({
    required this.game,
    required this.snake,
    required this.head,
    required this.food,
    required this.grid,
  });

  final NativeSnake game;
  final Color snake;
  final Color head;
  final Color food;
  final Color grid;

  @override
  void paint(Canvas canvas, Size size) {
    final side = size.shortestSide;
    final tile = side / game.boardSize;
    final gridPaint = Paint()
      ..color = grid
      ..strokeWidth = 0.5;
    for (var index = 1; index < game.boardSize; index++) {
      final line = index * tile;
      canvas.drawLine(Offset(line, 0), Offset(line, side), gridPaint);
      canvas.drawLine(Offset(0, line), Offset(side, line), gridPaint);
    }
    if (game.food case final cell?) {
      canvas.drawCircle(
        Offset((cell.x + 0.5) * tile, (cell.y + 0.5) * tile),
        tile * 0.36,
        Paint()..color = food,
      );
    }
    final bodyPaint = Paint()..color = snake;
    final inset = tile * 0.08;
    for (final cell in game.body) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(
            cell.x * tile + inset,
            cell.y * tile + inset,
            tile - 2 * inset,
            tile - 2 * inset,
          ),
          Radius.circular(inset),
        ),
        bodyPaint,
      );
    }
    final first = game.body.first;
    canvas.drawCircle(
      Offset((first.x + 0.5) * tile, (first.y + 0.5) * tile),
      tile * 0.15,
      Paint()..color = head,
    );
  }

  @override
  bool shouldRepaint(covariant _SnakeBoard oldDelegate) => true;
}
