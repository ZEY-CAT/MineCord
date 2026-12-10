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
    const timeout = setTimeout(() => done(new Error('Timed out waiting for a session revocation event.')), 8000);
    const message = raw => {
      const parsed = JSON.parse(raw.toString());
      if (predicate(parsed)) done(null, parsed);
    };
    const failure = error => done(error);
    const closed = () => done(new Error('Socket closed before the expected session revocation event.'));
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

test('revoke signs out sibling HTTP sessions and live call sockets only', {timeout: 20000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-session-test-'));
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
    MINECORD_DATA_DIR: directory, DATABASE_URL: path.join(directory, 'sessions.sqlite') };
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
      method: 'POST', headers, body: JSON.stringify({ username, password: 'Sessions-fixture-passphrase!' }),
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


  async function open(cookie, authenticate = true) {
    const socket = new WebSocket(origin.replace('http', 'ws'), {headers: {Cookie: cookie, Origin: origin}});
    sockets.push(socket);
    if (!authenticate) {
      const [error] = await once(socket, 'error');
      assert.match(error.message, /Unexpected server response: 401/);
      return;
    }
    assert.equal((await waitFor(socket, frame => frame.type === 'ready')).revokeOtherSessions, true);
    return socket;
  }
  const keep = await account('SessionFixtureAlice');
  const peerCookie = await account('SessionFixtureBob');
  async function newAliceSession() {
    const login = await fetch(origin+'/api/auth/login', {
      method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'SessionFixtureAlice', password: 'Sessions-fixture-passphrase!'})
    });
    assert.equal(login.status, 200);
    return login.headers.get('set-cookie').split(';')[0];
  }
  const oldCookie = await newAliceSession();
  const dormant = await newAliceSession();
  const current = await open(keep), sharedCookieTab = await open(keep);
  const old = await open(oldCookie), oldTab = await open(oldCookie), peer = await open(peerCookie);
  const revoke = (cookie, requestOrigin) => fetch(origin+'/api/auth/sessions/revoke-others', {
    method: 'POST', headers: {...(cookie && {Cookie: cookie}), ...(requestOrigin && {Origin: requestOrigin})}
  });
  for (const requestOrigin of [undefined, 'null', 'https://example.invalid']) {
    const denied = await revoke(keep, requestOrigin);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal((await revoke(undefined, origin)).status, 401);
  await send(old, {type:'hello'}, frame => frame.type === 'ready');
  const friendRequest = waitFor(peer, frame => frame.type === 'friend_request');
  old.send(JSON.stringify({type:'friend_request', to:'SessionFixtureBob'}));
  await friendRequest;
  await send(peer, {type:'friend_accept', with:'SessionFixtureAlice'},
    frame => frame.type === 'friend_status' && frame.status === 'accepted');
  const incoming = waitFor(peer, frame => frame.type === 'incoming_call');
  const call = await send(old, {type:'call_start', to:'SessionFixtureBob'}, frame => frame.type === 'call_started');
  assert.equal((await incoming).callId, call.callId);
  await send(peer, {type:'call_accept', callId:call.callId}, frame => frame.type === 'call_accepted');

  const ended = waitFor(peer, frame => frame.type === 'call_ended' && frame.callId === call.callId);
  const closes = [once(old, 'close'), once(oldTab, 'close')];
  const result = await revoke(keep, origin);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.equal(result.headers.has('set-cookie'), false);
  assert.deepEqual(await result.json(), {ok:true});
  for (const [code, reason] of await Promise.all(closes)) {
    assert.equal(code, 1008);
    assert.equal(String(reason), 'Session signed out on another device.');
  }
  assert.equal((await ended).reason, 'disconnected');
  assert.equal((await revoke(oldCookie, origin)).status, 401);
  assert.equal((await revoke(dormant, origin)).status, 401);
  await open(oldCookie, false);
  for (const socket of [current, sharedCookieTab, peer]) {
    const rechecked = await send(socket, {type:'hello'}, frame => frame.type === 'ready');
    assert.equal(rechecked.revokeOtherSessions, true);
  }
  assert.deepEqual(await (await revoke(keep, origin)).json(), {ok:true});
});

test('web Account Settings asks before posting, and reports only the confirmed outcome', async () => {
  const vm = require('node:vm');
  const html = await fs.readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(html, /id="signOutOtherDevicesStatus"[^>]+role="status"/);
  const script = await fs.readFile(path.join(ROOT, 'public/password-settings.js'), 'utf8');
  let click, approved = false, mode = 'ok', calls = 0;
  const button = {disabled: false, addEventListener(type, handler) {
    assert.equal(type, 'click');
    click = handler;
  }};
  const status = {textContent: '', classList: new Set()};
  status.classList.remove = status.classList.delete;
  vm.runInNewContext(script, {
    document: {getElementById: id => ({signOutOtherDevices: button, signOutOtherDevicesStatus: status}[id])},
    async showConfirm() { return approved; },
    async fetch(endpoint, options) {
      calls++;
      assert.equal(endpoint, '/api/auth/sessions/revoke-others');
      assert.equal(options.method, 'POST');
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.body, undefined);
      return {ok: mode === 'ok', status: mode === 'ok' ? 200 : 503, json: async () => ({ok:true})};
    }
  });
  await click();
  assert.equal(calls, 0);
  assert.equal(button.disabled, false);
  approved = true;
  await click();
  assert.equal(calls, 1);
  assert.match(status.textContent, /Other devices were signed out/);
  mode = 'failure';
  await click();
  assert.equal(calls, 2);
  assert.match(status.textContent, /Could not confirm/);
  assert.equal(button.disabled, false);
});
