import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'native_paintball.dart';

class NativePaintballScreen extends StatefulWidget {
  const NativePaintballScreen({super.key});

  @override
  State<NativePaintballScreen> createState() => _NativePaintballScreenState();
}

class _NativePaintballScreenState extends State<NativePaintballScreen>
    with WidgetsBindingObserver {
  final _game = NativePaintball();
  final _paint = ValueNotifier(0);
  final _keys = <LogicalKeyboardKey>{};
  final _touch = <int, PaintballDirection>{};
  final _input = FocusNode();
  Timer? _clock;
  bool _visible = true;

  static final _directions = {
    LogicalKeyboardKey.keyW: PaintballDirection.up,
    LogicalKeyboardKey.arrowUp: PaintballDirection.up,
    LogicalKeyboardKey.keyS: PaintballDirection.down,
    LogicalKeyboardKey.arrowDown: PaintballDirection.down,
    LogicalKeyboardKey.keyA: PaintballDirection.left,
    LogicalKeyboardKey.arrowLeft: PaintballDirection.left,
    LogicalKeyboardKey.keyD: PaintballDirection.right,
    LogicalKeyboardKey.arrowRight: PaintballDirection.right,
  };

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _visible = switch (WidgetsBinding.instance.lifecycleState) {
      null || AppLifecycleState.resumed => true,
      _ => false,
    };
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _visible = state == AppLifecycleState.resumed;
    if (!_visible) _pause();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _clock?.cancel();
    _input.dispose();
    _paint.dispose();
    super.dispose();
  }

  void _clearControls() {
    _keys.clear();
    _touch.clear();
  }

  (int, int, int, bool, PaintballPhase) get _status => (
    _game.score,
    _game.ammo,
    _game.secondsLeft,
    _game.reloading,
    _game.phase,
  );

  void _startOrResume() {
    if (!_visible) return;
    _clearControls();
    setState(() {
      if (_game.phase == PaintballPhase.paused) {
        _game.resume();
      } else {
        _game.start();
      }
    });
    _input.requestFocus();
    _paint.value++;
    _clock?.cancel();
    _clock = Timer.periodic(NativePaintball.step, (_) {
      final old = _status;
      _game.tick({..._keys.map((key) => _directions[key]!), ..._touch.values});
      _paint.value++;
      if (_game.phase != PaintballPhase.playing) {
        _clock?.cancel();
        _clock = null;
        _clearControls();
      }
      if (old != _status) setState(() {});
    });
  }

  void _pause() {
    if (_game.phase != PaintballPhase.playing) return;
    _clearControls();
    _clock?.cancel();
    _clock = null;
    setState(_game.pause);
  }

  void _control(void Function() act) {
    final old = _status;
    act();
    if (old != _status) setState(() {});
  }

  KeyEventResult _onKey(FocusNode _, KeyEvent event) {
    final key = event.logicalKey;
    if (_directions.containsKey(key)) {
      if (event is KeyUpEvent) _keys.remove(key);
      if (event is KeyDownEvent && _game.phase == PaintballPhase.playing) {
        _keys.add(key);
      }
      return KeyEventResult.handled;
    }
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (key == LogicalKeyboardKey.escape &&
        _game.phase == PaintballPhase.playing) {
      _pause();
    } else if (key == LogicalKeyboardKey.space &&
        _game.phase == PaintballPhase.playing) {
      _control(_game.shoot);
    } else if (key == LogicalKeyboardKey.keyR &&
        _game.phase == PaintballPhase.playing) {
      _control(_game.reload);
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Widget _direction(PaintballDirection direction, IconData icon) => Listener(
    key: ValueKey('paintball-${direction.name}'),
    behavior: HitTestBehavior.opaque,
    onPointerDown: (event) {
      if (_game.phase == PaintballPhase.playing)
        _touch[event.pointer] = direction;
    },
    onPointerUp: (event) => _touch.remove(event.pointer),
    onPointerCancel: (event) => _touch.remove(event.pointer),
    child: SizedBox(
      width: 48,
      height: 48,
      child: Tooltip(message: 'Move ${direction.name}', child: Icon(icon)),
    ),
  );

  Widget _board() => AspectRatio(
    aspectRatio: NativePaintball.width / NativePaintball.height,
    child: LayoutBuilder(
      builder: (context, constraints) {
        void aim(Offset offset) {
          if (constraints.maxWidth == 0 || constraints.maxHeight == 0) return;
          _game.aimAt(
            Offset(
              offset.dx * NativePaintball.width / constraints.maxWidth,
              offset.dy * NativePaintball.height / constraints.maxHeight,
            ),
          );
        }

        final phase = _game.phase;
        final overlay = switch (phase) {
          PaintballPhase.ready => 'Tag all six targets before time runs out',
          PaintballPhase.paused => 'Paused',
          PaintballPhase.won => 'Arena cleared!',
          PaintballPhase.lost => 'Time’s up',
          PaintballPhase.playing => null,
        };
        return MouseRegion(
          onHover: (event) => aim(event.localPosition),
          child: GestureDetector(
            key: const Key('paintball-board'),
            onTapUp: (event) {
              if (phase != PaintballPhase.playing) return;
              _input.requestFocus();
              aim(event.localPosition);
              _control(_game.shoot);
            },
            child: RepaintBoundary(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: CustomPaint(
                  painter: _PaintballPainter(_game, _paint),
                  child: overlay == null
                      ? null
                      : Center(
                          child: DecoratedBox(
                            decoration: const BoxDecoration(
                              color: Colors.black87,
                            ),
                            child: Padding(
                              padding: const EdgeInsets.all(10),
                              child: Text(
                                overlay,
                                textAlign: TextAlign.center,
                                style: const TextStyle(color: Colors.white),
                              ),
                            ),
                          ),
                        ),
                ),
              ),
            ),
          ),
        );
      },
    ),
  );

  @override
  Widget build(BuildContext context) {
    final phase = _game.phase;
    final playing = phase == PaintballPhase.playing;
    return Scaffold(
      appBar: AppBar(title: const Text('Paintball: Target Arena')),
      body: Focus(
        focusNode: _input,
        autofocus: true,
        onKeyEvent: _onKey,
        onFocusChange: (focused) {
          if (!focused) _clearControls();
        },
        child: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              final maxWidth = math
                  .min(
                    math.max(0, constraints.maxWidth - 24),
                    (constraints.maxHeight - 175).clamp(180.0, 560.0) * 4 / 3,
                  )
                  .toDouble();
              return SingleChildScrollView(
                padding: const EdgeInsets.all(12),
                child: Center(
                  child: SizedBox(
                    width: maxWidth,
                    child: Column(
                      children: [
                        Text(
                          'Targets: ${_game.score}/6 · Paintballs: ${_game.ammo} · ${_game.secondsLeft}s',
                        ),
                        const SizedBox(height: 8),
                        _board(),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          alignment: WrapAlignment.center,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            FilledButton(
                              onPressed: playing ? _pause : _startOrResume,
                              child: Text(switch (phase) {
                                PaintballPhase.ready => 'Start',
                                PaintballPhase.playing => 'Pause',
                                PaintballPhase.paused => 'Resume',
                                _ => 'Play again',
                              }),
                            ),
                            OutlinedButton(
                              onPressed:
                                  playing &&
                                      !_game.reloading &&
                                      _game.ammo < NativePaintball.maxAmmo
                                  ? () => _control(_game.reload)
                                  : null,
                              child: Text(
                                _game.reloading ? 'Reloading…' : 'Reload',
                              ),
                            ),
                            if (playing) ...[
                              _direction(
                                PaintballDirection.left,
                                Icons.arrow_back,
                              ),
                              _direction(
                                PaintballDirection.up,
                                Icons.arrow_upward,
                              ),
                              _direction(
                                PaintballDirection.down,
                                Icons.arrow_downward,
                              ),
                              _direction(
                                PaintballDirection.right,
                                Icons.arrow_forward,
                              ),
                            ],
                          ],
                        ),
                        const Text(
                          'WASD or arrows to move. Tap the arena or press Space to tag. R to reload.',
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

class _PaintballPainter extends CustomPainter {
  _PaintballPainter(this.game, Listenable repaint) : super(repaint: repaint);
  final NativePaintball game;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(
      size.width / NativePaintball.width,
      size.height / NativePaintball.height,
    );
    final brush = Paint()..color = const Color(0xff26332a);
    canvas.drawRect(
      const Rect.fromLTWH(0, 0, NativePaintball.width, NativePaintball.height),
      brush,
    );
    brush.color = const Color(0xff637365);
    for (final wall in NativePaintball.obstacles) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(wall, const Radius.circular(5)),
        brush,
      );
    }
    for (final target in game.targets) {
      brush.color = target.tagged
          ? const Color(0xff4e6864)
          : const Color(0xfff58abb);
      canvas.drawCircle(target.center, NativePaintball.targetRadius, brush);
      brush.color = target.tagged
          ? const Color(0xff88948f)
          : const Color(0xff512047);
      canvas.drawCircle(target.center, NativePaintball.targetRadius / 2, brush);
    }
    brush.color = const Color(0xffb5ed6c);
    for (final shot in game.shots) {
      canvas.drawCircle(shot.position, 5, brush);
    }
    canvas.drawCircle(game.player, NativePaintball.playerRadius, brush);
    final aim = game.aim - game.player;
    if (aim.distanceSquared > 0) {
      brush.strokeWidth = 4;
      canvas.drawLine(
        game.player,
        game.player + aim / aim.distance * 30,
        brush,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _PaintballPainter oldDelegate) =>
      oldDelegate.game != game;
}
