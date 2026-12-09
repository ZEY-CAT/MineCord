import 'dart:collection';
import 'dart:math';

typedef SnakeCell = ({int x, int y});

enum SnakeDirection {
  up(0, -1),
  down(0, 1),
  left(-1, 0),
  right(1, 0);

  const SnakeDirection(this.dx, this.dy);
  final int dx;
  final int dy;

  bool reverses(SnakeDirection other) => dx == -other.dx && dy == -other.dy;
}

enum SnakePhase { ready, playing, paused, gameOver, won }

/// MineCord's solo Snake rules, isolated from Flutter, timers, and networking.
class NativeSnake {
  NativeSnake({this.boardSize = 20, Random? random})
    : _random = random ?? Random() {
    if (boardSize < 2 || boardSize > 50) {
      throw ArgumentError.value(boardSize, 'boardSize');
    }
    _reset();
  }

  static const tickLength = Duration(milliseconds: 100);
  final int boardSize;
  final Random _random;
  final List<SnakeCell> _body = [];
  List<SnakeCell> get body => UnmodifiableListView(_body);
  SnakePhase _phase = SnakePhase.ready;
  SnakePhase get phase => _phase;
  SnakeCell? _food;
  SnakeCell? get food => _food;
  int _score = 0;
  int get score => _score;
  int _best = 0;
  int get best => _best;
  SnakeDirection _direction = SnakeDirection.right;
  SnakeDirection? _turn;

  void _reset() {
    final center = boardSize ~/ 2;
    _body
      ..clear()
      ..add((x: center, y: center));
    _food = boardSize == 20 ? (x: 15, y: 15) : _chooseFood();
    _direction = SnakeDirection.right;
    _turn = null;
    _score = 0;
    _phase = SnakePhase.ready;
  }

  bool start([SnakeDirection first = SnakeDirection.right]) {
    if (_phase == SnakePhase.playing || _phase == SnakePhase.paused) {
      return false;
    }
    _reset();
    _direction = first;
    _phase = SnakePhase.playing;
    return true;
  }

  bool steer(SnakeDirection direction) {
    if (_phase == SnakePhase.ready) return start(direction);
    if (_phase != SnakePhase.playing ||
        _turn != null ||
        direction == _direction ||
        direction.reverses(_direction)) {
      return false;
    }
    _turn = direction;
    return true;
  }

  void pause() {
    if (_phase == SnakePhase.playing) _phase = SnakePhase.paused;
  }

  void resume() {
    if (_phase == SnakePhase.paused) _phase = SnakePhase.playing;
  }

  SnakeCell? _chooseFood() {
    final occupied = _body.toSet();
    final free = <SnakeCell>[
      for (var y = 0; y < boardSize; y++)
        for (var x = 0; x < boardSize; x++)
          if (!occupied.contains((x: x, y: y))) (x: x, y: y),
    ];
    if (free.isEmpty) return null;
    // Prefer cells with a full tile between the food and the wall. This keeps
    // early runs from requiring a frame-tight turn in a corner. Near the end
    // of a full board, the outer ring must still be available to finish.
    final interior = free
        .where(
          (cell) =>
              cell.x > 0 &&
              cell.x < boardSize - 1 &&
              cell.y > 0 &&
              cell.y < boardSize - 1,
        )
        .toList();
    final choices = interior.isEmpty ? free : interior;
    return choices[_random.nextInt(choices.length)];
  }

  void tick() {
    if (_phase != SnakePhase.playing) return;
    _direction = _turn ?? _direction;
    _turn = null;
    final head = _body.first;
    final next = (x: head.x + _direction.dx, y: head.y + _direction.dy);
    // The web solo version treats any current segment, including its tail,
    // as occupied and does not wrap the board.
    if (next.x < 0 ||
        next.y < 0 ||
        next.x >= boardSize ||
        next.y >= boardSize ||
        _body.contains(next)) {
      _phase = SnakePhase.gameOver;
      return;
    }
    _body.insert(0, next);
    if (next != _food) {
      _body.removeLast();
      return;
    }
    _score++;
    _best = max(_best, _score);
    _food = _chooseFood();
    if (_food == null) _phase = SnakePhase.won;
  }
}
