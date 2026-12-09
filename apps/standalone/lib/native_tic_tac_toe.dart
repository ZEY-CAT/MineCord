enum TicTacToeMark { x, o }

final class NativeTicTacToe {
  static const _lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  final _board = List<TicTacToeMark?>.filled(9, null);
  TicTacToeMark _turn = TicTacToeMark.x;
  TicTacToeMark? _winner;
  int _moves = 0;
  int _xWins = 0;
  int _oWins = 0;
  int _draws = 0;

  TicTacToeMark? markAt(int index) => _board[index];
  TicTacToeMark get turn => _turn;
  TicTacToeMark? get winner => _winner;
  bool get drawn => _winner == null && _moves == _board.length;
  bool get finished => _winner != null || drawn;
  int get xWins => _xWins;
  int get oWins => _oWins;
  int get draws => _draws;

  bool play(int index) {
    if (index < 0 ||
        index >= _board.length ||
        finished ||
        _board[index] != null) {
      return false;
    }
    _board[index] = _turn;
    _moves++;
    if (_lines.any((line) => line.every((cell) => _board[cell] == _turn))) {
      _winner = _turn;
      if (_turn == TicTacToeMark.x) {
        _xWins++;
      } else {
        _oWins++;
      }
    } else if (drawn) {
      _draws++;
    } else {
      _turn = _turn == TicTacToeMark.x ? TicTacToeMark.o : TicTacToeMark.x;
    }
    return true;
  }

  void replay() {
    _board.fillRange(0, _board.length, null);
    _turn = TicTacToeMark.x;
    _winner = null;
    _moves = 0;
  }
}
