import 'dart:math' as math;
import 'dart:ui';

enum PaintballPhase { ready, playing, paused, won, lost }

enum PaintballDirection { left, right, up, down }

final class PaintballTarget {
  PaintballTarget(this.center);
  final Offset center;
  bool tagged = false;
}

final class PaintballPellet {
  PaintballPellet(this.position, this.velocity);
  Offset position;
  final Offset velocity;
}

/// Local, timed target arena. It never sends or claims a multiplayer score.
final class NativePaintball {
  static const width = 800.0, height = 600.0;
  static const playerRadius = 15.0, targetRadius = 22.0;
  static const maxAmmo = 10;
  static const ticksPerSecond = 30;
  static const step = Duration(microseconds: 33333);
  static const reloadTime = 18;
  static const roundTicks = 45 * ticksPerSecond;
  static const obstacles = [
    Rect.fromLTWH(230, 60, 45, 210),
    Rect.fromLTWH(355, 285, 195, 44),
    Rect.fromLTWH(625, 356, 46, 176),
    Rect.fromLTWH(140, 410, 110, 45),
  ];
  static const targetsAt = [
    Offset(112, 48),
    Offset(390, 135),
    Offset(700, 85),
    Offset(318, 410),
    Offset(525, 530),
    Offset(737, 512),
  ];

  final shots = <PaintballPellet>[];
  final targets = <PaintballTarget>[];
  PaintballPhase phase = PaintballPhase.ready;
  Offset player = const Offset(100, 100);
  Offset aim = const Offset(150, 100);
  int remaining = roundTicks;
  int ammo = maxAmmo;
  int score = 0;
  int _reloadTicks = 0;
  int _cooldown = 0;
  bool get reloading => _reloadTicks > 0;
  int get secondsLeft => (remaining + ticksPerSecond - 1) ~/ ticksPerSecond;

  void start() {
    if (phase == PaintballPhase.playing || phase == PaintballPhase.paused)
      return;
    player = const Offset(100, 100);
    aim = const Offset(150, 100);
    remaining = roundTicks;
    ammo = maxAmmo;
    score = _reloadTicks = _cooldown = 0;
    shots.clear();
    targets
      ..clear()
      ..addAll(targetsAt.map(PaintballTarget.new));
    phase = PaintballPhase.playing;
  }

  void pause() {
    if (phase == PaintballPhase.playing) phase = PaintballPhase.paused;
  }

  void resume() {
    if (phase == PaintballPhase.paused) phase = PaintballPhase.playing;
  }

  void aimAt(Offset position) {
    if (phase != PaintballPhase.playing || !position.isFinite) return;
    aim = position;
  }

  void reload() {
    if (phase == PaintballPhase.playing && ammo < maxAmmo && !reloading) {
      _reloadTicks = reloadTime;
    }
  }

  void shoot() {
    if (phase != PaintballPhase.playing ||
        reloading ||
        ammo == 0 ||
        _cooldown > 0) {
      return;
    }
    final delta = aim - player;
    if (delta.distanceSquared < 1) return;
    // Fixed step-sized subsegments avoid tunneling past small targets.
    final direction = delta / delta.distance;
    shots.add(PaintballPellet(player, direction * 28));
    _cooldown = 5;
    ammo--;
  }

  void tick(Set<PaintballDirection> held) {
    if (phase != PaintballPhase.playing) return;
    if (_cooldown > 0) _cooldown--;
    if (_reloadTicks > 0 && --_reloadTicks == 0) ammo = maxAmmo;
    final x =
        (held.contains(PaintballDirection.right) ? 1.0 : 0.0) -
        (held.contains(PaintballDirection.left) ? 1.0 : 0.0);
    final y =
        (held.contains(PaintballDirection.down) ? 1.0 : 0.0) -
        (held.contains(PaintballDirection.up) ? 1.0 : 0.0);
    final length = math.sqrt(x * x + y * y);
    if (length > 0) {
      // Test each axis independently so the player slides along cover.
      final dx = x * 11 / length, dy = y * 11 / length;
      final nextX = player.translate(dx, 0);
      if (_canWalk(nextX)) player = nextX;
      final nextY = player.translate(0, dy);
      if (_canWalk(nextY)) player = nextY;
    }
    shots.removeWhere(_advance);
    if (score == targets.length) {
      phase = PaintballPhase.won;
      shots.clear();
      return;
    }
    if (--remaining == 0) {
      phase = PaintballPhase.lost;
      shots.clear();
    }
  }

  static bool _canWalk(Offset next) =>
      next.dx >= playerRadius &&
      next.dx <= width - playerRadius &&
      next.dy >= playerRadius &&
      next.dy <= height - playerRadius &&
      !obstacles.any((wall) => wall.inflate(playerRadius).contains(next));

  bool _advance(PaintballPellet shot) {
    final substep = shot.velocity / 4;
    for (var i = 0; i < 4; i++) {
      shot.position += substep;
      final position = shot.position;
      if (position.dx < 0 ||
          position.dx >= width ||
          position.dy < 0 ||
          position.dy >= height ||
          obstacles.any((wall) => wall.contains(position))) {
        return true;
      }
      for (final target in targets) {
        if (!target.tagged &&
            (position - target.center).distanceSquared <=
                targetRadius * targetRadius) {
          target.tagged = true;
          score++;
          return true;
        }
      }
    }
    return false;
  }
}
