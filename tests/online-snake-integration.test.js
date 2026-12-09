const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');

function waitFor(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => done(new Error('Timed out waiting for an online Snake event.')), 8000);
    const message = raw => {
      const parsed = JSON.parse(raw.toString());
      if (predicate(parsed)) done(null, parsed);
    };
    const failure = error => done(error);
    const closed = () => done(new Error('Socket closed before the expected Snake event.'));
    function done(error, frame) {
      clearTimeout(timeout);
      socket.off('message', message).off('error', failure).off('close', closed);
      if (error) reject(error); else resolve(frame);
    }
    socket.on('message', message).on('error', failure).on('close', closed);
  });
}
function send(socket, message, predicate) {
  const answer = waitFor(socket, predicate);
  socket.send(JSON.stringify(message));
  return answer;
}

async function playOnlineGame(t, gameType) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-snake-ci-'));
  let child;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.terminate());
    if (child && child.exitCode === null && !child.killed) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
  });
  const portReservation = net.createServer().listen(0, '127.0.0.1');
  await once(portReservation, 'listening');
  const { port } = portReservation.address();
  await new Promise((resolve, reject) => portReservation.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const env = { PATH: process.env.PATH, HOME: directory, PORT: String(port), APP_URL: origin,
    MINECORD_DATA_DIR: directory, DATABASE_URL: path.join(directory, 'snake.sqlite') };
  execFileSync(process.execPath, ['-e', "require('./server/database').writeState({users:{},servers:[],messages:{},friends:{},invites:{}})"], { cwd: ROOT, env });
  const args = [];
  if (gameType === 'paintball') {
    // Stable, transparent arena fixture: all generated cover intersects the
    // first spawn and is removed by the real server generator.
    const seed = path.join(directory, 'arena-seed.cjs');
    await fs.writeFile(seed, 'Math.random = () => 0;\n', 'utf8');
    args.push('--require', seed);
  }
  child = spawn(process.execPath, [...args, 'server/server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i === 80) assert.fail(`Server did not start:\n${logs}`);
    try {
      if ((await fetch(`${origin}/api/config`)).ok) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  async function account(username) {
    const headers = { 'content-type': 'application/json', Origin: origin };
    const signup = await fetch(`${origin}/api/auth/register`, {
      method: 'POST', headers, body: JSON.stringify({ username, password: 'Snake-test-only-passphrase!' }),
    });
    assert.equal(signup.status, 201);
    const cookie = signup.headers.get('set-cookie').split(';')[0];
    const onboarding = await fetch(`${origin}/api/onboarding/complete`, {
      method: 'POST', headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({ acceptedGuidelines: true }),
    });
    assert.equal(onboarding.status, 200);
    return cookie;
  }

  async function open(cookie, registerGame = true) {
    const socket = new WebSocket(origin.replace('http', 'ws'), { headers: { Cookie: cookie, Origin: origin } });
    sockets.push(socket);
    const capability = { snake: 'onlineSnakeSync', flappy: 'onlineFlappySync', paintball: 'onlinePaintballSync', tic_tac_toe: 'onlineTicTacToe' }[gameType];
    assert.equal((await waitFor(socket, frame => frame.type === 'ready'))[capability], true);
    if (gameType === 'tic_tac_toe' && registerGame) {
      // hello's reply is a processing barrier, not a timing assumption.
      socket.send(JSON.stringify({ type: 'tic_tac_toe_ready' }));
      await send(socket, { type: 'hello' }, frame => frame.type === 'ready');
    }
    return socket;
  }

  const aliceCookie = await account('SnakeFixtureAlice');
  const alice = await open(aliceCookie);
  const bob = await open(await account('SnakeFixtureBob'), gameType !== 'tic_tac_toe');
  const outsider = await open(await account('SnakeFixtureViewer'));
  const before = await send(alice, {
    type: 'game_invite', gameType, opponent: 'SnakeFixtureBob',
  }, frame => frame.type === 'error');
  assert.match(before.message, /accepted friends/i);
  const friendRequest = waitFor(bob, frame => frame.type === 'friend_request');
  alice.send(JSON.stringify({ type: 'friend_request', to: 'SnakeFixtureBob' }));
  await friendRequest;
  await send(bob, { type: 'friend_accept', with: 'SnakeFixtureAlice' },
    frame => frame.type === 'friend_status' && frame.status === 'accepted');
  if (gameType === 'tic_tac_toe') {
    const unsupported = await send(alice, {
      type: 'game_invite', gameType, opponent: 'SnakeFixtureBob',
    }, frame => frame.type === 'error');
    assert.match(unsupported.message, /standalone app/i);
    bob.send(JSON.stringify({ type: 'tic_tac_toe_ready' }));
    await send(bob, { type: 'hello' }, frame => frame.type === 'ready');
  }
  const invitation = waitFor(bob, frame => frame.type === 'game_invite');
  const receipt = await send(alice, {
    type: 'game_invite', gameType, opponent: 'SnakeFixtureBob',
  }, frame => frame.type === 'game_invite_sent');
  const offered = await invitation;
  assert.equal(receipt.gameId, offered.gameId);
  const gameId = receipt.gameId;
  const aliceStarted = waitFor(alice, frame => frame.type === 'game_state' && frame.gameId === gameId);
  const bobStarted = await send(bob, { type: 'game_accept', inviteId: offered.inviteId },
    frame => frame.type === 'game_state' && frame.gameId === gameId);
  assert.deepEqual((await aliceStarted).gameData, bobStarted.gameData);
  const syncType = gameType + '_sync';
  const unavailable = gameType + '_unavailable';
  const denied = await send(outsider, { type: syncType, gameId }, frame => frame.type === unavailable);
  assert.deepEqual(denied, { type: unavailable, gameId });

  if (gameType === 'tic_tac_toe') {
    assert.equal(bobStarted.yourColor, 'o');
    assert.deepEqual(bobStarted.gameData.board, Array(9).fill(null));
    const messageFor = action => ({ type: 'game_action', gameId, action });
    const broadcast = async (actor, action, predicate) => {
      const matches = frame => frame.gameId === gameId && frame.type === 'game_state' && predicate(frame);
      const a = waitFor(alice, matches);
      const b = waitFor(bob, matches);
      actor.send(JSON.stringify(messageFor(action)));
      assert.deepEqual((await a).gameData, (await b).gameData);
      return b;
    };
    const error = frame => frame.type === 'error';
    assert.match((await send(bob, messageFor({ type: 'move', cell: 0, round: 1, revision: 0 }), error)).message, /not available/i);
    assert.match((await send(outsider, messageFor({ type: 'move', cell: 0, round: 1, revision: 0 }), error)).message, /not a player/i);
    let rev = 0;
    for (const i of [0, 3, 1, 4, 2]) {
      const mark = rev % 2 ? 'o' : 'x';
      const frame = await broadcast(
        mark === 'x' ? alice : bob, { type: 'move', cell: i, round: 1, revision: rev++ },
        event => event.gameData?.board?.[i] === mark,
      );
      assert.equal(frame.gameData.revision, rev);
      if (i === 2) {
        assert.equal(frame.state, 'finished');
        assert.equal(frame.winner, 'SnakeFixtureAlice');
        assert.equal(frame.gameData.scores.x, 1);
      }
    }
    const firstVote = await broadcast(alice, { type: 'rematch', round: 1 },
      frame => frame.gameData?.rematch?.includes('x'));
    assert.equal(firstVote.state, 'finished');
    assert.match((await send(alice, messageFor({ type: 'rematch', round: 1 }), error)).message, /no longer available/i);
    const secondRound = await broadcast(bob, { type: 'rematch', round: 1 },
      frame => frame.gameData?.round === 2);
    assert.equal(secondRound.state, 'playing');
    assert.deepEqual(secondRound.gameData.scores, { x: 1, o: 0, draws: 0 });
    assert.match((await send(alice, messageFor({ type: 'move', cell: 5, round: 1, revision: 0 }), error)).message, /board has changed/i);
    rev = 0;
    let latest;
    for (const i of [0, 1, 2, 4, 3, 5, 7, 6, 8]) {
      const mark = rev % 2 ? 'o' : 'x';
      latest = await broadcast(mark === 'x' ? alice : bob,
        { type: 'move', cell: i, round: 2, revision: rev++ },
        frame => frame.gameData?.board?.[i] === mark);
    }
    assert.equal(latest.state, 'finished');
    assert.equal(latest.winner, null);
    assert.equal(latest.reason, 'draw');
    assert.equal(latest.gameData.scores.draws, 1);
    const disconnected = waitFor(bob, frame => frame.type === 'tic_tac_toe_peer_connection' && frame.connected === false);
    alice.close();
    await disconnected;
    const restored = waitFor(bob, frame => frame.type === 'tic_tac_toe_peer_connection' && frame.connected === true);
    const connectedAgain = await open(aliceCookie);
    await restored;
    const recovered = await send(connectedAgain, { type: syncType, gameId },
      frame => frame.type === 'game_state' && frame.gameId === gameId);
    assert.deepEqual(recovered.gameData, latest.gameData);
    const left = waitFor(bob, frame => frame.type === 'game_leave' && frame.gameId === gameId);
    connectedAgain.send(JSON.stringify({ type: 'game_leave', gameId }));
    await left;
    assert.deepEqual(await send(bob, { type: syncType, gameId }, frame => frame.type === unavailable),
      { type: unavailable, gameId });
    return;
  }

  let ended;
  if (gameType === 'paintball') {
    assert.equal(bobStarted.gameData.obstacles.length, 0);
    const direction = Math.atan2(
      bobStarted.gameData.players.SnakeFixtureBob.y - bobStarted.gameData.players.SnakeFixtureAlice.y,
      bobStarted.gameData.players.SnakeFixtureBob.x - bobStarted.gameData.players.SnakeFixtureAlice.x,
    );
    // Native and browser controls both use this server-authoritative protocol.
    for (const hp of [75, 50, 25]) {
      const hit = frame => frame.gameId === gameId &&
        frame.gameData?.players?.SnakeFixtureBob?.hp === hp;
      const seenByAlice = waitFor(alice, hit);
      const board = waitFor(bob, hit);
      alice.send(JSON.stringify({ type: 'game_action', gameId, action: { type: 'controls', angle: direction, shoot: true } }));
      assert.deepEqual((await seenByAlice).gameData, (await board).gameData);
    }
    const fired = waitFor(alice, frame => frame.gameId === gameId &&
      frame.gameData?.players?.SnakeFixtureAlice?.ammo === 6);
    const terminal = waitFor(bob, frame => frame.gameId === gameId && frame.state === 'finished');
    alice.send(JSON.stringify({ type: 'game_action', gameId, action: { type: 'controls', angle: direction, shoot: true } }));
    await fired;
    alice.close();
    ended = await terminal;
    assert.equal(ended.winner, 'SnakeFixtureAlice');
    assert.equal(ended.gameData.players.SnakeFixtureAlice.score, 100);
    assert.equal(ended.gameData.players.SnakeFixtureBob.hp, 0);
  } else {
    const changed = frame => frame.gameId === gameId && (gameType === 'snake'
      ? frame.gameData?.snakes?.SnakeFixtureAlice?.body[0]?.y === 4
      : frame.lastAction?.by === 'SnakeFixtureAlice' &&
        frame.gameData?.birds?.SnakeFixtureAlice?.velocity === -8);
    const aliceTick = waitFor(alice, changed);
    const bobTick = waitFor(bob, changed);
    const action = gameType === 'snake' ? { type: 'direction', direction: 'up' } : { type: 'flap' };
    alice.send(JSON.stringify({ type: 'game_action', gameId, action }));
    assert.deepEqual((await aliceTick).gameData, (await bobTick).gameData);
    alice.close();
    ended = await waitFor(bob, frame => frame.gameId === gameId && frame.state === 'finished');
  }
  const connectedAgain = await open(aliceCookie);
  const recovered = await send(connectedAgain, { type: syncType, gameId },
    frame => frame.type === 'game_state' && frame.gameId === gameId);
  assert.equal(recovered.state, 'finished');
  assert.deepEqual(recovered.gameData, ended.gameData);
  assert.equal(recovered.winner, ended.winner);
}

for (const gameType of ['snake', 'flappy', 'paintball']) {
  test(`real HTTP and websocket: accepted friends play online ${gameType}, recover the final board, and outsiders get no board`,
    { timeout: 25000 }, t => playOnlineGame(t, gameType));
}

test('real HTTP and websocket: Tic-tac-toe invitation, synchronization, win, draw, rematch, disconnect, reconnect and leave',
  { timeout: 25000 }, t => playOnlineGame(t, 'tic_tac_toe'));
