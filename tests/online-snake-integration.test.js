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
  child = spawn(process.execPath, ['server/server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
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

  async function open(cookie) {
    const socket = new WebSocket(origin.replace('http', 'ws'), { headers: { Cookie: cookie, Origin: origin } });
    sockets.push(socket);
    assert.equal((await waitFor(socket, frame => frame.type === 'ready'))[gameType === 'snake' ? 'onlineSnakeSync' : 'onlineFlappySync'], true);
    return socket;
  }

  const aliceCookie = await account('SnakeFixtureAlice');
  const alice = await open(aliceCookie);
  const bob = await open(await account('SnakeFixtureBob'));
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
  const ended = await waitFor(bob, frame => frame.gameId === gameId && frame.state === 'finished');
  const connectedAgain = await open(aliceCookie);
  const recovered = await send(connectedAgain, { type: syncType, gameId },
    frame => frame.type === 'game_state' && frame.gameId === gameId);
  assert.equal(recovered.state, 'finished');
  assert.deepEqual(recovered.gameData, ended.gameData);
  assert.equal(recovered.winner, ended.winner);
}

for (const gameType of ['snake', 'flappy']) {
  test(`real HTTP and websocket: accepted friends play online ${gameType}, recover the final board, and outsiders get no board`,
    { timeout: 25000 }, t => playOnlineGame(t, gameType));
}
