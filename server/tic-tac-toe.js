const lines = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

function newBoard(round = 1, scores = { x: 0, o: 0, draws: 0 }) {
  return { board: Array(9).fill(null), turn: 'x', round, revision: 0, rematch: [], scores };
}

function applyMove(state, mark, action) {
  const { cell, round, revision } = action;
  if (action.type !== 'move' || !Number.isInteger(cell) || cell < 0 || cell > 8)
    return { error: 'Invalid Tic-tac-toe move.' };
  if (round !== state.round || revision !== state.revision)
    return { error: 'The Tic-tac-toe board has changed.' };
  if (state.turn !== mark || state.board[cell] !== null)
    return { error: 'That Tic-tac-toe move is not available.' };
  state.board[cell] = mark;
  state.revision++;
  if (lines.some(line => line.every(index => state.board[index] === mark))) {
    state.scores[mark]++;
    return { finished: true, reason: 'line' };
  }
  if (state.board.every(Boolean)) {
    state.scores.draws++;
    return { finished: true, reason: 'draw' };
  }
  state.turn = mark === 'x' ? 'o' : 'x';
  return {};
}

module.exports = { newBoard, applyMove };
