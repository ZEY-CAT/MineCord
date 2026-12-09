import 'dart:math';

enum FlappyPhase { ready, playing, paused, over }

final class FlappyPipe {
  FlappyPipe(this.x, this.top);
  double x;
  final double top;
  bool scored = false;
}

final class NativeFlappy {
  NativeFlappy({double Function()? nextDouble})
    : _nextDouble = nextDouble ?? Random().nextDouble;

  static const width = 400.0;
  static const height = 600.0;
  static const birdX = 80.0;
  static const radius = 15.0;
  static const gap = 150.0;
  static const pipeWidth = 60.0;
  static const step = Duration(microseconds: 16667);

  final double Function() _nextDouble;
  final pipes = <FlappyPipe>[];
  FlappyPhase phase = FlappyPhase.ready;
  double y = 300;
  double velocity = 0;
  int frame = 0;
  int score = 0;

  void flap() {
    if (phase == FlappyPhase.paused) return;
    if (phase == FlappyPhase.ready || phase == FlappyPhase.over) {
      y = 300;
      frame = 0;
      score = 0;
      pipes.clear();
      phase = FlappyPhase.playing;
    }
    velocity = -8;
  }

  void pause() {
    if (phase == FlappyPhase.playing) phase = FlappyPhase.paused;
  }

  void resume() {
    if (phase == FlappyPhase.paused) phase = FlappyPhase.playing;
  }

  void tick() {
    if (phase != FlappyPhase.playing) return;
    frame++;
    velocity += 0.5;
    y += velocity;
    if (frame % 120 == 0) {
      pipes.add(FlappyPipe(width, 50 + _nextDouble() * (height - gap - 100)));
    }
    for (final pipe in pipes) {
      pipe.x -= 3;
      if (birdX + radius > pipe.x &&
          birdX - radius < pipe.x + pipeWidth &&
          (y - radius < pipe.top || y + radius > pipe.top + gap)) {
        phase = FlappyPhase.over;
        return;
      }
      if (!pipe.scored && pipe.x + pipeWidth < birdX) {
        pipe.scored = true;
        score++;
      }
    }
    pipes.removeWhere((pipe) => pipe.x + pipeWidth < 0);
    if (y - radius < 0 || y + radius > height) phase = FlappyPhase.over;
  }
}
