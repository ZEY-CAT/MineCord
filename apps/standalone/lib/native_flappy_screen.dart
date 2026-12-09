import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

import 'native_flappy.dart';

class NativeFlappyScreen extends StatefulWidget {
  const NativeFlappyScreen({super.key});

  @override
  State<NativeFlappyScreen> createState() => _NativeFlappyScreenState();
}

class _NativeFlappyScreenState extends State<NativeFlappyScreen>
    with WidgetsBindingObserver {
  final _game = NativeFlappy();
  final _paint = ValueNotifier<int>(0);
  Timer? _clock;
  late final Future<File?> _bestFile;
  bool _visible = true;
  int _best = 0;
  int _storedBest = 0;
  Future<void> _writes = Future<void>.value();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _visible = switch (WidgetsBinding.instance.lifecycleState) {
      null || AppLifecycleState.resumed => true,
      _ => false,
    };
    _bestFile = _readBest();
  }

  Future<File?> _readBest() async {
    try {
      final dir = await getApplicationSupportDirectory();
      final file = File('${dir.path}/flappy-best.txt');
      if (await file.exists() && await file.length() <= 16) {
        final best = int.tryParse(await file.readAsString()) ?? 0;
        if (mounted && best > _best) setState(() => _best = best);
        if (best > 0) _storedBest = best;
      }
      return file;
    } catch (_) {
      return null;
    }
  }

  void _saveBest() {
    final candidate = _best;
    _writes = _writes.then((_) async {
      final file = await _bestFile;
      if (file == null || candidate <= _storedBest) return;
      try {
        await file.parent.create(recursive: true);
        await file.writeAsString('$candidate', flush: true);
        _storedBest = candidate;
      } catch (_) {
        // The current game remains playable without private storage.
      }
    });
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
    if (_best > _storedBest) _saveBest();
    _paint.dispose();
    super.dispose();
  }

  void _startClock() {
    _clock?.cancel();
    _clock = Timer.periodic(NativeFlappy.step, (_) {
      final oldScore = _game.score;
      _game.tick();
      _paint.value++;
      final over = _game.phase == FlappyPhase.over;
      if (over) {
        _clock?.cancel();
        _clock = null;
      }
      if (oldScore != _game.score || over) {
        setState(() {
          if (_game.score > _best) _best = _game.score;
        });
        if (over) _saveBest();
      }
    });
  }

  void _flap() {
    if (!_visible || _game.phase == FlappyPhase.paused) return;
    final starting = _game.phase != FlappyPhase.playing;
    _game.flap();
    if (starting) {
      setState(() {});
      _paint.value++;
      _startClock();
    }
  }

  void _pause() {
    if (_game.phase != FlappyPhase.playing) return;
    _clock?.cancel();
    _clock = null;
    setState(_game.pause);
    _saveBest();
  }

  void _resume() {
    if (!_visible || _game.phase != FlappyPhase.paused) return;
    setState(_game.resume);
    _startClock();
  }

  KeyEventResult _onKey(FocusNode _, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.escape &&
        _game.phase == FlappyPhase.playing) {
      _pause();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.space ||
        event.logicalKey == LogicalKeyboardKey.arrowUp) {
      if (_game.phase == FlappyPhase.paused) {
        _resume();
      } else {
        _flap();
      }
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final phase = _game.phase;
    final label = switch (phase) {
      FlappyPhase.ready => 'Press Space or tap to flap',
      FlappyPhase.playing => 'Playing',
      FlappyPhase.paused => 'Paused',
      FlappyPhase.over => 'Game over',
    };
    return Scaffold(
      appBar: AppBar(title: const Text('Flappy')),
      body: Focus(
        autofocus: true,
        onKeyEvent: _onKey,
        child: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              final boardHeight = (constraints.maxHeight - 135).clamp(
                180.0,
                600.0,
              );
              return SingleChildScrollView(
                padding: const EdgeInsets.all(12),
                child: Center(
                  child: Column(
                    children: [
                      Text('Score: ${_game.score}   ·   Best: $_best'),
                      const SizedBox(height: 8),
                      SizedBox(
                        width: (boardHeight * 2 / 3).clamp(
                          0.0,
                          constraints.maxWidth - 24 < 0
                              ? 0.0
                              : constraints.maxWidth - 24,
                        ),
                        child: AspectRatio(
                          aspectRatio: 2 / 3,
                          child: GestureDetector(
                            key: const Key('flappy-board'),
                            onTap: phase == FlappyPhase.paused
                                ? _resume
                                : _flap,
                            child: RepaintBoundary(
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(8),
                                child: CustomPaint(
                                  painter: _FlappyPainter(_game, _paint),
                                  child: phase == FlappyPhase.playing
                                      ? null
                                      : Center(
                                          child: DecoratedBox(
                                            decoration: const BoxDecoration(
                                              color: Colors.black87,
                                              borderRadius: BorderRadius.all(
                                                Radius.circular(8),
                                              ),
                                            ),
                                            child: Padding(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                    horizontal: 12,
                                                    vertical: 8,
                                                  ),
                                              child: Text(
                                                label,
                                                style: const TextStyle(
                                                  color: Colors.white,
                                                ),
                                              ),
                                            ),
                                          ),
                                        ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      FilledButton(
                        onPressed: switch (phase) {
                          FlappyPhase.ready || FlappyPhase.over => _flap,
                          FlappyPhase.playing => _pause,
                          FlappyPhase.paused => _resume,
                        },
                        child: Text(switch (phase) {
                          FlappyPhase.ready => 'Start',
                          FlappyPhase.playing => 'Pause',
                          FlappyPhase.paused => 'Resume',
                          FlappyPhase.over => 'Try again',
                        }),
                      ),
                    ],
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

class _FlappyPainter extends CustomPainter {
  _FlappyPainter(this.game, Listenable repaint) : super(repaint: repaint);
  final NativeFlappy game;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(
      size.width / NativeFlappy.width,
      size.height / NativeFlappy.height,
    );
    final brush = Paint()..color = const Color(0xff70c5ce);
    canvas.drawRect(
      const Rect.fromLTWH(0, 0, NativeFlappy.width, NativeFlappy.height),
      brush,
    );
    brush.color = const Color(0xff218348);
    for (final pipe in game.pipes) {
      canvas.drawRect(
        Rect.fromLTWH(pipe.x, 0, NativeFlappy.pipeWidth, pipe.top),
        brush,
      );
      final bottom = pipe.top + NativeFlappy.gap;
      canvas.drawRect(
        Rect.fromLTWH(
          pipe.x,
          bottom,
          NativeFlappy.pipeWidth,
          NativeFlappy.height - bottom,
        ),
        brush,
      );
    }
    final bird = Offset(NativeFlappy.birdX, game.y);
    brush.color = const Color(0xfff6cf47);
    canvas.drawCircle(bird, NativeFlappy.radius, brush);
    brush.color = Colors.black87;
    canvas.drawCircle(bird.translate(5, -4), 4, brush);
  }

  @override
  bool shouldRepaint(covariant _FlappyPainter oldDelegate) =>
      oldDelegate.game != game;
}
