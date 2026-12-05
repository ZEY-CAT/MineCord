const test = require('node:test');
const assert = require('node:assert/strict');
const {matchPresence} = require('../server/match-presence');

test('match presence returns only fixed labels and start time from active supported matches', () => {
  assert.deepEqual(matchPresence([
    {state:'waiting', gameType:'chess', presenceStartedAt:8},
    {state:'playing', gameType:'toString', presenceStartedAt:7},
    {state:'finished', gameType:'snake', presenceStartedAt:6},
    {state:'playing', gameType:'chess', presenceStartedAt:5, id:'private', players:['private player'], gameData:{url:'private URL'}},
    {state:'playing', gameType:'flappy', presenceStartedAt:4}
  ]), {game:'minecord-chess', active:true, startedAt:5, detail:'In a multiplayer match'});
  assert.equal(matchPresence([{state:'waiting',gameType:'chess'}]), null);
});
