const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');

const SERVER_STARTUP_TIMEOUT_MS = 20000;
const SERVER_STARTUP_PROBE_TIMEOUT_MS = 500;
const tempDir = mkdtempSync(path.join(os.tmpdir(), 'minecord-test-'));
const databaseFile = path.join(tempDir, 'minecord.sqlite');
const init = spawnSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite');
const legacy = new DatabaseSync(process.env.DATABASE_URL);
legacy.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '', minecraft TEXT, created_at INTEGER NOT NULL)");
legacy.close();
require('./server/database').writeState({
  users: {}, servers: [], messages: {}, friends: {}, invites: {},
  oauthStates: {}, gameActivities: {}, dmRead: {}
})`], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, DATABASE_URL: databaseFile },
  encoding: 'utf8'
});
if (init.status !== 0) throw new Error(`Could not initialize isolated test database: ${init.stderr}`);

function availablePort() {
  return new Promise((resolve, reject) => {
    const listener = http.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function startServer(port, ownerUserId = '', developerLoginsPath = '', ringTimeout = '', nitroGrantUsername = '', questsFilename = '', questRewardsMode = '', moderationEnabled = false) {
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      CALL_RING_TIMEOUT_MS: ringTimeout,
      HOST: '127.0.0.1',
      APP_URL: origin,
      DATABASE_URL: databaseFile,
      MINECORD_DEV_LOGINS_PATH: developerLoginsPath,
      MINECORD_QUESTS_FILE: questsFilename,
      MINECORD_QUEST_REWARDS_MODE: questRewardsMode,
      MINECORD_MODERATION_ENABLED: moderationEnabled ? 'true' : '',
      APP_OWNER_USER_ID: ownerUserId,
      APP_OWNER_USERNAME: '',
      APP_OWNER_NITRO_USERNAME: nitroGrantUsername,
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      MICROSOFT_CLIENT_ID: '',
      MICROSOFT_CLIENT_SECRET: '',
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
      STUN_URL: '',
      TURN_URL: '',
      TURN_USERNAME: '',
      TURN_CREDENTIAL: '',
      TURN_SHARED_SECRET: '',
      TURN_CREDENTIAL_TTL_SECONDS: '',
      METERED_APP_NAME: 'minecord',
      METERED_SECRET_KEY: '',
      METERED_CREDENTIAL_TTL_SECONDS: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  let probeResult = 'No readiness response was received.';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const startupDeadline = Date.now() + SERVER_STARTUP_TIMEOUT_MS;
  while (Date.now() < startupDeadline) {
    if (child.exitCode !== null) throw new Error(`Server exited early:\n${stdout}${stderr}`);
    try {
      const probeTimeout = Math.min(SERVER_STARTUP_PROBE_TIMEOUT_MS, Math.max(1, startupDeadline - Date.now()));
      const response = await fetch(`${origin}/api/config`, { signal: AbortSignal.timeout(probeTimeout) });
      if (response.ok) return { child, origin };
      probeResult = `HTTP ${response.status}: ${await response.text()}`;
    } catch (error) { probeResult = error.message; }
    await new Promise(resolve => setTimeout(resolve, Math.min(100, Math.max(0, startupDeadline - Date.now()))));
  }
  child.kill();
  throw new Error(`Server did not start (${probeResult}):\n${stdout}${stderr}`);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

async function createAccount(origin, username, { onboard = true } = {}) {
  const response = await fetch(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username, password: 'A-long-test-passphrase!' })
  });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie);
  if (onboard) {
    const completed = await fetch(`${origin}/api/onboarding/complete`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ acceptedGuidelines: true })
    });
    assert.equal(completed.status, 200);
  }
  return cookie;
}

async function loginAccount(origin, username, password = 'A-long-test-passphrase!') {
  const response = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username, password })
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie);
  return cookie;
}

async function openSocket(origin, cookie) {
  const socket = new WebSocket(origin.replace(/^http/, 'ws'), {
    headers: { Cookie: cookie, Origin: origin }
  });
  const readyResult = waitFor(socket, message => message.type === 'ready')
    .then(ready => ({ ready }), error => ({ error }));
  try {
    await once(socket, 'open');
  } catch (error) {
    await readyResult;
    throw error;
  }
  const result = await readyResult;
  if (result.error) throw result.error;
  const { ready } = result;
  return { socket, ready };
}

function waitFor(socket, predicate, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`Timed out waiting for WebSocket message: ${predicate.toString()}`)), timeout);
    const onMessage = raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (predicate(message)) finish(null, message);
    };
    const onError = error => finish(error);
    const onClose = (code, reason) => finish(new Error(`WebSocket closed before expected message (${code}): ${reason}`));
    function finish(error, message) {
      clearTimeout(timer);
      socket.off('message', onMessage);
      socket.off('error', onError);
      socket.off('close', onClose);
      error ? reject(error) : resolve(message);
    }
    socket.on('message', onMessage);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

function sendAndWait(socket, message, predicate) {
  const result = waitFor(socket, predicate);
  socket.send(JSON.stringify(message));
  return result;
}

async function closeSocket(socket) {
  if (socket.readyState === WebSocket.CLOSED) return;
  const closed = once(socket, 'close');
  socket.close();
  await closed;
}

test('server-verified friendship automatically credits each quest once and marks displayed rewards seen', { timeout: 30000 }, async () => {
  const questFile = path.join(tempDir, 'automatic-quest-fixture.json');
  writeFileSync(questFile, JSON.stringify({ quests: [
    { id: 'make-a-friend', title: 'Make a friend', description: 'Accept a MineCord friendship.', rewardCredits: 35,
      completion: { type: 'friend-accepted', startsAt: new Date(Date.now() - 1000).toISOString() } },
    { id: 'outside-game', title: 'Build a castle', description: 'Build a castle in any world.', rewardCredits: 70 }
  ] }));
  const running = await startServer(await availablePort(), '', '', '', '', questFile, 'automatic');
  let a, b;
  try {
    const aliceCookie = await createAccount(running.origin, 'quest_alice');
    const bobCookie = await createAccount(running.origin, 'quest_bob');
    const headers = { Cookie: aliceCookie, Origin: running.origin, 'Content-Type':'application/json' };
    const get = async () => (await fetch(running.origin + '/api/quests', { headers })).json();
    const initial = await get();
    assert.equal(initial.autoClaims, true);
    assert.equal(initial.hasNewRewards, false);
    assert.equal(initial.quests.find(q => q.id === 'outside-game').completionStatus, 'unsupported');
    a = (await openSocket(running.origin, aliceCookie)).socket;
    b = (await openSocket(running.origin, bobCookie)).socket;
    await sendAndWait(a, { type:'friend_request', to:'quest_bob' }, m => m.type === 'friend_status' && m.status === 'pending');
    assert.equal((await get()).quests.find(q => q.id === 'make-a-friend').claimedReward, undefined);
    const award = waitFor(a, m => m.type === 'quest_reward' && m.hasNewRewards === true);
    const peerAward = waitFor(b, m => m.type === 'quest_reward' && m.hasNewRewards === true);
    b.send(JSON.stringify({ type:'friend_accept', with:'quest_alice' }));
    await Promise.all([award, peerAward]);
    const result = await get();
    assert.equal(result.hasNewRewards, true);
    const credited = result.quests.find(q => q.id === 'make-a-friend');
    assert.equal(credited.claimedReward, 35);
    assert.equal(credited.autoCredited, true);
    assert.equal(credited.newReward, true);
    const replay = await fetch(running.origin + '/api/quests/evaluate', { method:'POST', headers });
    assert.equal(replay.status, 200);
    assert.deepEqual((await replay.json()).newRewards, []);
    const acknowledged = await fetch(running.origin + '/api/quests/rewards/seen', {
      method:'POST', headers, body:JSON.stringify({questIds:['make-a-friend']})
    });
    assert.equal(acknowledged.status, 200);
    assert.equal((await acknowledged.json()).hasNewRewards, false);
    const after = await get();
    assert.equal(after.hasNewRewards, false);
    assert.equal(after.quests.find(q => q.id === 'make-a-friend').claimedReward, 35);
  } finally {
    if (a) await closeSocket(a);
    if (b) await closeSocket(b);
    await stopServer(running.child);
    rmSync(questFile, { force: true });
  }
});

test('official #general greetings automatically pay once and notify the sender', { timeout: 30000 }, async () => {
  const questFile = path.join(tempDir, 'greeting-quest-fixture.json');
  writeFileSync(questFile, JSON.stringify({ quests: [{
    id: 'welcome-fixture', title: 'Say hi in the official MineCord server',
    description: 'Post a greeting in general.', rewardCredits: 45,
    completion: { type: 'official-server-greeting', startsAt: new Date(Date.now() - 1000).toISOString() }
  }] }));
  const port = await availablePort();
  let running = await startServer(port);
  const origin = running.origin;
  let player, observer;
  try {
    const ownerCookie = await createAccount(origin, 'GreetingOwner');
    const playerCookie = await createAccount(origin, 'GreetingPlayer');
    const owner = (await httpJson(origin, '/api/auth/me', { cookie: ownerCookie })).json.user;
    await stopServer(running.child);
    running = await startServer(port, owner.id, '', '', '', questFile, 'automatic');
    const create = await httpJson(origin, '/api/official-server/create', { cookie: ownerCookie, method: 'POST' });
    assert.ok([200, 201].includes(create.response.status));
    assert.equal((await httpJson(origin, '/api/official-server/join', {
      cookie: playerCookie, method: 'POST'
    })).response.status, 200);
    player = (await openSocket(origin, playerCookie)).socket;
    observer = (await openSocket(origin, ownerCookie)).socket;
    const quest = async cookie => (await httpJson(origin, '/api/quests', { cookie })).json;
    const sendMessage = (scope, text) => sendAndWait(player, { type: 'message', scope, text },
      m => m.type === 'message' && m.scope === scope && m.item?.text === text);
    const namesake = await sendAndWait(player, { type: 'create_server', name: 'MineCord' },
      m => m.type === 'server_created');
    await sendMessage(namesake.server.id + ':general', 'Hi');
    assert.equal((await quest(playerCookie)).quests[0].completionStatus, 'pending');

    const scope = require('../server/quests').OFFICIAL_GREETING_SCOPE;
    const nonGreeting = await sendMessage(scope, 'Good morning');
    await sendAndWait(player, { type: 'edit_message', scope, messageId: nonGreeting.item.id, text: 'Hello' },
      m => m.type === 'message_edited');
    assert.equal((await quest(playerCookie)).quests[0].completionStatus, 'pending');

    const reward = waitFor(player, m => m.type === 'quest_reward');
    await Promise.all([sendMessage(scope, 'Hello everyone!'), reward]);
    const earned = await quest(playerCookie);
    assert.equal(earned.hasNewRewards, true);
    assert.equal(earned.quests[0].claimedReward, 45);
    assert.equal(earned.quests[0].autoCredited, true);
    assert.equal((await quest(ownerCookie)).hasNewRewards, false);

    await sendMessage(scope, 'Hey MineCord!');
    const check = await httpJson(origin, '/api/quests/evaluate', { cookie: playerCookie, method: 'POST' });
    assert.deepEqual(check.json.newRewards, []);
    const shop = await httpJson(origin, '/api/shop', { cookie: playerCookie });
    assert.equal(shop.json.transactions.filter(row => row.kind === 'quest_reward').length, 1);
    const seen = await httpJson(origin, '/api/quests/rewards/seen', {
      cookie: playerCookie, method: 'POST', body: { questIds: ['welcome-fixture'] }
    });
    assert.deepEqual(seen.json, { ok: true, hasNewRewards: false });
  } finally {
    if (player) await closeSocket(player);
    if (observer) await closeSocket(observer);
    await stopServer(running.child);
    rmSync(questFile, { force: true });
  }
});

test('private world saving and sharing uses the signed-in owner and accepted friend', { timeout: 30000 }, async () => {
  const { origin, child } = await startServer(await availablePort());
  const sockets = [];
  const request = async (route, cookie, method = 'GET', body) => {
    const response = await fetch(origin + route, {
      method, headers: { Origin: origin, ...(cookie && { Cookie: cookie }), 'Content-Type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    const owner = await createAccount(origin, 'bookmark_owner');
    const peer = await createAccount(origin, 'bookmark_friend');
    const created = await request('/api/games/servers', owner, 'POST', {
      edition: 'bedrock', name: 'Test world', address: 'play.example.com', port: 19133, notes: 'private label'
    });
    assert.equal(created.status, 201);
    const route = '/api/games/servers/' + created.body.server.id + '/share-bookmark';
    assert.equal((await request(route, null, 'POST', { username: 'bookmark_friend' })).status, 401);
    assert.equal((await request(route, owner, 'POST', { username: 'bookmark_friend' })).status, 403);
    const a = (await openSocket(origin, owner)).socket;
    sockets.push(a);
    const b = (await openSocket(origin, peer)).socket;
    sockets.push(b);
    const invite = waitFor(b, m => m.type === 'friend_request' && m.from === 'bookmark_owner');
    a.send(JSON.stringify({ type: 'friend_request', to: 'bookmark_friend' }));
    await invite;
    await sendAndWait(b, { type: 'friend_accept', with: 'bookmark_owner' }, m =>
      m.type === 'friend_status' && m.status === 'accepted');
    assert.deepEqual(await request(route, owner, 'POST', { username: 'bookmark_friend' }), {
      status: 201, body: { shared: true, alreadyShared: false }
    });
    assert.deepEqual(await request(route, owner, 'POST', { username: 'bookmark_friend' }), {
      status: 200, body: { shared: true, alreadyShared: true }
    });
    const mine = (await request('/api/games/worlds/discover', owner)).body.worlds;
    const received = (await request('/api/games/worlds/discover', peer)).body.worlds;
    assert.deepEqual(mine.map(w => [w.notes, w.sharedBy]), [['private label', null]]);
    assert.deepEqual(received.map(w => [w.notes, w.sharedBy, w.port]), [['', 'bookmark_owner', 19133]]);
  } finally {
    await Promise.all(sockets.map(closeSocket));
    await stopServer(child);
  }
});

test('community rules are public and reachable from the website and app', { timeout: 30000 }, async () => {
  const { child, origin } = await startServer(await availablePort());
  try {
    const rules = await fetch(origin + '/community-rules');
    assert.equal(rules.status, 200);
    assert.match(rules.headers.get('content-type'), /text\/html/);
    const html = await rules.text();
    assert.match(html, /<h1>MineCord Community Rules<\/h1>/);
    assert.match(html, /Protect private information/);
    assert.match(html, /href="\/privacy"/);
    for (const route of ['/', '/download', '/app']) {
      const page = await fetch(origin + route);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /href="\/community-rules"/, route);
    }
  } finally {
    await stopServer(child);
  }
});

test('serves the app, download page, and separate developer portal routes', { timeout: 30000 }, async () => {
  const port = await availablePort();
  const configPath = path.join(tempDir, 'persistent-portal-DEV-LOGINS.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = 'portal-test-passphrase';
  writeFileSync(configPath, JSON.stringify({
    version: 1,
    users: [{
      id: crypto.randomUUID(),
      username: 'persistent-owner',
      passwordSalt: salt,
      passwordHash: crypto.scryptSync(password, salt, 64, {
        N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024
      }).toString('hex'),
      role: 'owner',
      approved: true
    }],
    invitations: [],
    secrets: {},
    ai: {}
  }));
  const running = await startServer(port, '', configPath);
  try {
    const app = await fetch(`${running.origin}/app`);
    assert.equal(app.status, 200);
    assert.match(await app.text(), /<title>MineCord/);

    const downloads = await fetch(`${running.origin}/download`);
    assert.equal(downloads.status, 200);
    assert.match(await downloads.text(), /Download MineCord/);

    const developerPortal = await fetch(`${running.origin}/dev`);
    assert.equal(developerPortal.status, 200);
    assert.match(await developerPortal.text(), /Developer Portal|Developer Hub|MINECORD Developer/i);
    const portalLogin = await fetch(`${running.origin}/dev/api/login`, {
      method: 'POST',
      headers: { Origin: running.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'persistent-owner', password })
    });
    assert.equal(portalLogin.status, 200);
  } finally {
    await stopServer(running.child);
  }
});

test('accounts, server permissions, DM history, unread state, and reconnects', { timeout: 60000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket, charlieSocket;
  try {
    const frontendResponse = await fetch(running.origin);
    assert.equal(frontendResponse.status, 200);
    assert.match(await frontendResponse.text(), /<title>MineCord — Minecraft Chat, Servers & Voice<\/title>/);
    const appLoginPage = await fetch(`${running.origin}/app`);
    assert.match(await appLoginPage.text(), /Password \(8\+ characters\)/);
    const frontendScript = await fetch(`${running.origin}/features.js`);
    assert.equal(frontendScript.status, 200);
    assert.match(await frontendScript.text(), /MineCord Shop/);
    const licensedFont = await fetch(`${running.origin}/fonts/vt323.ttf`);
    assert.equal(licensedFont.status, 200);
    assert.ok((await licensedFont.arrayBuffer()).byteLength > 100000);
    const rejectedOrigin = await fetch(`${running.origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' },
      body: JSON.stringify({ username: 'alice', password: 'A-long-test-passphrase!' })
    });
    assert.equal(rejectedOrigin.status, 403);
    const register = (username, password) => fetch(`${running.origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username, password })
    });
    assert.equal((await register('password_seven', 'seven77')).status, 400);
    assert.equal((await register('password_eight', 'eight888')).status, 201);
    assert.equal((await register('password_max', 'x'.repeat(200))).status, 201);
    assert.equal((await register('password_over', 'x'.repeat(201))).status, 400);
    assert.ok(await loginAccount(running.origin, 'password_eight', 'eight888'));
    assert.ok(await loginAccount(running.origin, 'password_max', 'x'.repeat(200)));
    const unauthorizedRtcConfig = await fetch(`${running.origin}/api/rtc-config`);
    assert.equal(unauthorizedRtcConfig.status, 401);
    const unauthorizedRtcUsage = await fetch(`${running.origin}/api/rtc-usage`);
    assert.equal(unauthorizedRtcUsage.status, 401);
    const aliceCookie = await createAccount(running.origin, 'alice', { onboard: false });
    assert.ok(await loginAccount(running.origin, 'alice'));
    const rtcResponse = await fetch(`${running.origin}/api/rtc-config`, { headers: { Cookie: aliceCookie } });
    assert.equal(rtcResponse.headers.get('cache-control'), 'no-store');
    const rtcConfig = await rtcResponse.json();
    assert.deepEqual(rtcConfig.iceServers, [{ urls: ['stun:stun.l.google.com:19302'] }]);
    assert.equal(rtcConfig.turn.configured, false);
    assert.match(rtcConfig.warnings.join(' '), /TURN relay is not configured/);
    const usageWithoutMetered = await fetch(`${running.origin}/api/rtc-usage`, { headers: { Cookie: aliceCookie } });
    assert.equal(usageWithoutMetered.status, 503);
    let bobCookie = await createAccount(running.origin, 'bob', { onboard: false });
    const aliceProfileResponse = await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: aliceCookie } });
    const aliceProfile = await aliceProfileResponse.json();
    assert.equal(aliceProfile.user.role, 'new_member');
    const rejectedOnboarding = await fetch(`${running.origin}/api/onboarding/complete`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ acceptedGuidelines: false, displayName: 'alice' })
    });
    assert.equal(rejectedOnboarding.status, 400);
    const completedAliceOnboarding = await fetch(`${running.origin}/api/onboarding/complete`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ acceptedGuidelines: true, displayName: 'Alice' })
    });
    assert.equal((await completedAliceOnboarding.json()).user.role, 'member');
    const completedBobOnboarding = await fetch(`${running.origin}/api/onboarding/complete`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ acceptedGuidelines: true, displayName: 'Bob' })
    });
    assert.equal((await completedBobOnboarding.json()).user.role, 'member');
    assert.equal((await fetch(`${running.origin}/api/onboarding/complete`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ acceptedGuidelines: true, displayName: 'Bob' })
    })).status, 409);
    const unlinkedResponse = await fetch(`${running.origin}/api/auth/links`, { headers: { Cookie: aliceCookie } });
    const unlinked = await unlinkedResponse.json();
    assert.deepEqual(unlinked.accounts, []);
    assert.equal(unlinked.hasLocalPassword, true);
    assert.equal((await fetch(`${running.origin}/api/auth/links`, { headers: { Origin: running.origin } })).status, 401);
    const unavailableLink = await fetch(`${running.origin}/api/auth/links/google/start`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: '{}'
    });
    assert.equal(unavailableLink.status, 503);
    const crossOriginLink = await fetch(`${running.origin}/api/auth/links/google/start`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: 'https://untrusted.example' },
      body: '{}'
    });
    assert.equal(crossOriginLink.status, 403);
    const shopUnauthenticated = await fetch(`${running.origin}/api/shop`);
    assert.equal(shopUnauthenticated.status, 401);
    const shopState = await fetch(`${running.origin}/api/shop`, { headers: { Cookie: bobCookie } });
    assert.equal(shopState.status, 200);
    const shop = await shopState.json();
    assert.equal(shop.balance, 1000);
    assert.ok(shop.catalog.some(item => item.id === 'demo-decoration-aurora' && item.price === 180));
    assert.equal(shop.currency.label, 'TEST CURRENCY · NO REAL-WORLD VALUE');
    const invalidShopItem = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'administrator-role', idempotencyKey: 'test_idempotency_invalid' })
    });
    assert.equal(invalidShopItem.status, 400);
    const purchaseBody = { itemId: 'demo-decoration-aurora', idempotencyKey: 'demo_purchase_key_0001', price: 1 };
    const purchaseResponse = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify(purchaseBody)
    });
    assert.equal(purchaseResponse.status, 201);
    const purchase = await purchaseResponse.json();
    assert.equal(purchase.transaction.amount, -180);
    assert.equal(purchase.balance, 820);
    const replayResponse = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify(purchaseBody)
    });
    assert.equal((await replayResponse.json()).balance, 820);
    const reusedKeyForDifferentItem = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'demo-nameplate-neon', idempotencyKey: purchaseBody.idempotencyKey })
    });
    assert.equal(reusedKeyForDifferentItem.status, 409);
    const duplicatePurchase = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'demo-decoration-aurora', idempotencyKey: 'demo_purchase_key_0002' })
    });
    assert.equal(duplicatePurchase.status, 409);
    const equipped = await fetch(`${running.origin}/api/shop/equip`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'demo-decoration-aurora', equipped: true })
    });
    assert.equal(equipped.status, 200);
    assert.equal((await equipped.json()).inventory[0].equipped, true);
    const notOwned = await fetch(`${running.origin}/api/shop/equip`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'demo-theme-midnight', equipped: true })
    });
    assert.equal(notOwned.status, 403);
    const titleHeaders = { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin };
    const changeTitle = (itemId, equipped) => fetch(`${running.origin}/api/shop/equip`, {
      method: 'POST', headers: titleHeaders, body: JSON.stringify({ itemId, equipped })
    });
    for (const [slug, name] of [['president', 'PRESIDENT'], ['dictator', 'DICTATOR']]) {
      const itemId = `demo-title-${slug}`;
      assert.equal(shop.catalog.find(item => item.id === itemId)?.name, name);
      const bought = await fetch(`${running.origin}/api/shop/purchase`, {
        method: 'POST', headers: titleHeaders, body: JSON.stringify({ itemId, idempotencyKey: `minecord-title-${slug}` })
      });
      assert.equal(bought.status, 201);
      assert.equal((await changeTitle(itemId, true)).status, 200);
    }
    const unequipped = await changeTitle('demo-title-president', false);
    assert.equal(unequipped.status, 200);
    const titleInventory = (await unequipped.json()).inventory;
    assert.equal(titleInventory.find(item => item.itemId === 'demo-title-president').equipped, false);
    assert.equal(titleInventory.find(item => item.itemId === 'demo-title-dictator').equipped, true);
    const titleProfile = (await (await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: bobCookie } })).json()).user;
    assert.equal(titleProfile.role, 'member');
    assert.equal(titleProfile.title, 'DICTATOR');
    assert.equal((await fetch(`${running.origin}/api/admin/users`, { headers: { Cookie: aliceCookie } })).status, 403);
    await stopServer(running.child);
    running = await startServer(port, aliceProfile.user.id);
    const ownerProfileResponse = await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: aliceCookie } });
    assert.equal((await ownerProfileResponse.json()).user.role, 'app_owner');
    const promoted = await fetch(`${running.origin}/api/admin/users/bob/role`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'developer' })
    });
    assert.equal(promoted.status, 200);
    assert.equal((await promoted.json()).user.role, 'developer');
    const auditResponse = await fetch(`${running.origin}/api/admin/roles/audit`, { headers: { Cookie: aliceCookie } });
    assert.equal((await auditResponse.json()).entries[0].newRole, 'Developer');
    const promotedAdministrator = await fetch(`${running.origin}/api/admin/users/bob/role`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'administrator' })
    });
    assert.equal(promotedAdministrator.status, 200);
    assert.equal((await fetch(`${running.origin}/api/admin/users`, { headers: { Cookie: bobCookie } })).status, 403);
    const administratorCannotManageRoles = await fetch(`${running.origin}/api/admin/users/alice/role`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'member' })
    });
    assert.equal(administratorCannotManageRoles.status, 403);
    const restoredDeveloper = await fetch(`${running.origin}/api/admin/users/bob/role`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'developer' })
    });
    assert.equal(restoredDeveloper.status, 200);
    const cannotCreateOwner = await fetch(`${running.origin}/api/admin/users/bob/role`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'app_owner' })
    });
    assert.equal(cannotCreateOwner.status, 400);
    const bobCannotManageRoles = await fetch(`${running.origin}/api/admin/users/alice/role`, {
      method: 'POST',
      headers: { Cookie: bobCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'member' })
    });
    assert.equal(bobCannotManageRoles.status, 403);
    const ownerCannotDemoteConfiguredOwner = await fetch(`${running.origin}/api/admin/users/alice/role`, {
      method: 'POST',
      headers: { Cookie: aliceCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ role: 'member' })
    });
    assert.equal(ownerCannotDemoteConfiguredOwner.status, 400);
    const invalidLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'alice', password: 'wrong-password' })
    });
    assert.equal(invalidLogin.status, 401);
    const validLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'alice', password: 'A-long-test-passphrase!' })
    });
    assert.equal(validLogin.status, 200);
    const invalidGoogleState = await fetch(`${running.origin}/auth/google/callback?state=invalid&code=unused`);
    const invalidMicrosoftState = await fetch(`${running.origin}/auth/microsoft/callback?state=invalid&code=unused`);
    assert.equal(invalidGoogleState.status, 400);
    assert.equal(invalidMicrosoftState.status, 400);

    const alice = await openSocket(running.origin, aliceCookie);
    const bob = await openSocket(running.origin, bobCookie);
    aliceSocket = alice.socket;
    bobSocket = bob.socket;
    assert.deepEqual(alice.ready.servers, []);
    assert.deepEqual(bob.ready.servers, []);

    const serverCreated = sendAndWait(aliceSocket, { type: 'create_server', name: 'Test Server' }, message => message.type === 'server_created');
    const serverMessage = await serverCreated;
    const serverId = serverMessage.server.id;
    const channelCreated = await sendAndWait(aliceSocket, {
      type: 'create_channel', serverId, name: 'test-room', channelType: 'text'
    }, message => message.type === 'channel_created' && message.serverId === serverId);
    const channelScope = `${serverId}:${channelCreated.channel.id}`;
    const deniedHistory = sendAndWait(bobSocket, { type: 'history', scope: channelScope }, message => message.type === 'error');
    const deniedJoin = sendAndWait(bobSocket, { type: 'join_server', serverId }, message => message.type === 'error');
    const deniedPost = sendAndWait(bobSocket, { type: 'message', scope: channelScope, text: 'not allowed' }, message => message.type === 'error');
    await Promise.all([deniedHistory, deniedJoin, deniedPost]);
    assert.equal((await httpJson(running.origin, '/api/direct-messages/privacy', { cookie: aliceCookie, method: 'POST', body: { allowSharedServerDMs: false } })).response.status, 200);
    for (const [packet, reason] of [
      [{type:'message',scope:channelScope,text:'denied'}, /permission/],
      [{type:'dm',to:'alice',text:'denied'}, /not available/],
      [{type:'group_dm_message',groupId:'fake',text:'denied'}, /not found/]
    ]) {
      const denied = await sendAndWait(bobSocket, {...packet,clientMessageId:'42'}, m => m.type === 'message_send_result');
      assert.equal(denied.clientMessageId, '42');
      assert.equal(denied.ok, false);
      assert.match(denied.error, reason);
    }

    const invite = await sendAndWait(aliceSocket, { type: 'invite_create', serverId }, message => message.type === 'invite');
    const joined = await sendAndWait(bobSocket, { type: 'invite_join', code: invite.code }, message => message.type === 'server_joined');
    assert.equal(joined.server.id, serverId);
    const serverDelivery = waitFor(bobSocket, message => message.type === 'message' && message.scope === channelScope);
    assert.deepEqual(await sendAndWait(aliceSocket, { type: 'message', scope: channelScope, text: 'channel message', clientMessageId:'1' }, m=>m.type==='message_send_result'), {type:'message_send_result',clientMessageId:'1',ok:true});
    const firstChannelMessage = (await serverDelivery).item;
    assert.equal(firstChannelMessage.text, 'channel message');
    const channelEdit = { type: 'edit_message', scope: channelScope, messageId: firstChannelMessage.id, text: 'edited channel message' };
    const notOwner = await sendAndWait(bobSocket, channelEdit, message => message.type === 'error');
    assert.match(notOwner.message, /own messages/);
    const updateToBob = waitFor(bobSocket, message => message.type === 'message_edited' && message.messageId === firstChannelMessage.id);
    const updateToAlice = await sendAndWait(aliceSocket, channelEdit, message => message.type === 'message_edited');
    assert.equal((await updateToBob).text, 'edited channel message');
    assert.ok(updateToAlice.editedAt);

    const friendRequest = waitFor(bobSocket, message => message.type === 'friend_request');
    aliceSocket.send(JSON.stringify({ type: 'friend_request', to: 'bob' }));
    await friendRequest;
    const acceptedAtAlice = waitFor(aliceSocket, message => message.type === 'friend_status' && message.status === 'accepted');
    const acceptedAtBob = sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice' }, message => message.type === 'friend_status' && message.status === 'accepted');
    await Promise.all([acceptedAtAlice, acceptedAtBob]);

    const friendProfileUpdate = waitFor(bobSocket, message => message.type === 'friend_profile' && message.user?.username === 'alice');
    const updatedAliceProfile = await sendAndWait(aliceSocket, {
      type: 'profile', displayName: 'Alice Friend', avatar: 'https://images.example/avatar.png'
    }, message => message.type === 'profile');
    assert.equal(updatedAliceProfile.me.avatar, 'https://images.example/avatar.png');
    assert.equal((await friendProfileUpdate).user.displayName, 'Alice Friend');
    const unsafeAvatar = sendAndWait(aliceSocket, {
      type: 'profile', displayName: 'Alice Friend', avatar: 'javascript:alert(1)'
    }, message => message.type === 'error');
    assert.match((await unsafeAvatar).message, /HTTPS image URL/);

    const room = `${serverId}:voice`;
    const aliceVoiceMembers = sendAndWait(aliceSocket, { type: 'voice_join', room }, message => message.type === 'voice_members' && message.room === room);
    assert.deepEqual((await aliceVoiceMembers).members, ['alice']);
    const bobVoiceJoined = sendAndWait(bobSocket, { type: 'voice_join', room }, message => message.type === 'voice_members' && message.room === room);
    const aliceVoicePeerJoined = waitFor(aliceSocket, message => message.type === 'voice_peer_joined' && message.peer === 'bob');
    await Promise.all([bobVoiceJoined, aliceVoicePeerJoined]);
    const aliceSawVoiceRejoin = waitFor(aliceSocket, message => message.type === 'voice_peer_rejoined' && message.peer === 'bob');
    const bobRejoinedVoice = sendAndWait(bobSocket, { type: 'voice_join', room }, message => message.type === 'voice_members' && message.room === room);
    await Promise.all([aliceSawVoiceRejoin, bobRejoinedVoice]);
    const unauthorizedRoomSignal = sendAndWait(bobSocket, {
      type: 'voice_signal', room, to: 'charlie', data: { description: { type: 'offer', sdp: 'test-sdp' } }
    }, message => message.type === 'error');
    assert.match((await unauthorizedRoomSignal).message, /voice channel/);
    const invalidRoomSignal = sendAndWait(aliceSocket, {
      type: 'voice_signal', room, to: 'bob', data: { description: { type: 'offer', sdp: 'test-sdp' }, candidate: {} }
    }, message => message.type === 'error');
    assert.match((await invalidRoomSignal).message, /signaling data/);
    const roomSignal = waitFor(bobSocket, message => message.type === 'voice_signal' && message.from === 'alice');
    aliceSocket.send(JSON.stringify({ type: 'voice_signal', room, to: 'bob', data: { description: { type: 'offer', sdp: 'test-sdp' } } }));
    assert.equal((await roomSignal).data.description.type, 'offer');
    const aliceLeftVoice = waitFor(bobSocket, message => message.type === 'voice_peer_left' && message.peer === 'alice');
    aliceSocket.send(JSON.stringify({ type: 'voice_leave', room }));
    await aliceLeftVoice;
    bobSocket.send(JSON.stringify({ type: 'voice_leave', room }));

    const incomingCallPromise = waitFor(bobSocket, message => message.type === 'incoming_call');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob', callType: 'private' }, message => message.type === 'call_started');
    const incomingCall = await incomingCallPromise;
    assert.deepEqual(startedCall.participants, ['alice']);
    assert.deepEqual(incomingCall.participants, ['alice']);
    const prematureSignal = sendAndWait(aliceSocket, {
      type: 'call_signal', callId: startedCall.callId, to: 'bob', data: { description: { type: 'offer', sdp: 'test-sdp' } }
    }, message => message.type === 'error');
    assert.match((await prematureSignal).message, /Join the call/);
    const bobAcceptedCall = sendAndWait(bobSocket, { type: 'call_accept', callId: startedCall.callId }, message => message.type === 'call_accepted');
    const aliceSawBobJoin = waitFor(aliceSocket, message => message.type === 'call_member_joined' && message.user === 'bob');
    await Promise.all([bobAcceptedCall, aliceSawBobJoin]);
    const malformedCallSignal = sendAndWait(aliceSocket, {
      type: 'call_signal', callId: startedCall.callId, to: 'bob', data: { candidate: { candidate: 'x'.repeat(5000) } }
    }, message => message.type === 'error');
    assert.match((await malformedCallSignal).message, /signaling data/);
    const acceptedSignal = waitFor(bobSocket, message => message.type === 'call_signal' && message.from === 'alice');
    aliceSocket.send(JSON.stringify({
      type: 'call_signal', callId: startedCall.callId, to: 'bob',
      data: { description: { type: 'offer', sdp: 'test-sdp' } }
    }));
    assert.equal((await acceptedSignal).data.description.type, 'offer');
    const callEnded = waitFor(aliceSocket, message => message.type === 'call_ended' && message.callId === startedCall.callId);
    bobSocket.send(JSON.stringify({ type: 'call_end', callId: startedCall.callId }));
    await callEnded;

    const delivered = waitFor(bobSocket, message => message.type === 'dm' && message.message.text === 'first DM');
    const ack = await sendAndWait(aliceSocket, { type: 'dm', to: 'bob', text: 'first DM', clientMessageId:'2', includeSavedItem: true }, m=>m.type==='message_send_result');
    assert.equal(ack.clientMessageId, '2');
    assert.equal(ack.ok, true);
    assert.equal(ack.savedItem.from, 'alice');
    assert.equal(ack.savedItem.to, 'bob');
    assert.equal(ack.savedItem.text, 'first DM');
    assert.equal(typeof ack.savedItem.at, 'number');
    assert.match(ack.savedItem.id, /^dm/);
    const firstDm = await delivered;
    assert.equal(firstDm.unread, 1);
    const bobEdit = waitFor(bobSocket, m => m.type === 'message_edited' && m.messageId === firstDm.message.id);
    await sendAndWait(aliceSocket, { type: 'edit_message', scope: 'dm:alice::bob', messageId: firstDm.message.id, text: 'corrected first DM' }, m => m.type === 'message_edited');
    assert.equal((await bobEdit).text, 'corrected first DM');
    await closeSocket(bobSocket);
    bobSocket = null;
    aliceSocket.send(JSON.stringify({ type: 'dm', to: 'bob', text: 'second DM while offline' }));
    await waitFor(aliceSocket, message => message.type === 'dm' && message.message.text === 'second DM while offline');
    await closeSocket(aliceSocket);
    aliceSocket = null;
    await stopServer(running.child);

    running = await startServer(port);
    const bobReconnect = await openSocket(running.origin, bobCookie);
    bobSocket = bobReconnect.socket;
    assert.deepEqual(bobReconnect.ready.friends, ['alice']);
    const bobRoleAfterRestart = await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: bobCookie } });
    assert.equal((await bobRoleAfterRestart.json()).user.role, 'developer');
    assert.ok(bobReconnect.ready.dmPeers.includes('alice'));
    assert.equal(bobReconnect.ready.dmUnread.alice, 2);
    assert.equal(bobReconnect.ready.dmLastMessages.alice.text, 'second DM while offline');
    const dmHistory = await sendAndWait(bobSocket, { type: 'dm_history', username: 'alice' }, message => message.type === 'dm_history');
    assert.deepEqual(dmHistory.messages.map(message => message.text), ['corrected first DM', 'second DM while offline']);
    assert.ok(dmHistory.messages[0].editedAt);
    await sendAndWait(bobSocket, { type: 'dm_read', username: 'alice' }, message => message.type === 'dm_unread' && message.count === 0);
    await closeSocket(bobSocket);
    bobSocket = null;
    await stopServer(running.child);

    running = await startServer(port);
    const bobAgain = await openSocket(running.origin, bobCookie);
    bobSocket = bobAgain.socket;
    assert.ok(bobAgain.ready.dmPeers.includes('alice'));
    assert.equal(bobAgain.ready.dmUnread.alice, undefined);
    const charlieCookie = await createAccount(running.origin, 'charlie', { onboard: false });
    const charlie = await openSocket(running.origin, charlieCookie);
    charlieSocket = charlie.socket;
    assert.deepEqual(charlie.ready.servers, []);
    assert.equal(charlie.ready.me.role, 'new_member');
    const charlieShop = await fetch(`${running.origin}/api/shop`, { headers: { Cookie: charlieCookie } });
    assert.equal(charlieShop.status, 200);
    const charliePurchase = await fetch(`${running.origin}/api/shop/purchase`, {
      method: 'POST',
      headers: { Cookie: charlieCookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ itemId: 'demo-decoration-aurora', idempotencyKey: 'new_member_purchase_1' })
    });
    assert.equal(charliePurchase.status, 403);
    assert.deepEqual(charlie.ready.online, ['charlie']);
    const privateHistoryDenied = sendAndWait(charlieSocket, { type: 'dm_history', username: 'alice' }, message => message.type === 'error');
    await privateHistoryDenied;
  } finally {
    for (const socket of [aliceSocket, bobSocket, charlieSocket]) {
      if (socket) await closeSocket(socket).catch(() => {});
    }
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// Bedrock account linking tests
test('Minecraft Java and Bedrock links reject client-supplied identities', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket;
  try {
    const register = await fetch(`${running.origin}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'A-long-test-passphrase!' })
    });
    assert.equal(register.status, 201);
    const { user, session } = await register.json();
    const cookie = register.headers.get('set-cookie');

    const fakeJava = await fetch(`${running.origin}/api/games/accounts/java`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'NotYourJavaProfile', uuid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    });
    assert.equal(fakeJava.status, 410);
    const fakeBedrock = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'TestGamer', xuid: '1234567890123456' })
    });
    assert.equal(fakeBedrock.status, 410);
    assert.match((await fakeBedrock.json()).error, /verified Microsoft sign-in/i);

    const accountsResponse = await fetch(`${running.origin}/api/games/accounts`, { headers: { Cookie: cookie } });
    assert.equal(accountsResponse.status, 200);
    const { accounts } = await accountsResponse.json();
    assert.deepEqual(accounts, []);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Bedrock link endpoint rejects both missing and fabricated XUID values', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket;
  try {
    const register = await fetch(`${running.origin}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'A-long-test-passphrase!' })
    });
    assert.equal(register.status, 201);
    const { session } = await register.json();
    const cookie = register.headers.get('set-cookie');

    const linkResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'UnverifiedTag' })
    });
    assert.equal(linkResponse.status, 410);

    const accountsResponse = await fetch(`${running.origin}/api/games/accounts`, { headers: { Cookie: cookie } });
    const { accounts } = await accountsResponse.json();
    assert.deepEqual(accounts, []);

    // Test XUID validation - invalid format should fail
    const invalidXuidResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'Test', xuid: 'not-a-valid-xuid' })
    });
    assert.equal(invalidXuidResponse.status, 410);

    // Test XUID validation - valid 16-digit format
    const validXuidResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'Test', xuid: '9876543210987654' })
    });
    assert.equal(validXuidResponse.status, 410);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('manual Bedrock linking cannot claim an XUID for another user', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const cookie1 = await createAccount(running.origin, 'user1_bedrock');

    const firstLink = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ username: 'GamerTag1', xuid: '1111111111111111' })
    });
    assert.equal(firstLink.status, 410);

    const cookie2 = await createAccount(running.origin, 'user2_bedrock');

    const linkResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({ username: 'GamerTag2', xuid: '1111111111111111' })
    });
    assert.equal(linkResponse.status, 410);
    const accountsResponse = await fetch(`${running.origin}/api/games/accounts`, { headers: { Cookie: cookie2 } });
    assert.deepEqual((await accountsResponse.json()).accounts, []);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Bedrock account unlinking', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket;
  try {
    const register = await fetch(`${running.origin}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'charlie', password: 'A-long-test-passphrase!' })
    });
    assert.equal(register.status, 201);
    const { session } = await register.json();
    const cookie = register.headers.get('set-cookie');

    const linkResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ username: 'ToUnlink', xuid: '5555555555555555' })
    });
    assert.equal(linkResponse.status, 410);

    // Verify it's linked
    let accountsResponse = await fetch(`${running.origin}/api/games/accounts`, { headers: { Cookie: cookie } });
    let { accounts } = await accountsResponse.json();
    assert.deepEqual(accounts, []);

    // Unlink
    const unlinkResponse = await fetch(`${running.origin}/api/games/accounts/bedrock`, {
      method: 'DELETE', headers: { Cookie: cookie }
    });
    assert.equal(unlinkResponse.status, 404);

    // Verify it's unlinked
    accountsResponse = await fetch(`${running.origin}/api/games/accounts`, { headers: { Cookie: cookie } });
    ({ accounts } = await accountsResponse.json());
    assert.deepEqual(accounts, []);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

// Call functionality tests
test('group calls work with multiple participants', { timeout: 60000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket, charlieSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_call');
    const bobCookie = await createAccount(running.origin, 'bob_call');
    const charlieCookie = await createAccount(running.origin, 'charlie_call');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    const charlie = await openSocket(running.origin, charlieCookie);
    charlieSocket = charlie.socket;
    
    // Make Alice friends with Bob and Charlie
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_call' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_call' }, m => m.type === 'friend_status' && m.status === 'accepted');
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'charlie_call' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(charlieSocket, { type: 'friend_accept', with: 'alice_call' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Small delay to ensure friend status propagates
    await new Promise(r => setTimeout(r, 100));
    
    // Alice starts a group call with Bob and Charlie
    const incomingBob = waitFor(bobSocket, m => m.type === 'incoming_call' && m.typeName === 'group');
    const incomingCharlie = waitFor(charlieSocket, m => m.type === 'incoming_call' && m.typeName === 'group');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: ['bob_call', 'charlie_call'], callType: 'group' }, m => m.type === 'call_started');
    
    const bobIncoming = await incomingBob;
    const charlieIncoming = await incomingCharlie;
    
    assert.deepEqual(startedCall.participants, ['alice_call']);
    assert.equal(startedCall.typeName, 'group');
    assert.deepEqual(bobIncoming.participants, ['alice_call']);
    assert.equal(bobIncoming.typeName, 'group');
    assert.deepEqual(charlieIncoming.participants, ['alice_call']);
    assert.equal(charlieIncoming.typeName, 'group');
    
    // Bob accepts - call_member_joined goes to participants (Alice), not ringing (Charlie)
    const bobAccepted = sendAndWait(bobSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawBobJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'bob_call');
    await Promise.all([bobAccepted, aliceSawBobJoin]);
    
    // Charlie accepts - now Charlie is a participant, so he'll see future joins
    const charlieAccepted = sendAndWait(charlieSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawCharlieJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'charlie_call');
    const bobSawCharlieJoin = waitFor(bobSocket, m => m.type === 'call_member_joined' && m.user === 'charlie_call');
    await Promise.all([charlieAccepted, aliceSawCharlieJoin, bobSawCharlieJoin]);
    
    // All three should be in the call now
    // Verify signaling works between all participants
    const signalToBob = waitFor(bobSocket, m => m.type === 'call_signal' && m.from === 'alice_call');
    aliceSocket.send(JSON.stringify({ type: 'call_signal', callId: startedCall.callId, to: 'bob_call', data: { description: { type: 'offer', sdp: 'test' } } }));
    assert.equal((await signalToBob).from, 'alice_call');
    
    const signalToCharlie = waitFor(charlieSocket, m => m.type === 'call_signal' && m.from === 'bob_call');
    bobSocket.send(JSON.stringify({ type: 'call_signal', callId: startedCall.callId, to: 'charlie_call', data: { description: { type: 'answer', sdp: 'test' } } }));
    assert.equal((await signalToCharlie).from, 'bob_call');
    
    // End call
    const callEnded = waitFor(aliceSocket, m => m.type === 'call_ended' && m.callId === startedCall.callId);
    bobSocket.send(JSON.stringify({ type: 'call_end', callId: startedCall.callId }));
    await callEnded;
    
    // Verify call is cleaned up
    const lateSignal = sendAndWait(aliceSocket, { type: 'call_signal', callId: startedCall.callId, to: 'charlie_call', data: { description: { type: 'offer', sdp: 'test' } } }, m => m.type === 'error');
    assert.match((await lateSignal).message, /Join the call/);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    if (charlieSocket) await closeSocket(charlieSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('call decline works and notifies participants', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_decline');
    const bobCookie = await createAccount(running.origin, 'bob_decline');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    
    // Make them friends
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_decline' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_decline' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Alice calls Bob
    const incomingCall = waitFor(bobSocket, m => m.type === 'incoming_call');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_decline', callType: 'private' }, m => m.type === 'call_started');
    await incomingCall;
    
    // Bob declines. Register both waiters before sending so the immediate
    // call_ended notification cannot race past the test listener.
    const callDeclined = waitFor(aliceSocket, m => m.type === 'call_declined' && m.callId === startedCall.callId);
    const callEnded = waitFor(aliceSocket, m => m.type === 'call_ended' && m.callId === startedCall.callId);
    bobSocket.send(JSON.stringify({ type: 'call_decline', callId: startedCall.callId }));
    const declinedMsg = await callDeclined;
    assert.equal(declinedMsg.user, 'bob_decline');
    await callEnded;
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('call to non-friend is rejected', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_nofriend');
    const bobCookie = await createAccount(running.origin, 'bob_nofriend');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    
    // They are NOT friends
    
    // Alice tries to call Bob (should fail)
    const error = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_nofriend', callType: 'private' }, m => m.type === 'error');
    assert.match(error.message, /online accepted friends/);
    
    // Bob should not receive any incoming call
    let incomingReceived = false;
    const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(false), 2000));
    const incomingPromise = waitFor(bobSocket, m => { incomingReceived = true; return m.type === 'incoming_call'; });
    const result = await Promise.race([incomingPromise, timeoutPromise]);
    assert.equal(result, false);
    assert.equal(incomingReceived, false);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('call to offline user is rejected', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_offline');
    const bobCookie = await createAccount(running.origin, 'bob_offline');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    
    // Make them friends
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_offline' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_offline' }, m => m.type === 'friend_status' && m.status === 'accepted');

    // A closing client socket can finish before the server processes its
    // close. Wait for the authenticated server's own presence notification.
    await sendAndWait(aliceSocket, { type: 'hello' }, m => m.type === 'ready' && m.online.includes('bob_offline'));
    const offline = waitFor(aliceSocket, m => m.type === 'presence' && !m.online.includes('bob_offline'));
    await closeSocket(bobSocket);
    bobSocket = null;
    await offline;
    
    // Alice tries to call Bob (should fail because offline)
    const error = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_offline', callType: 'private' }, m => m.type === 'error');
    assert.match(error.message, /online accepted friends/);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('call cleanup on participant disconnect', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket, charlieSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_cleanup');
    const bobCookie = await createAccount(running.origin, 'bob_cleanup');
    const charlieCookie = await createAccount(running.origin, 'charlie_cleanup');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    const charlie = await openSocket(running.origin, charlieCookie);
    charlieSocket = charlie.socket;
    
    // Make them all friends (Alice with Bob and Charlie, Bob with Charlie)
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_cleanup' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_cleanup' }, m => m.type === 'friend_status' && m.status === 'accepted');
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'charlie_cleanup' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(charlieSocket, { type: 'friend_accept', with: 'alice_cleanup' }, m => m.type === 'friend_status' && m.status === 'accepted');
    await sendAndWait(bobSocket, { type: 'friend_request', to: 'charlie_cleanup' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(charlieSocket, { type: 'friend_accept', with: 'bob_cleanup' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Small delay to ensure friend status propagates
    await new Promise(r => setTimeout(r, 100));
    
    // Alice starts group call with Bob and Charlie
    const incomingBob = waitFor(bobSocket, m => m.type === 'incoming_call');
    const incomingCharlie = waitFor(charlieSocket, m => m.type === 'incoming_call');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: ['bob_cleanup', 'charlie_cleanup'], callType: 'group' }, m => m.type === 'call_started');
    await incomingBob;
    await incomingCharlie;
    
    // Both accept - call_member_joined goes to OTHER participants, not the joiner
    const bobAccepted = sendAndWait(bobSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawBobJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'bob_cleanup');
    await Promise.all([bobAccepted, aliceSawBobJoin]);
    
    const charlieAccepted = sendAndWait(charlieSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawCharlieJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'charlie_cleanup');
    const bobSawCharlieJoin = waitFor(bobSocket, m => m.type === 'call_member_joined' && m.user === 'charlie_cleanup');
    await Promise.all([charlieAccepted, aliceSawCharlieJoin, bobSawCharlieJoin]);
    
    // Charlie disconnects
    const charlieLeft = waitFor(aliceSocket, m => m.type === 'call_member_left' && m.user === 'charlie_cleanup');
    const charlieLeftBob = waitFor(bobSocket, m => m.type === 'call_member_left' && m.user === 'charlie_cleanup');
    await closeSocket(charlieSocket);
    charlieSocket = null;
    await Promise.all([charlieLeft, charlieLeftBob]);
    
    // Call should still work for Alice and Bob (2 participants)
    const signalWorks = waitFor(bobSocket, m => m.type === 'call_signal' && m.from === 'alice_cleanup');
    aliceSocket.send(JSON.stringify({ type: 'call_signal', callId: startedCall.callId, to: 'bob_cleanup', data: { description: { type: 'offer', sdp: 'test' } } }));
    await signalWorks;
    
    // Now Bob disconnects too - call should end for Alice
    const callEnded = waitFor(aliceSocket, m => m.type === 'call_ended' && m.callId === startedCall.callId);
    await closeSocket(bobSocket);
    bobSocket = null;
    await callEnded;
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    if (charlieSocket) await closeSocket(charlieSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('duplicate call to same user is handled', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_dup');
    const bobCookie = await createAccount(running.origin, 'bob_dup');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    
    // Make them friends
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_dup' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_dup' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Small delay
    await new Promise(r => setTimeout(r, 100));
    
    // Alice starts a call
    const incoming1 = waitFor(bobSocket, m => m.type === 'incoming_call');
    const call1 = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_dup', callType: 'private' }, m => m.type === 'call_started');
    await incoming1;
    
    // Alice tries to start another call to Bob while first is still ringing
    // Server may allow it (new call) or reject it - both are acceptable
    // We just verify the first call still works regardless
    const secondCallResult = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_dup', callType: 'private' }, m => m.type === 'call_started', 5000);
    
    // If second call succeeded (different callId), Bob will get a second incoming_call
    // We don't need to handle it - just verify first call works
    if (secondCallResult.callId !== call1.callId) {
      // Second call created - Bob might get another incoming_call, but we ignore it
    }
    
    // First call should still be valid
    const bobAccepts = sendAndWait(bobSocket, { type: 'call_accept', callId: call1.callId }, m => m.type === 'call_accepted');
    const aliceSawJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'bob_dup');
    await Promise.all([bobAccepts, aliceSawJoin]);
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('call signaling validates call membership', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket, charlieSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_signal');
    const bobCookie = await createAccount(running.origin, 'bob_signal');
    const charlieCookie = await createAccount(running.origin, 'charlie_signal');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    const charlie = await openSocket(running.origin, charlieCookie);
    charlieSocket = charlie.socket;
    
    // Make Alice and Bob friends, Charlie is not friends with either
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_signal' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_signal' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Small delay
    await new Promise(r => setTimeout(r, 100));
    
    // Alice and Bob start a call
    const incoming = waitFor(bobSocket, m => m.type === 'incoming_call');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_signal', callType: 'private' }, m => m.type === 'call_started');
    await incoming;
    const bobAccepted = sendAndWait(bobSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawBobJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'bob_signal');
    await Promise.all([bobAccepted, aliceSawBobJoin]);
    
    // Charlie tries to send signaling to the call (should fail)
    const error = await sendAndWait(charlieSocket, { 
      type: 'call_signal', 
      callId: startedCall.callId, 
      to: 'alice_signal', 
      data: { description: { type: 'offer', sdp: 'test' } } 
    }, m => m.type === 'error');
    assert.match(error.message, /Join the call/);
    
    // Alice sends valid signal to Bob (should work)
    const validSignal = waitFor(bobSocket, m => m.type === 'call_signal' && m.from === 'alice_signal');
    aliceSocket.send(JSON.stringify({ type: 'call_signal', callId: startedCall.callId, to: 'bob_signal', data: { description: { type: 'offer', sdp: 'valid' } } }));
    assert.equal((await validSignal).from, 'alice_signal');
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    if (charlieSocket) await closeSocket(charlieSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('missed call history survives restart and belongs to the intended recipient', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port, '', '', '1800');
  const sockets = [];
  try {
    const caller = await createAccount(running.origin, 'missed_caller');
    const recipient = await createAccount(running.origin, 'missed_recipient');
    const left = (await openSocket(running.origin, caller)).socket;
    const right = (await openSocket(running.origin, recipient)).socket;
    sockets.push(left, right);
    await sendAndWait(left, { type: 'friend_request', to: 'missed_recipient' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(right, { type: 'friend_accept', with: 'missed_caller' }, m => m.type === 'friend_status' && m.status === 'accepted');
    const missed = waitFor(right, m => m.type === 'call_cancelled' && m.reason === 'timeout');
    left.send(JSON.stringify({ type: 'call_start', to: 'missed_recipient', mediaType: 'video' }));
    const { callId } = await missed;
    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running = await startServer(port);
    const history = await httpJson(running.origin, '/api/calls/missed', { cookie: recipient });
    assert.equal(history.response.status, 200);
    assert.equal(history.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(history.json.calls.map(({ at, ...call }) => call), [{ callId, from: 'missed_caller', mediaType: 'video' }]);
    assert.deepEqual((await httpJson(running.origin, '/api/calls/missed', { cookie: caller })).json.calls, []);
    assert.equal((await httpJson(running.origin, '/api/calls/missed')).response.status, 401);
  } finally {
    await Promise.allSettled(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('call timeout and ICE candidate exchange', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  let aliceSocket, bobSocket;
  try {
    const aliceCookie = await createAccount(running.origin, 'alice_ice');
    const bobCookie = await createAccount(running.origin, 'bob_ice');
    
    const alice = await openSocket(running.origin, aliceCookie);
    aliceSocket = alice.socket;
    const bob = await openSocket(running.origin, bobCookie);
    bobSocket = bob.socket;
    
    // Make them friends
    await sendAndWait(aliceSocket, { type: 'friend_request', to: 'bob_ice' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(bobSocket, { type: 'friend_accept', with: 'alice_ice' }, m => m.type === 'friend_status' && m.status === 'accepted');
    
    // Small delay
    await new Promise(r => setTimeout(r, 100));
    
    // Alice calls Bob
    const incoming = waitFor(bobSocket, m => m.type === 'incoming_call');
    const startedCall = await sendAndWait(aliceSocket, { type: 'call_start', to: 'bob_ice', callType: 'private' }, m => m.type === 'call_started');
    await incoming;
    
    // Bob accepts
    const bobAccepted = sendAndWait(bobSocket, { type: 'call_accept', callId: startedCall.callId }, m => m.type === 'call_accepted');
    const aliceSawBobJoin = waitFor(aliceSocket, m => m.type === 'call_member_joined' && m.user === 'bob_ice');
    await Promise.all([bobAccepted, aliceSawBobJoin]);
    
    // Exchange ICE candidates
    const candidateReceived = waitFor(bobSocket, m => m.type === 'call_signal' && m.data.candidate);
    aliceSocket.send(JSON.stringify({ 
      type: 'call_signal', 
      callId: startedCall.callId, 
      to: 'bob_ice', 
      data: { candidate: { candidate: 'candidate:1 1 UDP 2122260223 192.168.1.1 54400 typ host', sdpMid: '0', sdpMLineIndex: 0 } } 
    }));
    const candidateMsg = await candidateReceived;
    assert.ok(candidateMsg.data.candidate);
    assert.equal(candidateMsg.from, 'alice_ice');
    
    // Reverse direction
    const candidateReceived2 = waitFor(aliceSocket, m => m.type === 'call_signal' && m.data.candidate);
    bobSocket.send(JSON.stringify({ 
      type: 'call_signal', 
      callId: startedCall.callId, 
      to: 'alice_ice', 
      data: { candidate: { candidate: 'candidate:2 1 UDP 2122260223 192.168.1.2 54401 typ host', sdpMid: '0', sdpMLineIndex: 0 } } 
    }));
    const candidateMsg2 = await candidateReceived2;
    assert.ok(candidateMsg2.data.candidate);
    assert.equal(candidateMsg2.from, 'bob_ice');
  } finally {
    if (aliceSocket) await closeSocket(aliceSocket).catch(() => {});
    if (bobSocket) await closeSocket(bobSocket).catch(() => {});
    await stopServer(running.child);
    rmSync(tempDir, { recursive: true, force: true });
  }
});


async function httpJson(origin, pathname, options = {}) {
  const headers = { Origin: origin };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + pathname, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'manual'
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { response, json, text };
}

test('moderation reports only visible messages, limits abuse, and persists private review', { timeout: 30000 }, async () => {
  const endpoint = '/api/moderation/reports';
  const port = await availablePort();
  let running = await startServer(port);
  const sockets = [];
  const status = r => r.response.status;
  const request = (cookie, body, route = endpoint) =>
    httpJson(running.origin, route, { cookie, body, method: body ? 'POST' : 'GET' });
  const restart = async ownerId => {
    await Promise.allSettled(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running = await startServer(port, ownerId, '', '', '', '', '', true);
  };
  try {
    const owner = await createAccount(running.origin, 'safety_owner');
    const receiver = await createAccount(running.origin, 'safety_receiver');
    const sender = await createAccount(running.origin, 'safety_sender');
    const outsider = await createAccount(running.origin, 'safety_outsider');
    assert.equal(status(await request(receiver, undefined, '/api/moderation/status')), 404);
    assert.equal(status(await request(receiver, {})), 404);
    const disabledSocket = await openSocket(running.origin, receiver);
    sockets.push(disabledSocket.socket);
    assert.equal(disabledSocket.ready.messageReporting, undefined);
    const ownerId = (await request(owner, undefined, '/api/auth/me')).json.user.id;
    await restart(ownerId);
    assert.equal(status(await request(undefined)), 401);
    assert.equal(status(await request(receiver)), 403);
    assert.equal((await fetch(running.origin + '/moderation')).status, 401);
    assert.equal((await fetch(running.origin + '/moderation', { headers: { Cookie: receiver } })).status, 404);
    const reviewPage = await fetch(running.origin + '/moderation', { headers: { Cookie: owner } });
    assert.equal(reviewPage.status, 200);
    assert.equal(reviewPage.headers.get('cache-control'), 'no-store');
    assert.match(reviewPage.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(await reviewPage.text(), /moderation-review\.js/);

    assert.deepEqual((await request(receiver, undefined, '/api/moderation/status')).json, { enabled: true, canReview: false });
    assert.deepEqual((await request(owner, undefined, '/api/moderation/status')).json, { enabled: true, canReview: true });
    const receiverSession = await openSocket(running.origin, receiver);
    const recv = receiverSession.socket;
    const send = (await openSocket(running.origin, sender)).socket;
    sockets.push(recv, send);
    assert.equal(receiverSession.ready.messageReporting, true);
    const arrived = waitFor(recv, m => m.type === 'dm' && m.message.text === 'Selected report text');
    send.send(JSON.stringify({ type: 'dm', to: 'safety_receiver', text: 'Selected report text' }));
    const dm = (await arrived).message;
    await sendAndWait(send, { type: 'dm', to: 'safety_receiver', text: 'Nearby confidential context' },
      m => m.type === 'dm' && m.message.text === 'Nearby confidential context');
    const report = { kind: 'dm', scope: 'safety_sender', messageId: dm.id, reason: 'harassment', description: 'A test description' };
    const forged = await request(outsider, report);
    assert.equal(status(forged), 404);
    assert.deepEqual(forged.json, (await request(outsider, { ...report, messageId: 'dm-missing' })).json);
    assert.equal(status(await request(sender, { ...report, scope: 'safety_receiver' })), 404);
    assert.equal(status(await request(receiver, { ...report, description: 'x'.repeat(501) })), 400);
    const csrf = await fetch(running.origin + endpoint, { method: 'POST',
      headers: { Cookie: receiver, Origin: 'https://unrelated.invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify(report) });
    assert.equal(csrf.status, 403);
    const created = await request(receiver, { ...report, messageText: 'client-forged evidence' });
    assert.equal(status(created), 201);
    assert.equal(created.response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(created.json).sort(), ['reportId','status']);
    const retry = await request(receiver, { ...report, reason: 'spam' });
    assert.equal(status(retry), 200);
    assert.deepEqual(retry.json, created.json);

    const { server } = await sendAndWait(send, { type: 'create_server', name: 'Safety fixture' }, m => m.type === 'server_created');
    const invite = await request(sender, { serverId: server.id }, '/api/invite/create');
    assert.equal(status(invite), 200);
    assert.equal(status(await request(receiver, { code: invite.json.code }, '/api/invite/accept')), 200);
    const scope = server.id + ':general';
    const channelReports = [];
    for (let i = 0; i < 10; i++) {
      const text = 'Channel report item ' + i;
      const got = waitFor(recv, m => m.type === 'message' && m.item.text === text);
      send.send(JSON.stringify({ type: 'message', scope, text }));
      const messageId = (await got).item.id;
      const body = { kind: 'channel', scope, messageId, reason: 'spam' };
      if (i === 0) assert.equal(status(await request(outsider, body)), 404);
      const result = await request(receiver, body);
      assert.equal(status(result), i === 9 ? 429 : 201);
      if (i < 9) channelReports.push(result.json.reportId);
    }
    await restart(ownerId);
    const recvAfter = (await openSocket(running.origin, receiver)).socket;
    const sendAfter = (await openSocket(running.origin, sender)).socket;
    sockets.push(recvAfter, sendAfter);
    const extra = waitFor(recvAfter, m => m.type === 'dm' && m.message.text === 'Report after restart');
    sendAfter.send(JSON.stringify({ type: 'dm', to: 'safety_receiver', text: 'Report after restart' }));
    assert.equal(status(await request(receiver, { ...report, messageId: (await extra).message.id })), 429);
    const queue = await request(owner);
    assert.equal(status(queue), 200);
    assert.equal(queue.response.headers.get('cache-control'), 'no-store');
    assert.equal(queue.json.reports.length, 10);
    const dmEvidence = queue.json.reports.find(row => row.reportId === created.json.reportId);
    assert.equal(dmEvidence.messageText, 'Selected report text');
    assert.equal(dmEvidence.channelScope, null);
    assert.equal(dmEvidence.reason, 'harassment');
    assert.equal(dmEvidence.description, 'A test description');
    assert.equal(Object.hasOwn(dmEvidence, 'reporterId'), false);
    assert.doesNotMatch(queue.text, /Nearby confidential context|client-forged evidence/);
    assert.equal(queue.json.reports.find(row => row.reportId === channelReports[0]).channelScope, scope);
    const senderQueue = await request(sender);
    assert.equal(status(senderQueue), 200);
    assert.deepEqual(senderQueue.json.reports, [], 'server owner cannot review their own messages or DMs');
    assert.equal(status(await request(sender, { decision: 'reviewed' }, endpoint + '/' + dmEvidence.reportId + '/resolve')), 404);
    const resolve = endpoint + '/' + dmEvidence.reportId + '/resolve';
    assert.equal(status(await request(receiver, { decision: 'reviewed' }, resolve)), 403);
    assert.equal(status(await request(owner, { decision: 'banned' }, resolve)), 400);
    const reviewed = await request(owner, { decision: 'reviewed' }, resolve);
    assert.equal(status(reviewed), 200);
    assert.deepEqual((await request(owner, { decision: 'reviewed' }, resolve)).json, reviewed.json);
    assert.equal(status(await request(owner, { decision: 'dismissed' }, resolve)), 409);
    assert.equal((await request(owner)).json.reports.length, 9);
    assert.equal((await request(receiver, report)).json.status, 'reviewed');
    const { DatabaseSync } = require('node:sqlite');
    const store = new DatabaseSync(databaseFile, { readOnly: true });
    try {
      const row = store.prepare('SELECT message_text, description FROM moderation_reports WHERE id = ?').get(dmEvidence.reportId);
      assert.equal(row.message_text, null);
      assert.equal(row.description, null);
      const audit = store.prepare('SELECT actor_id, action FROM moderation_report_audit WHERE report_id = ? ORDER BY created_at').all(dmEvidence.reportId);
      assert.deepEqual(audit.map(item => item.action), ['submitted', 'reviewed']);
      assert.equal(audit[1].actor_id, ownerId);
    } finally { store.close(); }
  } finally {
    await Promise.allSettled(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('scoped moderator removal commits once and never leaks private deletion events', { timeout: 30000 }, async () => {
  const endpoint = '/api/moderation/reports';
  const port = await availablePort();
  let running = await startServer(port);
  const sockets = [];
  const request = (cookie, body, route = endpoint) =>
    httpJson(running.origin, route, { cookie, body, method: body ? 'POST' : 'GET' });
  const restart = async ownerId => {
    await Promise.allSettled(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running = await startServer(port, ownerId, '', '', '', '', '', true);
  };
  const status = r => r.response.status;
  const { DatabaseSync } = require('node:sqlite');
  let db;
  try {
    const admin = await createAccount(running.origin, 'remove_admin');
    const author = await createAccount(running.origin, 'remove_author');
    const reporter = await createAccount(running.origin, 'remove_reporter');
    const moderator = await createAccount(running.origin, 'remove_moderator');
    const outsider = await createAccount(running.origin, 'remove_outsider');
    const idFor = async cookie => (await request(cookie, undefined, '/api/auth/me')).json.user.id;
    const adminId = await idFor(admin), moderatorId = await idFor(moderator);
    await restart(adminId);
    const open = async cookie => {
      const { socket, ready } = await openSocket(running.origin, cookie);
      sockets.push(socket);
      return { socket, ready };
    };
    const [as, rs, ms, os, ownerWs] = await Promise.all([author, reporter, moderator, outsider, admin].map(open));
    const type = name => event => event.type === name;
    const { server } = await sendAndWait(as.socket, { type: 'create_server', name: 'Removal scope' }, type('server_created'));
    const { server: other } = await sendAndWait(os.socket, { type: 'create_server', name: 'Other scope' }, type('server_created'));
    const invite = async (creator, serverId, member) => {
      const code = (await request(creator, { serverId }, '/api/invite/create')).json.code;
      assert.equal(status(await request(member, { code }, '/api/invite/accept')), 200);
    };
    await invite(author, server.id, reporter);
    await invite(author, server.id, moderator);
    await invite(outsider, other.id, reporter);
    const roleUpdate = await sendAndWait(as.socket, { type:'role_create', serverId:server.id, name:'Moderate', permissions:{manageMessages:true} },
      event => event.type === 'server_updated' && event.server.roles.some(role=>role.name==='Moderate'));
    const roleId = roleUpdate.server.roles.find(role => role.name === 'Moderate').id;
    const assign = enabled => sendAndWait(as.socket, { type:'role_assign', serverId:server.id, username:'remove_moderator', roleId, enabled },
      event => event.type === 'server_updated' && Boolean(event.server.memberRoles.remove_moderator?.includes(roleId)) === enabled);
    await assign(true);
    const freshModerator = await open(moderator);
    assert.equal(freshModerator.ready.messageReview, true);
    assert.equal(status(await request(moderator, undefined, '/moderation')), 200);
    const channelScope = server.id+':general', otherScope = other.id+':general';
    const sendChannel = async (sender, scope, text) => (await sendAndWait(sender, {type:'message',scope,text},
      event=>event.type==='message'&&event.item.text===text)).item;
    const sendDm = async text => {
      const expected = waitFor(rs.socket, event=>event.type==='dm'&&event.message.text===text);
      as.socket.send(JSON.stringify({type:'dm',to:'remove_reporter',text}));
      return (await expected).message;
    };
    const removeChannel = await sendChannel(as.socket, channelScope, 'Remove channel fixture');
    const keepChannel = await sendChannel(as.socket, channelScope, 'Keep channel fixture');
    const earlierDm = await sendDm('Already read direct fixture');
    const removeDm = await sendDm('Remove direct fixture');
    await sendAndWait(rs.socket, {type:'dm_read',username:'remove_author'},
      event=>event.type==='dm_unread'&&event.username==='remove_author'&&event.count===0);
    const keepDm = await sendDm('Keep direct fixture');
    const otherMessage = await sendChannel(os.socket, otherScope, 'Unrelated channel fixture');
    const file = async (kind, scope, messageId) => {
      const result = await request(reporter, {kind,scope,messageId,reason:'other'});
      assert.equal(status(result), 201);
      return result.json.reportId;
    };
    const [channelReport,dmReport,otherReport] = await Promise.all([
      file('channel',channelScope,removeChannel.id), file('dm','remove_author',removeDm.id), file('channel',otherScope,otherMessage.id)
    ]);
    const resolve = (cookie, id, decision='removed') => request(cookie, {decision}, endpoint+'/'+id+'/resolve');
    // A delegated moderator's own report must go to an independent reviewer.
    const selfFiled = await request(moderator, {kind:'channel',scope:channelScope,messageId:keepChannel.id,reason:'other'});
    assert.equal(status(selfFiled),201);
    const selfReport=selfFiled.json.reportId;
    const queue = await request(moderator);
    assert.deepEqual(queue.json.reports.map(row=>[row.reportId,row.canRemove]), [[channelReport,true]]);
    for(const decision of ['dismissed','reviewed','removed']){
      assert.equal(status(await resolve(moderator,selfReport,decision)),404);
    }
    assert.ok((await request(admin)).json.reports.some(row=>row.reportId===selfReport));
    assert.equal(status(await resolve(admin,selfReport,'reviewed')),200);
    assert.equal(status(await resolve(moderator,dmReport)),404);
    assert.equal(status(await resolve(moderator,otherReport)),404);
    assert.equal(status(await resolve(outsider,channelReport)),404);
    assert.equal(status(await resolve(reporter,channelReport)),403);

    db=new DatabaseSync(databaseFile);
    db.exec("CREATE TRIGGER moderation_test_fail BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'test rollback'); END;");
    const failed=await resolve(moderator,channelReport);
    assert.equal(status(failed),503);
    const channelAfterFailure=await sendAndWait(rs.socket,{type:'history',scope:channelScope},type('history'));
    assert.ok(channelAfterFailure.messages.some(message=>message.id===removeChannel.id));
    assert.ok((await request(moderator)).json.reports.some(row=>row.reportId===channelReport));
    assert.equal(db.prepare('SELECT count(*) AS total FROM moderation_report_removals WHERE report_id = ?').get(channelReport).total,0);
    db.exec('DROP TRIGGER moderation_test_fail;');
    await assign(false);
    assert.equal(status(await resolve(moderator,channelReport)),403);
    await assign(true);

    const leaked=[];
    const observe=raw=>{const event=JSON.parse(String(raw));if(event.type==='message_deleted')leaked.push(event)};
    os.socket.on('message',observe);
    ownerWs.socket.on('message',observe);
    const deletedChannel=waitFor(rs.socket,event=>event.type==='message_deleted'&&event.messageId===removeChannel.id);
    assert.deepEqual((await resolve(moderator,channelReport)).json,{reportId:channelReport,status:'removed'});
    assert.deepEqual(await deletedChannel,{type:'message_deleted',scope:channelScope,messageId:removeChannel.id});
    assert.deepEqual((await resolve(moderator,channelReport)).json,{reportId:channelReport,status:'removed'});
    const removedForAuthor=waitFor(as.socket,event=>event.type==='message_deleted'&&event.messageId===removeDm.id);
    const removedForReporter=waitFor(rs.socket,event=>event.type==='message_deleted'&&event.messageId===removeDm.id);
    const unreadAfterRemoval=waitFor(rs.socket,event=>event.type==='dm_unread'&&event.username==='remove_author');
    assert.deepEqual((await resolve(admin,dmReport)).json,{reportId:dmReport,status:'removed'});
    assert.equal((await unreadAfterRemoval).count,1,'deleting a read cursor keeps earlier messages read');
    assert.equal((await removedForAuthor).peer,'remove_reporter');
    assert.deepEqual(await removedForReporter,{type:'message_deleted',scope:'dm:remove_author::remove_reporter',messageId:removeDm.id,peer:'remove_author'});
    await sendAndWait(os.socket,{type:'history',scope:otherScope},type('history'));
    assert.deepEqual(leaked,[]);
    assert.deepEqual(db.prepare('SELECT actor_id FROM moderation_report_removals WHERE report_id IN (?,?) ORDER BY created_at').all(channelReport,dmReport).map(row=>row.actor_id),[moderatorId,adminId]);
    assert.equal(db.prepare('SELECT count(*) AS total FROM messages WHERE id IN (?,?)').get(removeChannel.id,removeDm.id).total,0);
    db.close();db=null;
    await restart(adminId);
    const {socket}=await open(reporter);
    const preservedChannel = await sendAndWait(socket,{type:'history',scope:channelScope},type('history'));
    assert.deepEqual(preservedChannel.messages.map(message=>message.id),[keepChannel.id]);
    const preservedDm = await sendAndWait(socket,{type:'dm_history',username:'remove_author'},type('dm_history'));
    assert.deepEqual(preservedDm.messages.map(message=>message.id),[earlierDm.id,keepDm.id]);
    assert.equal((await request(admin)).json.reports.some(row=>row.reportId===otherReport),true);
    const edited=await open(author);
    const editedMessage=await sendChannel(edited.socket,channelScope,'Before edit fixture');
    const editedReport=await file('channel',channelScope,editedMessage.id);
    await sendAndWait(edited.socket,{type:'edit_message',scope:channelScope,messageId:editedMessage.id,text:'After edit fixture'},type('message_edited'));
    assert.equal((await request(moderator)).json.reports.find(row=>row.reportId===editedReport).canRemove,false);
    const stale=await resolve(moderator,editedReport);
    assert.equal(status(stale),409);
    assert.equal(stale.json.code,'message_changed');
  } finally {
    if(db)db.close();
    await Promise.allSettled(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('legacy channel deletion is exact, atomic, and visible only after the commit', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  const sockets = [];
  const open = async cookie => {
    const { socket } = await openSocket(running.origin, cookie);
    sockets.push(socket);
    return socket;
  };
  const closeAll = async () => Promise.allSettled(sockets.splice(0).map(closeSocket));
  const type = name => event => event.type === name;
  let db;
  try {
    const owner = await createAccount(running.origin, 'legacy_delete_owner');
    const user = await createAccount(running.origin, 'legacy_delete_user');
    const outsider = await createAccount(running.origin, 'legacy_delete_outsider');
    const moderator = await open(owner), member = await open(user), other = await open(outsider);
    const { server } = await sendAndWait(moderator, {type:'create_server',name:'Legacy deletion'}, type('server_created'));
    const { server: otherServer } = await sendAndWait(other, {type:'create_server',name:'Outside scope'}, type('server_created'));
    const scope=server.id+':general', otherScope=otherServer.id+':general';
    const invite = await httpJson(running.origin, '/api/invite/create', {cookie:owner,method:'POST',body:{serverId:server.id}});
    assert.equal(invite.response.status,200);
    assert.equal((await httpJson(running.origin,'/api/invite/accept',{cookie:user,method:'POST',body:{code:invite.json.code}})).response.status,200);
    const message = async (socket, scope, text) => (await sendAndWait(socket, {type:'message',scope,text},
      event=>event.type==='message'&&event.item.text===text)).item;
    const target=await message(member,scope,'Selected deletion');
    const sibling=await message(member,scope,'Keep neighboring message');
    const untouched=await message(other,otherScope,'Keep other server');
    const action={type:'delete_message',scope,messageId:target.id};
    const noPermission=await sendAndWait(member,action,type('error'));
    assert.match(noPermission.message,/Manage Messages/);
    assert.equal((await sendAndWait(other, action,type('error'))).message,'Channel not found.');
    assert.equal((await sendAndWait(other,{...action,scope:otherScope},type('error'))).message,'Message not found.');

    const { DatabaseSync }=require('node:sqlite');
    db=new DatabaseSync(databaseFile);
    db.exec("CREATE TRIGGER legacy_channel_delete_fail BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'test rollback'); END;");
    const deletedEvents=[];
    member.on('message',raw=>{const event=JSON.parse(String(raw));if(event.type==='message_deleted')deletedEvents.push(event)});
    const failed=await sendAndWait(moderator,action,type('error'));
    assert.match(failed.message,/could not be deleted/);
    const afterFailure=await sendAndWait(member,{type:'history',scope},type('history'));
    assert.deepEqual(afterFailure.messages.map(row=>row.id),[target.id,sibling.id]);
    assert.deepEqual(deletedEvents,[]);
    db.exec('DROP TRIGGER legacy_channel_delete_fail;');
    // A DELETE on any sibling would indicate a full projection rewrite.
    db.exec(`CREATE TRIGGER legacy_channel_delete_no_rewrite BEFORE DELETE ON messages
      WHEN OLD.id <> '${target.id}' BEGIN SELECT RAISE(ABORT, 'unexpected full write'); END;`);
    const observed=waitFor(member,type('message_deleted'));
    moderator.send(JSON.stringify(action));
    assert.deepEqual(await observed,{type:'message_deleted',scope,messageId:target.id});
    assert.equal(db.prepare('SELECT 1 FROM messages WHERE id=?').get(target.id),undefined);
    assert.ok(db.prepare('SELECT 1 FROM messages WHERE id=?').get(sibling.id));
    assert.ok(db.prepare('SELECT 1 FROM messages WHERE id=?').get(untouched.id));
    db.exec('DROP TRIGGER legacy_channel_delete_no_rewrite;');
    db.close();db=null;
    await closeAll();
    await stopServer(running.child);
    running=await startServer(port);
    const reconnected=await open(user);
    const loaded=await sendAndWait(reconnected,{type:'history',scope},type('history'));
    assert.deepEqual(loaded.messages.map(row=>row.id),[sibling.id]);
  } finally {
    if(db){db.exec('DROP TRIGGER IF EXISTS legacy_channel_delete_fail; DROP TRIGGER IF EXISTS legacy_channel_delete_no_rewrite;');db.close();}
    await closeAll();
    await stopServer(running.child);
  }
});

test('HTTP invitations: create, preview, accept, list, revoke, and authorization', { timeout: 60000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const origin = running.origin;
  try {
    const aliceCookie = await createAccount(origin, 'InviteAlice');
    const bobCookie = await createAccount(origin, 'InviteBob');
    const carolCookie = await createAccount(origin, 'InviteCarol');
    const daveCookie = await createAccount(origin, 'InviteDave');
    const alice = await openSocket(origin, aliceCookie);
    const bob = await openSocket(origin, bobCookie);
    const carol = await openSocket(origin, carolCookie);

    const created = await sendAndWait(alice.socket, { type: 'create_server', name: 'Invite Test Server' }, message => message.type === 'server_created');
    const serverId = created.server.id;

    const denied = await httpJson(origin, '/api/invite/create', { cookie: bobCookie, method: 'POST', body: { serverId } });
    assert.equal(denied.response.status, 403, 'non-members must not create invitations');

    const createdInvite = await httpJson(origin, '/api/invite/create', { cookie: aliceCookie, method: 'POST', body: { serverId } });
    assert.equal(createdInvite.response.status, 200);
    assert.ok(createdInvite.json.code);
    assert.equal(createdInvite.json.url, origin + '/invite/' + createdInvite.json.code);
    assert.equal(createdInvite.json.expiresAt, null, 'shareable links must never expire');
    const code = createdInvite.json.code;

    const preview = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(code));
    assert.equal(preview.response.status, 200);
    assert.equal(preview.json.server.id, serverId);
    assert.equal(preview.json.targeted, false);
    assert.equal(preview.json.expiresAt, null, 'shareable links must never expire');
    assert.ok(!('target' in preview.json));

    const page = await httpJson(origin, '/invite/' + code);
    assert.equal(page.response.status, 200);
    assert.match(page.text, /Server Invitation/);

    const deniedList = await httpJson(origin, '/api/invite/list?serverId=' + encodeURIComponent(serverId), { cookie: carolCookie });
    assert.equal(deniedList.response.status, 403, 'non-members must not list invitations');

    const accepted = await httpJson(origin, '/api/invite/accept', { cookie: bobCookie, method: 'POST', body: { code } });
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.json.server.id, serverId);

    const again = await httpJson(origin, '/api/invite/accept', { cookie: bobCookie, method: 'POST', body: { code } });
    assert.equal(again.response.status, 200);
    assert.equal(again.json.alreadyMember, true, 'repeated acceptance must be idempotent');

    const carolAccepted = await httpJson(origin, '/api/invite/accept', { cookie: carolCookie, method: 'POST', body: { code } });
    assert.equal(carolAccepted.response.status, 200, 'shareable links must support unlimited uses');

    await closeSocket(bob.socket);
    const bobReconnected = await openSocket(origin, bobCookie);
    assert.ok(bobReconnected.ready.servers.some(server => server.id === serverId), 'membership must persist across reconnect');
    bob.socket = bobReconnected.socket;

    const listed = await httpJson(origin, '/api/invite/list?serverId=' + encodeURIComponent(serverId), { cookie: aliceCookie });
    assert.equal(listed.response.status, 200);
    const listedInvite = listed.json.invites.find(invite => invite.code === code);
    assert.ok(listedInvite);
    assert.equal(listedInvite.expires, null, 'shareable links must never expire');
    assert.equal(listedInvite.maxUses, null, 'shareable links must have unlimited uses');

    const deniedRevoke = await httpJson(origin, '/api/invite/revoke', { cookie: bobCookie, method: 'POST', body: { code } });
    assert.equal(deniedRevoke.response.status, 403, 'non-creators must not revoke invitations');

    const revoked = await httpJson(origin, '/api/invite/revoke', { cookie: aliceCookie, method: 'POST', body: { code } });
    assert.equal(revoked.response.status, 200);

    const gone = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(code));
    assert.equal(gone.response.status, 404);
    const deniedAccept = await httpJson(origin, '/api/invite/accept', { cookie: daveCookie, method: 'POST', body: { code } });
    assert.equal(deniedAccept.response.status, 404, 'revoked links must stop working');

    const invalid = await httpJson(origin, '/api/invite/accept', { cookie: carolCookie, method: 'POST', body: { code: 'not-a-real-code' } });
    assert.equal(invalid.response.status, 404);

    await Promise.all([closeSocket(alice.socket), closeSocket(bob.socket), closeSocket(carol.socket)]);
  } finally {
    await stopServer(running.child);
  }
});

test('friend invitations target the right account and enforce friendship', { timeout: 60000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const origin = running.origin;
  try {
    const aliceCookie = await createAccount(origin, 'FriendInviteAlice');
    const bobCookie = await createAccount(origin, 'FriendInviteBob');
    const carolCookie = await createAccount(origin, 'FriendInviteCarol');
    const alice = await openSocket(origin, aliceCookie);
    const bob = await openSocket(origin, bobCookie);
    const carol = await openSocket(origin, carolCookie);

    const incoming = waitFor(bob.socket, message => message.type === 'friend_request' && message.from === 'FriendInviteAlice');
    alice.socket.send(JSON.stringify({ type: 'friend_request', to: 'FriendInviteBob' }));
    await incoming;
    const friendAccepted = waitFor(alice.socket, message => message.type === 'friend_status' && message.status === 'accepted');
    bob.socket.send(JSON.stringify({ type: 'friend_accept', with: 'FriendInviteAlice' }));
    await friendAccepted;

    const created = await sendAndWait(alice.socket, { type: 'create_server', name: 'Friend Invite Server' }, message => message.type === 'server_created');
    const serverId = created.server.id;

    const denied = await httpJson(origin, '/api/invite/friend', { cookie: aliceCookie, method: 'POST', body: { target: 'FriendInviteCarol', serverId } });
    assert.equal(denied.response.status, 403, 'only accepted friends can be invited');

    const invite = await httpJson(origin, '/api/invite/friend', { cookie: aliceCookie, method: 'POST', body: { target: 'FriendInviteBob', serverId } });
    assert.equal(invite.response.status, 200);
    assert.equal(invite.json.target, 'FriendInviteBob');
    assert.equal(invite.json.expiresAt, null, 'targeted invites must never expire');
    assert.ok(invite.json.url.endsWith('/invite/' + invite.json.code));
    const friendListed = await httpJson(origin, '/api/invite/list?serverId=' + encodeURIComponent(serverId), { cookie: aliceCookie });
    const targeted = friendListed.json.invites.find(entry => entry.code === invite.json.code);
    assert.ok(targeted);
    assert.equal(targeted.maxUses, 1, 'targeted invites must stay single-use');
    assert.equal(targeted.expires, null);

    const duplicate = await httpJson(origin, '/api/invite/friend', { cookie: aliceCookie, method: 'POST', body: { target: 'FriendInviteBob', serverId } });
    assert.equal(duplicate.response.status, 409, 'duplicate pending invitations must be rejected');

    const wrongPreview = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(invite.json.code), { cookie: carolCookie });
    assert.equal(wrongPreview.response.status, 200);
    assert.equal(wrongPreview.json.targetMismatch, true, 'the wrong account must be told the invite is not for them');
    assert.ok(!('target' in wrongPreview.json), 'the targeted account name must not be exposed');
    const rightPreview = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(invite.json.code), { cookie: bobCookie });
    assert.equal(rightPreview.response.status, 200);
    assert.equal(rightPreview.json.targetMismatch, false);

    const wrongAccount = await httpJson(origin, '/api/invite/accept', { cookie: carolCookie, method: 'POST', body: { code: invite.json.code } });
    assert.equal(wrongAccount.response.status, 403, 'a targeted invitation must not be usable by another account');

    const accepted = await httpJson(origin, '/api/invite/accept', { cookie: bobCookie, method: 'POST', body: { code: invite.json.code } });
    assert.equal(accepted.response.status, 200);

    const reuse = await httpJson(origin, '/api/invite/accept', { cookie: bobCookie, method: 'POST', body: { code: invite.json.code } });
    assert.equal(reuse.response.status, 404, 'a single-use targeted invitation must be consumed');

    const already = await httpJson(origin, '/api/invite/friend', { cookie: aliceCookie, method: 'POST', body: { target: 'FriendInviteBob', serverId } });
    assert.equal(already.response.status, 400, 'existing members cannot be invited again');

    const secondServer = await sendAndWait(alice.socket, { type: 'create_server', name: 'Decline Test Server' }, message => message.type === 'server_created');
    const declineInvite = await httpJson(origin, '/api/invite/friend', { cookie: aliceCookie, method: 'POST', body: { target: 'FriendInviteBob', serverId: secondServer.server.id } });
    assert.equal(declineInvite.response.status, 200);
    const declined = await httpJson(origin, '/api/invite/decline', { cookie: bobCookie, method: 'POST', body: { code: declineInvite.json.code } });
    assert.equal(declined.response.status, 200);
    const afterDecline = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(declineInvite.json.code));
    assert.equal(afterDecline.response.status, 404);

    await Promise.all([closeSocket(alice.socket), closeSocket(bob.socket), closeSocket(carol.socket)]);
  } finally {
    await stopServer(running.child);
  }
});

test('expired and exhausted invitations are rejected', { timeout: 60000 }, async () => {
  const { DatabaseSync } = require('node:sqlite');
  const port = await availablePort();
  let running = await startServer(port);
  const origin = running.origin;
  let serverId = '';
  try {
    const aliceCookie = await createAccount(origin, 'ExpiryAlice');
    const alice = await openSocket(origin, aliceCookie);
    const created = await sendAndWait(alice.socket, { type: 'create_server', name: 'Expiry Server' }, message => message.type === 'server_created');
    serverId = created.server.id;
    await closeSocket(alice.socket);
    await stopServer(running.child);

    const db = new DatabaseSync(databaseFile);
    const row = db.prepare('SELECT value FROM app_state WHERE id = 1').get();
    const state = JSON.parse(row.value);
    state.invites = state.invites || {};
    state.invites['expired-test-code'] = { serverId, createdBy: 'ExpiryAlice', expires: Date.now() - 1000, createdAt: Date.now() - 100000, uses: 0, maxUses: null };
    state.invites['exhausted-test-code'] = { serverId, createdBy: 'ExpiryAlice', target: 'ExpiryAlice', expires: Date.now() + 100000, createdAt: Date.now(), uses: 1, maxUses: 1 };
    db.prepare('UPDATE app_state SET value = ? WHERE id = 1').run(JSON.stringify(state));
    db.close();

    running = await startServer(port);
    for (const code of ['expired-test-code', 'exhausted-test-code']) {
      const preview = await httpJson(origin, '/api/invite/preview?code=' + encodeURIComponent(code));
      assert.equal(preview.response.status, 404, code + ' must not preview');
      const page = await httpJson(origin, '/invite/' + code);
      assert.equal(page.response.status, 410, code + ' must show the expired page');
      const accepted = await httpJson(origin, '/api/invite/accept', { cookie: aliceCookie, method: 'POST', body: { code } });
      assert.equal(accepted.response.status, 404, code + ' must not be accepted');
    }
  } finally {
    await stopServer(running.child);
  }
});

test('admin ban commands enforce authorization, bans, temp bans, and unbans', { timeout: 60000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  const origin = running.origin;
  try {
    const aliceCookie = await createAccount(origin, 'AdminAlice');
    const profile = await httpJson(origin, '/api/auth/me', { cookie: aliceCookie });
    assert.equal(profile.response.status, 200);
    const ownerId = profile.json.user.id;
    await stopServer(running.child);

    running = await startServer(port, ownerId);
    let bobCookie = await createAccount(origin, 'AdminBob');

    const denied = await httpJson(origin, '/api/admin/command', { cookie: bobCookie, method: 'POST', body: { command: '/appban AdminAlice nope' } });
    assert.equal(denied.response.status, 403, 'non-admins must not run admin commands');

    const banned = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/appban AdminBob testing the ban command' } });
    assert.equal(banned.response.status, 200);
    const blocked = await httpJson(origin, '/api/auth/me', { cookie: bobCookie });
    assert.equal(blocked.response.status, 401, 'banning must invalidate existing sessions');

    const list = await httpJson(origin, '/api/admin/bans', { cookie: aliceCookie });
    assert.equal(list.response.status, 200);
    assert.ok(list.json.active.some(entry => entry.username === 'AdminBob'));

    const unbanned = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/appunban AdminBob' } });
    assert.equal(unbanned.response.status, 200);
    bobCookie = await loginAccount(origin, 'AdminBob');
    const restored = await httpJson(origin, '/api/auth/me', { cookie: bobCookie });
    assert.equal(restored.response.status, 200);

    const tempBanned = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/apptempban AdminBob 30m temporary test ban' } });
    assert.equal(tempBanned.response.status, 200);
    const tempBlocked = await httpJson(origin, '/api/auth/me', { cookie: bobCookie });
    assert.equal(tempBlocked.response.status, 401, 'a temp ban must invalidate existing sessions');
    const tempUnbanned = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/appunban AdminBob' } });
    assert.equal(tempUnbanned.response.status, 200);
    bobCookie = await loginAccount(origin, 'AdminBob');
    const tempRestored = await httpJson(origin, '/api/auth/me', { cookie: bobCookie });
    assert.equal(tempRestored.response.status, 200);

    const tooShort = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/apptempban AdminBob 10s too short' } });
    assert.equal(tooShort.response.status, 400);
    const selfBan = await httpJson(origin, '/api/admin/command', { cookie: aliceCookie, method: 'POST', body: { command: '/appban AdminAlice nope' } });
    assert.equal(selfBan.response.status, 400);
  } finally {
    await stopServer(running.child);
  }
});

test('owner member controls protect access, preserve identity, and persist profile and ban changes', { timeout: 60000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  const origin = running.origin;
  try {
    const ownerCookie = await createAccount(origin, 'DirectoryOwner');
    const memberCookie = await createAccount(origin, 'DirectoryMember');
    const adminCookie = await createAccount(origin, 'DirectoryAdmin');
    const owner = (await httpJson(origin, '/api/auth/me', { cookie: ownerCookie })).json.user;
    const member = (await httpJson(origin, '/api/auth/me', { cookie: memberCookie })).json.user;
    await stopServer(running.child);
    running = await startServer(port, owner.id);
    const write = (pathname, cookie, method, body) => httpJson(origin, pathname, { cookie, method, body });
    const setRole = username => write('/api/admin/users/' + username + '/role', ownerCookie, 'POST', { role: 'administrator' });
    const profilePath = '/api/admin/users/DirectoryMember/profile';
    const edit = (cookie, body) => write(profilePath, cookie, 'PATCH', body);
    const directory = async () => (await httpJson(origin, '/api/admin/users?view=directory', { cookie: ownerCookie })).json.users
      .find(user => user.username === 'DirectoryMember');
    assert.equal((await setRole('DirectoryAdmin')).response.status, 200);
    assert.equal((await edit(memberCookie, { displayName: 'Forbidden' })).response.status, 403);
    assert.equal((await edit(adminCookie, { avatar: '' })).response.status, 403);
    assert.equal((await edit(undefined, { avatar: '' })).response.status, 401);
    const foreign = await fetch(origin + profilePath, {
      method: 'PATCH', headers: { Cookie: ownerCookie, Origin: 'https://unrelated.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Forbidden' })
    });
    assert.equal(foreign.status, 403);
    assert.equal((await write('/api/admin/users/DirectoryOwner/profile', ownerCookie, 'PATCH', { displayName: 'Owner test' })).response.status, 400);
    for (const body of [
      {}, { role: 'administrator' }, { username: 'DifferentMember' }, { displayName: '' }, { displayName: 'a'.repeat(33) },
      { avatar: 'http://cdn.example/photo.png' }, { avatar: 'https://test:secret@cdn.example/photo.png' }, { avatar: {} }
    ]) assert.equal((await edit(ownerCookie, body)).response.status, 400);
    const avatar = 'https://cdn.example/photo.png';
    const updated = await edit(ownerCookie, { displayName: 'Test Builder', avatar });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.json.user.displayName, 'Test Builder');
    assert.equal((await setRole('DirectoryMember')).response.status, 200);
    const updatedMe = (await httpJson(origin, '/api/auth/me', { cookie: memberCookie })).json.user;
    assert.equal(updatedMe.id, member.id);
    assert.equal(updatedMe.username, 'DirectoryMember');
    assert.equal(updatedMe.avatar, avatar);
    assert.equal(updatedMe.role, 'administrator');
    assert.equal((await write('/api/admin/users/DirectoryMember/role', ownerCookie, 'POST', { role: 'member' })).response.status, 200);
    const banned = await write('/api/admin/bans', ownerCookie, 'POST', {
      username: 'DirectoryMember', permanent: true, reason: 'Sample moderation reason'
    });
    assert.equal(banned.response.status, 200);
    assert.equal((await httpJson(origin, '/api/auth/me', { cookie: memberCookie })).response.status, 401);
    assert.deepEqual(await directory(), {
      username: 'DirectoryMember', displayName: 'Test Builder', role: 'member', roleLabel: 'Member', title: null, banned: true
    });
    await stopServer(running.child);
    running = await startServer(port, owner.id);
    assert.equal((await directory()).banned, true);
    assert.equal((await write('/api/admin/bans/DirectoryMember', ownerCookie, 'DELETE')).response.status, 200);
    assert.equal((await directory()).banned, false);
    const verifiedCookie = await loginAccount(origin, 'DirectoryMember');
    assert.equal((await httpJson(origin, '/api/auth/me', { cookie: verifiedCookie })).json.user.avatar, avatar);
    assert.equal((await edit(ownerCookie, { avatar: '' })).response.status, 200);
    assert.equal((await httpJson(origin, '/api/auth/me', { cookie: verifiedCookie })).json.user.avatar, '');
  } finally {
    await stopServer(running.child);
  }
});

test('security headers are set on app and API responses', { timeout: 30000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  try {
    for (const path of ['/api/config', '/app']) {
      const res = await fetch(running.origin + path);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.match(res.headers.get('permissions-policy') || '', /camera=\(self\)/);
      assert.match(res.headers.get('permissions-policy') || '', /microphone=\(self\)/);
    }
  } finally {
    await stopServer(running.child);
  }
});

async function befriend(sender, receiver, senderName, receiverName) {
  const request = waitFor(receiver.socket, message => message.type === 'friend_request' && message.from === senderName);
  sender.socket.send(JSON.stringify({ type: 'friend_request', to: receiverName }));
  await request;
  const acceptedAtSender = waitFor(sender.socket, message => message.type === 'friend_status' && message.status === 'accepted' && message.user === receiverName);
  const acceptedAtReceiver = sendAndWait(receiver.socket, { type: 'friend_accept', with: senderName }, message => message.type === 'friend_status' && message.status === 'accepted');
  await Promise.all([acceptedAtSender, acceptedAtReceiver]);
}

test('group DM creation, membership, realtime messages, unread state, and persistence', { timeout: 60000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const sockets = [];
  try {
    const aliceCookie = await createAccount(running.origin, 'GroupAlice');
    const bobCookie = await createAccount(running.origin, 'GroupBob');
    const carolCookie = await createAccount(running.origin, 'GroupCarol');
    const daveCookie = await createAccount(running.origin, 'GroupDave');
    const alice = await openSocket(running.origin, aliceCookie);
    const bob = await openSocket(running.origin, bobCookie);
    const carol = await openSocket(running.origin, carolCookie);
    const dave = await openSocket(running.origin, daveCookie);
    sockets.push(alice.socket, bob.socket, carol.socket, dave.socket);
    await befriend(alice, bob, 'GroupAlice', 'GroupBob');
    await befriend(alice, carol, 'GroupAlice', 'GroupCarol');
    await befriend(alice, dave, 'GroupAlice', 'GroupDave');

    const bobCreated = waitFor(bob.socket, message => message.type === 'group_dm_created');
    const carolCreated = waitFor(carol.socket, message => message.type === 'group_dm_created');
    const created = await sendAndWait(alice.socket, { type: 'group_dm_create', members: ['GroupBob', 'GroupCarol'], name: 'Build Crew' }, message => message.type === 'group_dm_created');
    const group = created.group;
    assert.equal(group.name, 'Build Crew');
    assert.deepEqual([...group.members].sort(), ['GroupAlice', 'GroupBob', 'GroupCarol']);
    assert.equal((await bobCreated).group.id, group.id);
    assert.equal((await carolCreated).group.id, group.id);

    const bobMessage = waitFor(bob.socket, message => message.type === 'group_dm_message' && message.groupId === group.id);
    const carolMessage = waitFor(carol.socket, message => message.type === 'group_dm_message' && message.groupId === group.id);
    const sent = await sendAndWait(alice.socket, { type: 'group_dm_message', groupId: group.id, text: 'hello group' }, message => message.type === 'group_dm_message' && message.groupId === group.id);
    assert.equal(sent.message.text, 'hello group');
    assert.equal((await bobMessage).message.text, 'hello group');
    assert.equal((await carolMessage).message.text, 'hello group');
    const scope = 'gdm:' + group.id;
    const request = { type: 'edit_message', scope, messageId: sent.message.id, text: 'hello build crew' };
    const deniedEdit = await sendAndWait(dave.socket, request, m => m.type === 'error');
    assert.match(deniedEdit.message, /not found/);
    const carolEdit = waitFor(carol.socket, m => m.type === 'message_edited');
    await sendAndWait(alice.socket, request, m => m.type === 'message_edited');
    assert.equal((await carolEdit).text, 'hello build crew');

    const read = await sendAndWait(bob.socket, { type: 'group_dm_read', groupId: group.id }, message => message.type === 'group_dm_unread' && message.groupId === group.id);
    assert.equal(read.count, 0);

    const deniedHistory = await sendAndWait(dave.socket, { type: 'group_dm_history', groupId: group.id }, message => message.type === 'error');
    assert.match(deniedHistory.message, /not found/i);
    const deniedMessage = await sendAndWait(dave.socket, { type: 'group_dm_message', groupId: group.id, text: 'nope' }, message => message.type === 'error');
    assert.match(deniedMessage.message, /not found/i);

    const daveUpdated = waitFor(dave.socket, message => message.type === 'group_dm_updated' && message.group.id === group.id);
    const aliceAdded = await sendAndWait(alice.socket, { type: 'group_dm_add', groupId: group.id, members: ['GroupDave'] }, message => message.type === 'group_dm_updated' && message.group.id === group.id);
    assert.ok(aliceAdded.group.members.includes('GroupDave'));
    assert.ok((await daveUpdated).group.members.includes('GroupDave'));

    const deniedRename = await sendAndWait(bob.socket, { type: 'group_dm_rename', groupId: group.id, name: 'Hijacked' }, message => message.type === 'error');
    assert.match(deniedRename.message, /owner/i);
    const renamedAtDave = waitFor(dave.socket, message => message.type === 'group_dm_updated' && message.group.name === 'Build Crew 2');
    const renamed = await sendAndWait(alice.socket, { type: 'group_dm_rename', groupId: group.id, name: 'Build Crew 2' }, message => message.type === 'group_dm_updated' && message.group.name === 'Build Crew 2');
    assert.equal(renamed.group.name, 'Build Crew 2');
    assert.equal((await renamedAtDave).group.name, 'Build Crew 2');

    const aliceSawBobLeave = waitFor(alice.socket, message => message.type === 'group_dm_updated' && message.group.id === group.id && !message.group.members.includes('GroupBob'));
    const bobLeft = await sendAndWait(bob.socket, { type: 'group_dm_leave', groupId: group.id }, message => message.type === 'group_dm_left' && message.groupId === group.id);
    assert.equal(bobLeft.groupId, group.id);
    await aliceSawBobLeave;
    const bobDeniedHistory = await sendAndWait(bob.socket, { type: 'group_dm_history', groupId: group.id }, message => message.type === 'error');
    assert.match(bobDeniedHistory.message, /not found/i);

    await closeSocket(alice.socket);
    const aliceReconnected = await openSocket(running.origin, aliceCookie);
    sockets.push(aliceReconnected.socket);
    const persisted = aliceReconnected.ready.groupDms.find(item => item.id === group.id);
    assert.ok(persisted, 'group conversations must survive reconnects');
    assert.equal(aliceReconnected.ready.groupLastMessages[group.id]?.text, 'hello build crew');
  } finally {
    for (const socket of sockets) {
      try { await closeSocket(socket); } catch {}
    }
    await stopServer(running.child);
  }
});

test('configured app owner earns one free Nitro grant and co-owner controls only after joining', { timeout: 60000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  const sockets = [];
  try {
    const ownerCookie = await createAccount(running.origin, 'ConfiguredAppOwner');
    const creatorCookie = await createAccount(running.origin, 'CoOwnerServerCreator');
    const memberCookie = await createAccount(running.origin, 'CoOwnerRegularMember');
    const origin = running.origin;
    const { user } = await (await fetch(origin + '/api/auth/me', { headers: { Cookie: ownerCookie } })).json();
    await stopServer(running.child);
    running = await startServer(port, user.id, '', '', 'ConfiguredAppOwner');
    const appOwner = await openSocket(origin, ownerCookie);
    const creator = await openSocket(origin, creatorCookie);
    const member = await openSocket(origin, memberCookie);
    sockets.push(appOwner.socket, creator.socket, member.socket);
    assert.equal(appOwner.ready.me.role, 'app_owner');
    assert.equal(appOwner.ready.me.nameColor, '#880000');
    assert.equal(appOwner.ready.me.cosmetics.nitro, true);
    assert.equal(member.ready.me.cosmetics.nitro, undefined);
    assert.notEqual(member.ready.me.nameColor, '#880000');

    const created = await sendAndWait(creator.socket, { type: 'create_server', name: 'Co-owner test server' }, m => m.type === 'server_created');
    const serverId = created.server.id;
    const blocked = await sendAndWait(appOwner.socket, { type: 'create_channel', serverId, name: 'not-joined', channelType: 'text' }, m => m.type === 'error');
    assert.match(blocked.message, /server not found/i);
    const invite = await sendAndWait(creator.socket, { type: 'invite_create', serverId }, m => m.type === 'invite');
    const joined = await sendAndWait(appOwner.socket, { type: 'invite_join', code: invite.code }, m => m.type === 'server_joined');
    assert.equal(joined.server.owner, 'CoOwnerServerCreator');
    assert.equal(joined.server.coOwner, 'ConfiguredAppOwner');
    const channel = await sendAndWait(appOwner.socket, { type: 'create_channel', serverId, name: 'owner-room', channelType: 'text' }, m => m.type === 'channel_created');
    assert.equal(channel.channel.name, 'owner-room');
    const role = await sendAndWait(appOwner.socket, { type: 'role_create', serverId, name: 'App owner created', permissions: { manageChannels: true } }, m => m.type === 'server_updated' && m.server.roles.some(r => r.name === 'App owner created'));
    assert.equal(role.server.owner, 'CoOwnerServerCreator');
    const cannotKickCreator = await sendAndWait(appOwner.socket, { type: 'server_member_kick', serverId, username: 'CoOwnerServerCreator' }, m => m.type === 'error');
    assert.match(cannotKickCreator.message, /owner cannot be kicked/i);
    const cannotKickAppOwner = await sendAndWait(creator.socket, { type: 'server_member_kick', serverId, username: 'ConfiguredAppOwner' }, m => m.type === 'error');
    assert.match(cannotKickAppOwner.message, /app owner cannot be kicked/i);
    const shopBefore = await (await fetch(origin + '/api/shop', { headers: { Cookie: ownerCookie } })).json();
    assert.equal(shopBefore.inventory.filter(i => i.itemId === 'minecord-nitro').length, 1);
    assert.equal(shopBefore.transactions.filter(t => t.kind === 'owner_nitro_grant' && t.amount === 0).length, 1);
    assert.equal(shopBefore.transactions.some(t => t.kind === 'nitro_rebate'), false);
    for (const socket of sockets.splice(0)) await closeSocket(socket);
    await stopServer(running.child);
    running = await startServer(port, user.id, '', '', 'ConfiguredAppOwner');
    const shopAfter = await (await fetch(origin + '/api/shop', { headers: { Cookie: ownerCookie } })).json();
    assert.equal(shopAfter.inventory.filter(i => i.itemId === 'minecord-nitro').length, 1);
    assert.equal(shopAfter.transactions.filter(t => t.kind === 'owner_nitro_grant').length, 1);
    assert.equal(shopAfter.balance, shopBefore.balance);
  } finally {
    for (const socket of sockets) { try { await closeSocket(socket); } catch {} }
    await stopServer(running.child);
  }
});

test('custom server roles enforce permissions, assignment, kicks, channel deletion, and persistence', { timeout: 60000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const sockets = [];
  try {
    const aliceCookie = await createAccount(running.origin, 'RoleAlice');
    const bobCookie = await createAccount(running.origin, 'RoleBob');
    const carolCookie = await createAccount(running.origin, 'RoleCarol');
    const alice = await openSocket(running.origin, aliceCookie);
    const bob = await openSocket(running.origin, bobCookie);
    const carol = await openSocket(running.origin, carolCookie);
    sockets.push(alice.socket, bob.socket, carol.socket);

    const created = await sendAndWait(alice.socket, { type: 'create_server', name: 'Role Server' }, message => message.type === 'server_created');
    const serverId = created.server.id;
    assert.deepEqual(created.server.roles, []);
    const inviteBob = await sendAndWait(alice.socket, { type: 'invite_create', serverId }, message => message.type === 'invite');
    await sendAndWait(bob.socket, { type: 'invite_join', code: inviteBob.code }, message => message.type === 'server_joined');
    const inviteCarol = await sendAndWait(alice.socket, { type: 'invite_create', serverId }, message => message.type === 'invite');
    await sendAndWait(carol.socket, { type: 'invite_join', code: inviteCarol.code }, message => message.type === 'server_joined');

    const bobSawModerator = waitFor(bob.socket, message => message.type === 'server_updated' && message.server.id === serverId && message.server.roles.some(role => role.name === 'Moderator'));
    const moderator = await sendAndWait(alice.socket, {
      type: 'role_create', serverId, name: 'Moderator', color: '#2ecc71',
      permissions: { manageChannels: true }
    }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Moderator'));
    const moderatorRole = moderator.server.roles.find(role => role.name === 'Moderator');
    assert.equal(moderatorRole.permissions.manageChannels, true);
    assert.equal(moderatorRole.permissions.manageRoles, false);
    await bobSawModerator;

    const bobAssigned = waitFor(bob.socket, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(moderatorRole.id));
    await sendAndWait(alice.socket, { type: 'role_assign', serverId, username: 'RoleBob', roleId: moderatorRole.id, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(moderatorRole.id));
    await bobAssigned;

    const bobChannel = await sendAndWait(bob.socket, { type: 'create_channel', serverId, name: 'mod-room', channelType: 'text' }, message => message.type === 'channel_created' && message.serverId === serverId);
    assert.equal(bobChannel.channel.name, 'mod-room');
    const carolDeniedChannel = await sendAndWait(carol.socket, { type: 'create_channel', serverId, name: 'carol-room', channelType: 'text' }, message => message.type === 'error');
    assert.match(carolDeniedChannel.message, /Manage Channels/);
    const bobDeniedRole = await sendAndWait(bob.socket, { type: 'role_create', serverId, name: 'Nope', permissions: {} }, message => message.type === 'error');
    assert.match(bobDeniedRole.message, /Manage Roles/);

    const roleManager = await sendAndWait(alice.socket, {
      type: 'role_create', serverId, name: 'Role Manager', permissions: { manageRoles: true }
    }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Role Manager'));
    const roleManagerRole = roleManager.server.roles.find(role => role.name === 'Role Manager');
    await sendAndWait(alice.socket, { type: 'role_assign', serverId, username: 'RoleBob', roleId: roleManagerRole.id, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(roleManagerRole.id));
    const helper = await sendAndWait(bob.socket, { type: 'role_create', serverId, name: 'Helper', permissions: {} }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Helper'));
    const helperRole = helper.server.roles.find(role => role.name === 'Helper');
    await sendAndWait(bob.socket, { type: 'role_assign', serverId, username: 'RoleCarol', roleId: helperRole.id, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleCarol || []).includes(helperRole.id));

    const kicker = await sendAndWait(alice.socket, { type: 'role_create', serverId, name: 'Kicker', permissions: { kickMembers: true } }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Kicker'));
    const kickerRole = kicker.server.roles.find(role => role.name === 'Kicker');
    await sendAndWait(alice.socket, { type: 'role_assign', serverId, username: 'RoleBob', roleId: kickerRole.id, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(kickerRole.id));
    const carolRemoved = waitFor(carol.socket, message => message.type === 'server_removed' && message.serverId === serverId);
    const aliceSawCarolRemoved = waitFor(alice.socket, message => message.type === 'server_updated' && message.server.id === serverId && !message.server.members.includes('RoleCarol'));
    await sendAndWait(bob.socket, { type: 'server_member_kick', serverId, username: 'RoleCarol' }, message => message.type === 'server_updated' && message.server.id === serverId && !message.server.members.includes('RoleCarol'));
    await Promise.all([carolRemoved, aliceSawCarolRemoved]);

    const deletedChannel = waitFor(alice.socket, message => message.type === 'channel_deleted' && message.serverId === serverId && message.channelId === bobChannel.channel.id);
    await sendAndWait(bob.socket, { type: 'delete_channel', serverId, channelId: bobChannel.channel.id }, message => message.type === 'channel_deleted' && message.channelId === bobChannel.channel.id);
    await deletedChannel;

    const bobDeniedRename = await sendAndWait(bob.socket, { type: 'server_update', serverId, name: 'Hijacked' }, message => message.type === 'error');
    assert.match(bobDeniedRename.message, /Manage Server/);
    const adminRole = await sendAndWait(alice.socket, { type: 'role_create', serverId, name: 'Admin', permissions: { manageServer: true } }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Admin'));
    const adminRoleId = adminRole.server.roles.find(role => role.name === 'Admin').id;
    await sendAndWait(alice.socket, { type: 'role_assign', serverId, username: 'RoleBob', roleId: adminRoleId, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(adminRoleId));
    const renamed = await sendAndWait(bob.socket, { type: 'server_update', serverId, name: 'Renamed Role Server' }, message => message.type === 'server_updated' && message.server.name === 'Renamed Role Server');
    assert.equal(renamed.server.name, 'Renamed Role Server');

    const ownerKickDenied = await sendAndWait(bob.socket, { type: 'server_member_kick', serverId, username: 'RoleAlice' }, message => message.type === 'error');
    assert.match(ownerKickDenied.message, /owner/i);

    const messageScope = `${serverId}:general`;
    const deletable = await sendAndWait(alice.socket, { type: 'message', scope: messageScope, text: 'delete this message' }, message => message.type === 'message' && message.item.text === 'delete this message');
    const bobDeniedDelete = await sendAndWait(bob.socket, { type: 'delete_message', scope: messageScope, messageId: deletable.item.id }, message => message.type === 'error');
    assert.match(bobDeniedDelete.message, /Manage Messages/);
    const messageRole = await sendAndWait(alice.socket, { type: 'role_create', serverId, name: 'Message Manager', permissions: { manageMessages: true } }, message => message.type === 'server_updated' && message.server.roles.some(role => role.name === 'Message Manager'));
    const messageRoleId = messageRole.server.roles.find(role => role.name === 'Message Manager').id;
    await sendAndWait(alice.socket, { type: 'role_assign', serverId, username: 'RoleBob', roleId: messageRoleId, enabled: true }, message => message.type === 'server_updated' && (message.server.memberRoles?.RoleBob || []).includes(messageRoleId));
    const aliceDeleted = waitFor(alice.socket, message => message.type === 'message_deleted' && message.messageId === deletable.item.id);
    await sendAndWait(bob.socket, { type: 'delete_message', scope: messageScope, messageId: deletable.item.id }, message => message.type === 'message_deleted' && message.messageId === deletable.item.id);
    await aliceDeleted;

    await sendAndWait(alice.socket, { type: 'role_delete', serverId, roleId: moderatorRole.id }, message => message.type === 'server_updated' && !message.server.roles.some(role => role.id === moderatorRole.id));
    const bobDeniedAfterRoleDelete = await sendAndWait(bob.socket, { type: 'create_channel', serverId, name: 'after-delete', channelType: 'text' }, message => message.type === 'error');
    assert.match(bobDeniedAfterRoleDelete.message, /Manage Channels/);

    await closeSocket(bob.socket);
    const bobReconnected = await openSocket(running.origin, bobCookie);
    sockets.push(bobReconnected.socket);
    const persistedServer = bobReconnected.ready.servers.find(server => server.id === serverId);
    assert.ok(persistedServer.roles.some(role => role.name === 'Role Manager'));
    assert.ok((persistedServer.memberRoles?.RoleBob || []).includes(adminRoleId));

    const bobDeniedServerDelete = await sendAndWait(bobReconnected.socket, { type: 'server_delete', serverId }, message => message.type === 'error');
    assert.match(bobDeniedServerDelete.message, /owner/i);
    const bobSawDeletion = waitFor(bobReconnected.socket, message => message.type === 'server_removed' && message.serverId === serverId);
    await sendAndWait(alice.socket, { type: 'server_delete', serverId }, message => message.type === 'server_removed' && message.serverId === serverId);
    await bobSawDeletion;
  } finally {
    for (const socket of sockets) {
      try { await closeSocket(socket); } catch {}
    }
    await stopServer(running.child);
  }
});

test('health endpoint, login and invite rate limits, origin checks, and session cookie flags', { timeout: 60000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  let socket;
  try {
    const health = await fetch(`${running.origin}/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, 'minecord');
    assert.equal(healthBody.commit, null);

    const registerResponse = await fetch(`${running.origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'CookieUser', password: 'A-long-test-passphrase!' })
    });
    assert.equal(registerResponse.status, 201);
    const setCookie = registerResponse.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);

    const cookie = setCookie.split(';', 1)[0];
    const socketResult = await openSocket(running.origin, cookie);
    socket = socketResult.socket;
    const created = await sendAndWait(socket, { type: 'create_server', name: 'Rate Server' }, message => message.type === 'server_created');
    const serverId = created.server.id;

    const crossOriginInvite = await fetch(`${running.origin}/api/invite/create`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ serverId })
    });
    assert.equal(crossOriginInvite.status, 403);

    for (let index = 0; index < 10; index++) {
      const failed = await fetch(`${running.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: running.origin },
        body: JSON.stringify({ username: 'CookieUser', password: 'wrong-password' })
      });
      assert.equal(failed.status, 401);
    }
    const blockedLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'CookieUser', password: 'A-long-test-passphrase!' })
    });
    assert.equal(blockedLogin.status, 429, 'the login limiter must block after ten failures');

    const otherCookie = await createAccount(running.origin, 'UnaffectedUser');
    const otherLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'UnaffectedUser', password: 'A-long-test-passphrase!' })
    });
    assert.equal(otherLogin.status, 200, 'login limits must be scoped to the account and client');
    assert.ok(otherCookie);

    for (let index = 0; index < 20; index++) {
      const invite = await fetch(`${running.origin}/api/invite/create`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
        body: JSON.stringify({ serverId })
      });
      assert.equal(invite.status, 200, `invite ${index + 1} should be created`);
      const body = await invite.json();
      assert.equal(body.expiresAt, null);
    }
    const listedInvites = await fetch(`${running.origin}/api/invite/list?serverId=${encodeURIComponent(serverId)}`, { headers: { Cookie: cookie } });
    assert.equal(listedInvites.status, 200);
    const listedInviteBody = await listedInvites.json();
    assert.ok(listedInviteBody.invites.length >= 20);
    assert.ok(listedInviteBody.invites.every(invite => invite.maxUses === null));
    const rateLimitedInvite = await fetch(`${running.origin}/api/invite/create`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ serverId })
    });
    assert.equal(rateLimitedInvite.status, 429, 'invite creation must be rate limited');

    const badSocket = new WebSocket(running.origin.replace(/^http/, 'ws'), {
      headers: { Cookie: cookie, Origin: 'https://evil.example' }
    });
    const badOutcome = await new Promise(resolve => {
      const timer = setTimeout(() => resolve('timeout'), 4000);
      badSocket.once('open', () => { clearTimeout(timer); resolve('open'); });
      badSocket.once('error', () => { clearTimeout(timer); resolve('error'); });
      badSocket.once('unexpected-response', () => { clearTimeout(timer); resolve('rejected'); });
    });
    assert.notEqual(badOutcome, 'open', 'WebSocket connections from unapproved origins must be rejected');
    try { badSocket.close(); } catch {}
  } finally {
    if (socket) await closeSocket(socket);
    await stopServer(running.child);
  }
});

test('Java and Eaglercraft activity pairing, presence, privacy, and unpairing', { timeout: 30000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const sockets = [];
  try {
    const cookie = await createAccount(running.origin, 'ActivityUser');
    const post = (route, body) => fetch(`${running.origin}/api/activity/${route}`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify(body)
    });
    const getProfile = async () => (await (await fetch(`${running.origin}/api/auth/me`, {
      headers: { Cookie: cookie }
    })).json()).user;
    assert.equal((await getProfile()).showGameActivity, false);
    assert.equal((await (await post('presence', { game: 'java', active: true })).json()).disabled, true);
    assert.equal((await post('manual', { platform: 'switch' })).status, 403);
    assert.equal((await post('pairing', {})).status, 403);
    assert.equal((await post('settings', { enabled: true })).status, 200);
    assert.equal((await post('presence', { game: 'switch', active: true })).status, 400);
    assert.equal((await post('manual', { platform: 'unknown' })).status, 400);
    const friendCookie = await createAccount(running.origin, 'ActivityFriend');
    const strangerCookie = await createAccount(running.origin, 'ActivityStranger');
    const owner = await openSocket(running.origin, cookie);
    sockets.push(owner.socket);
    const friend = await openSocket(running.origin, friendCookie);
    sockets.push(friend.socket);
    await sendAndWait(owner.socket, { type: 'friend_request', to: 'activityfriend' }, m => m.type === 'friend_status' && m.status === 'pending');
    await sendAndWait(friend.socket, { type: 'friend_accept', with: 'activityuser' }, m => m.type === 'friend_status' && m.status === 'accepted');
    const update = waitFor(friend.socket, m => m.type === 'activity_update' && m.username === owner.ready.me.username && m.activity?.manual);
    const manual = await (await post('manual', { platform: 'switch2' })).json();
    assert.equal(manual.activity.game, 'switch2');
    assert.equal(manual.activity.manual, true);
    assert.equal((await update).activity.game, 'switch2');
    const hidden = waitFor(friend.socket, m => m.type === 'activity_update' && m.username === owner.ready.me.username && m.activity === null);
    await sendAndWait(owner.socket, { type: 'presence_update', status: 'offline' }, m => m.type === 'presence_updated');
    await hidden;
    assert.equal((await getProfile()).activity.game, 'switch2');
    const visible = waitFor(friend.socket, m => m.type === 'activity_update' && m.username === owner.ready.me.username && m.activity?.game === 'switch2');
    await sendAndWait(owner.socket, { type: 'presence_update', status: 'online' }, m => m.type === 'presence_updated');
    await visible;
    const stranger = await openSocket(running.origin, strangerCookie);
    sockets.push(stranger.socket);
    assert.equal(stranger.ready.activities[owner.ready.me.username], undefined);
    const cleared = waitFor(friend.socket, m => m.type === 'activity_update' && m.username === owner.ready.me.username && m.activity === null);
    assert.equal((await getProfile()).activity.game, 'switch2');
    assert.equal((await (await post('manual', { platform: null })).json()).activity, null);
    await cleared;
    assert.equal((await (await post('manual', { platform: 'ipad' })).json()).activity.game, 'ipad');
    assert.equal((await (await post('manual', { platform: 'iphone' })).json()).activity.game, 'iphone');
    await post('manual', { platform: null });

    const javaPresence = await fetch(`${running.origin}/api/activity/presence`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ game: 'java', active: true })
    });
    assert.equal(javaPresence.status, 200);
    const javaProfile = await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: cookie } });
    const javaBody = await javaProfile.json();
    assert.equal(javaBody.user.activity.game, 'java');
    assert.equal(javaBody.user.activity.active, true);

    const pairing = await fetch(`${running.origin}/api/activity/pairing`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: '{}'
    });
    assert.equal(pairing.status, 200);
    const pairingBody = await pairing.json();
    assert.equal(pairingBody.expiresIn, 300);
    assert.ok(pairingBody.code.length >= 20);

    const invalidClaim = await fetch(`${running.origin}/api/integrations/eaglercraft/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'not-a-real-pairing-code' })
    });
    assert.equal(invalidClaim.status, 400);

    const claim = await fetch(`${running.origin}/api/integrations/eaglercraft/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingBody.code })
    });
    assert.equal(claim.status, 200);
    const { token } = await claim.json();
    assert.ok(token.length > 20);
    const replayClaim = await fetch(`${running.origin}/api/integrations/eaglercraft/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingBody.code })
    });
    assert.equal(replayClaim.status, 400, 'pairing codes must be single-use');

    const presence = await fetch(`${running.origin}/api/integrations/eaglercraft/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Minecord-Activity-Token': token },
      body: JSON.stringify({ active: true })
    });
    assert.equal(presence.status, 200);
    const activeProfile = await (await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: cookie } })).json();
    assert.equal(activeProfile.user.activity.game, 'eaglercraft');
    assert.equal(activeProfile.user.activity.active, true);

    const disabled = await fetch(`${running.origin}/api/activity/settings`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(disabled.status, 200);
    const disabledPresence = await fetch(`${running.origin}/api/integrations/eaglercraft/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Minecord-Activity-Token': token },
      body: JSON.stringify({ active: true })
    });
    assert.equal(disabledPresence.status, 401, 'disabling activity must revoke the paired connector');
    const hiddenProfile = await (await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: cookie } })).json();
    assert.equal(hiddenProfile.user.activity, null);

    assert.equal((await post('settings', { enabled: true })).status, 200);
    const pairingAgain = await fetch(`${running.origin}/api/activity/pairing`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: running.origin },
      body: '{}'
    });
    const pairingAgainBody = await pairingAgain.json();
    const claimAgain = await fetch(`${running.origin}/api/integrations/eaglercraft/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairingAgainBody.code })
    });
    const { token: secondToken } = await claimAgain.json();
    const unpair = await fetch(`${running.origin}/api/integrations/eaglercraft/unpair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Minecord-Activity-Token': secondToken }
    });
    assert.equal(unpair.status, 200);
    const afterUnpair = await fetch(`${running.origin}/api/integrations/eaglercraft/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Minecord-Activity-Token': secondToken },
      body: JSON.stringify({ active: true })
    });
    assert.equal(afterUnpair.status, 401);
  } finally {
    await Promise.all(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('native Chess invite, accept and first move work through the hosted socket contract', { timeout: 30000 }, async () => {
  const running = await startServer(await availablePort());
  const sockets = [];
  try {
    const alice = await openSocket(running.origin, await createAccount(running.origin, 'ChessAlice'));
    sockets.push(alice.socket);
    const bob = await openSocket(running.origin, await createAccount(running.origin, 'ChessBob'));
    sockets.push(bob.socket);
    await befriend(alice, bob, 'ChessAlice', 'ChessBob');
    const incoming = waitFor(bob.socket, msg => msg.type === 'game_invite' && msg.gameType === 'chess');
    const sent = await sendAndWait(alice.socket, {type:'game_invite',gameType:'chess',opponent:'ChessBob'},
      msg => msg.type === 'game_invite_sent' || msg.type === 'error');
    assert.equal(sent.type, 'game_invite_sent', sent.message);
    const invite = await incoming;
    assert.equal(sent.inviteId, invite.inviteId);
    const playing = msg => msg.type === 'game_state' && msg.gameId === invite.gameId && msg.state === 'playing';
    const whiteBoard = waitFor(alice.socket, playing);
    const blackBoard = await sendAndWait(bob.socket, {type:'game_accept',inviteId:invite.inviteId}, playing);
    assert.equal(blackBoard.gameType, 'chess');
    assert.equal((await whiteBoard).gameData.board[6][4], 'wp');
    const moved = msg => playing(msg) && msg.gameData.currentTurn === 'b';
    const observed = waitFor(bob.socket, moved);
    const next = await sendAndWait(alice.socket, {
      type:'game_action', gameId:invite.gameId, action:{type:'move',from:{row:6,col:4},to:{row:4,col:4}}
    }, moved);
    assert.equal(next.gameData.board[4][4], 'wp');
    assert.equal((await observed).gameData.board[4][4], 'wp');
  } finally {
    for (const socket of sockets) {
      try { await closeSocket(socket); } catch {}
    }
    await stopServer(running.child);
  }
});

test('multiplayer game invitations, synchronized actions, and non-player rejection', { timeout: 30000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  const sockets = [];
  try {
    const aliceCookie = await createAccount(running.origin, 'GameAlice');
    const bobCookie = await createAccount(running.origin, 'GameBob');
    const carolCookie = await createAccount(running.origin, 'GameCarol');
    const alice = await openSocket(running.origin, aliceCookie);
    const bob = await openSocket(running.origin, bobCookie);
    const carol = await openSocket(running.origin, carolCookie);
    sockets.push(alice.socket, bob.socket, carol.socket);
    await befriend(alice, bob, 'GameAlice', 'GameBob');
    const setSharing = async enabled => fetch(running.origin + '/api/activity/settings', {
      method: 'POST', headers:{Cookie:aliceCookie, Origin:running.origin,'Content-Type':'application/json'},
      body:JSON.stringify({enabled})
    });
    assert.equal((await setSharing(true)).status, 200);

    const unsupported = await sendAndWait(alice.socket, { type: 'game_invite', gameType: 'unknown-game', opponent: 'GameBob' }, message => message.type === 'error');
    assert.match(unsupported.message, /unsupported game type/i);

    const bobInvited = waitFor(bob.socket, message => message.type === 'game_invite' && message.gameType === 'flappy');
    const inviteSent = await sendAndWait(alice.socket, { type: 'game_invite', gameType: 'flappy', opponent: 'GameBob' }, message => message.type === 'game_invite_sent' || message.type === 'error');
    assert.equal(inviteSent.type, 'game_invite_sent', inviteSent.message || 'game invite was rejected');
    const invitation = await bobInvited;
    assert.equal(invitation.inviteId, inviteSent.inviteId);
    assert.equal(invitation.from, 'GameAlice');

    const unauthorizedDecline = await sendAndWait(carol.socket, { type: 'game_decline', inviteId: invitation.inviteId }, message => message.type === 'error');
    assert.match(unauthorizedDecline.message, /not invited/i);

    const startedActivity = waitFor(bob.socket, m => m.type === 'activity_update' && m.username === 'GameAlice' && m.activity?.game === 'minecord-flappy');
    const aliceStarted = waitFor(alice.socket, message => message.type === 'game_state' && message.gameId === invitation.gameId && message.state === 'playing');
    const bobStarted = await sendAndWait(bob.socket, { type: 'game_accept', inviteId: invitation.inviteId }, message => message.type === 'game_state' && message.gameId === invitation.gameId && message.state === 'playing');
    const aliceState = await aliceStarted;
    assert.equal(bobStarted.gameType, 'flappy');
    assert.ok(bobStarted.gameData.birds.GameAlice);
    assert.ok(bobStarted.gameData.birds.GameBob);
    assert.equal(aliceState.players.length, 2);
    const {activity} = await startedActivity;
    assert.deepEqual(activity, {game:'minecord-flappy',active:true,startedAt:activity.startedAt,detail:'In a multiplayer match'});
    const outsider = await sendAndWait(carol.socket, {type:'hello'}, m => m.type === 'ready');
    assert.equal(outsider.members.GameAlice?.activity ?? null, null);
    assert.equal(outsider.activities.GameAlice, undefined);
    const optedOut = waitFor(bob.socket, m => m.type === 'activity_update' && m.username === 'GameAlice' && m.activity === null);
    assert.equal((await setSharing(false)).status, 200);
    await optedOut;
    assert.equal((await setSharing(true)).status, 200);

    const duplicateAccept = await sendAndWait(bob.socket, { type: 'game_accept', inviteId: invitation.inviteId }, message => message.type === 'error');
    assert.match(duplicateAccept.message, /no longer awaiting acceptance/i);

    const aliceFlap = waitFor(alice.socket, message => message.type === 'game_state' && message.lastAction?.by === 'GameAlice');
    const bobFlap = waitFor(bob.socket, message => message.type === 'game_state' && message.lastAction?.by === 'GameAlice');
    alice.socket.send(JSON.stringify({ type: 'game_action', gameId: invitation.gameId, action: { type: 'flap' } }));
    const [aliceAction, bobAction] = await Promise.all([aliceFlap, bobFlap]);
    assert.equal(aliceAction.lastAction.action.type, 'flap');
    assert.equal(bobAction.lastAction.by, 'GameAlice');

    const carolDenied = await sendAndWait(carol.socket, { type: 'game_action', gameId: invitation.gameId, action: { type: 'flap' } }, message => message.type === 'error');
    assert.match(carolDenied.message, /not a player/i);

    const endedActivity = waitFor(bob.socket, m => m.type === 'activity_update' && m.username === 'GameAlice' && m.activity === null);
    const bobLeft = waitFor(bob.socket, message => message.type === 'game_leave' && message.gameId === invitation.gameId);
    alice.socket.send(JSON.stringify({ type: 'game_leave', gameId: invitation.gameId }));
    assert.equal((await bobLeft).by, 'GameAlice');
    await endedActivity;
  } finally {
    for (const socket of sockets) {
      try { await closeSocket(socket); } catch {}
    }
    await stopServer(running.child);
  }
});

test('local account password change validates, persists, and revokes other sessions', { timeout: 30000 }, async () => {
  const port = await availablePort();
  const running = await startServer(port);
  try {
    const currentCookie = await createAccount(running.origin, 'password_change_user');
    const otherCookie = await loginAccount(running.origin, 'password_change_user');
    const change = (cookie, body) => fetch(`${running.origin}/api/auth/password/change`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: running.origin, Cookie: cookie },
      body: JSON.stringify(body)
    });

    assert.equal((await change(currentCookie, { currentPassword: 'incorrect-passphrase', newPassword: 'Another-long-passphrase!' })).status, 401);
    assert.equal((await change(currentCookie, { currentPassword: 'A-long-test-passphrase!', newPassword: 'short' })).status, 400);
    assert.equal((await change(currentCookie, { currentPassword: 'A-long-test-passphrase!', newPassword: 'A-long-test-passphrase!' })).status, 400);
    assert.equal((await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: otherCookie } })).status, 200);

    const changed = await change(currentCookie, { currentPassword: 'A-long-test-passphrase!', newPassword: 'A-new-secure-passphrase!' });
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).ok, true);
    assert.equal((await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: currentCookie } })).status, 200);
    assert.equal((await fetch(`${running.origin}/api/auth/me`, { headers: { Cookie: otherCookie } })).status, 401);

    const oldPasswordLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'password_change_user', password: 'A-long-test-passphrase!' })
    });
    assert.equal(oldPasswordLogin.status, 401);
    const newPasswordLogin = await fetch(`${running.origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: running.origin },
      body: JSON.stringify({ username: 'password_change_user', password: 'A-new-secure-passphrase!' })
    });
    assert.equal(newPasswordLogin.status, 200);
  } finally {
    await stopServer(running.child);
  }
});

test('Eaglercraft extension download is assembled from current source and served as an attachment', { timeout: 30000 }, async () => {
  const { createEaglercraftArchive } = require('../server/extension-archive');
  const port = await availablePort();
  const running = await startServer(port);
  try {
    const response = await fetch(`${running.origin}/eaglercraft-extension.zip`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/zip');
    assert.match(response.headers.get('content-disposition'), /attachment; filename="minecord-eaglercraft-extension\.zip"/);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), createEaglercraftArchive());
  } finally {
    await stopServer(running.child);
  }
});

test('public service status reports direct observations without claiming downstream uptime', { timeout: 30000 }, async () => {
  const running = await startServer(await availablePort());
  try {
    const page = await fetch(running.origin + '/status');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Service status/);
    const response = await fetch(running.origin + '/api/status');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { services, voiceRelay, ...available } = await response.json();
    assert.equal(voiceRelay, 'not_configured');
    assert.equal(available.iceServers, undefined);
    const status = Object.fromEntries(services.map(service => [service.name, service.status]));
    assert.equal(status.Website, 'operational');
    assert.equal(status.Database, 'operational');
    assert.equal(status['Voice and video signaling'], 'unknown');
    assert.equal(status.Authentication, 'unknown');
    assert.equal(services.length, 9);
  } finally {
    await stopServer(running.child);
  }
});

test('a channel bot posts with distinct attribution and persists across a restart', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port), userSocket;
  try {
    const cookie = await createAccount(running.origin, 'bot_channel_owner');
    userSocket = (await openSocket(running.origin, cookie)).socket;
    const { server } = await sendAndWait(userSocket, { type: 'create_server', name: 'Bot test server' }, m => m.type === 'server_created');
    const channel = server.channels[0].id;
    const created = await fetch(running.origin + '/api/developer/bots', {
      method: 'POST', headers: { Cookie: cookie, Origin: running.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Build Helper', serverId: server.id, channelId: channel })
    });
    assert.equal(created.status, 201);
    const { token } = await created.json();
    const received = waitFor(userSocket, msg => msg.type === 'message' && msg.item?.text === 'Build complete');
    const sent = await fetch(running.origin + '/api/bot/messages', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: server.id, channelId: channel, text: 'Build complete' })
    });
    assert.equal(sent.status, 201);
    const message = (await received).item;
    assert.equal(message.botName, 'Build Helper');
    assert.match(message.from, /^Bot_/);
    await closeSocket(userSocket);
    userSocket = null;
    await stopServer(running.child);
    running = await startServer(port);
    userSocket = (await openSocket(running.origin, cookie)).socket;
    const scope = server.id + ':' + channel;
    const history = await sendAndWait(userSocket, { type: 'history', scope }, m => m.type === 'history' && m.scope === scope);
    const saved = history.messages.find(item => item.id === message.id);
    assert.equal(saved.botName, 'Build Helper');
  } finally {
    if (userSocket) await closeSocket(userSocket);
    await stopServer(running.child);
  }
});

test('Registered Games reaches accepted friends only and clears at logout or opt-out', async () => {
  const running=await startServer(await availablePort());
  const sockets=[];
  try {
    const make=async name=>createAccount(running.origin,name);
    const alice=await make('RegisteredPlayer'), bob=await make('RegisteredFriend');
    const post=(route,body,cookie=alice,origin=running.origin)=>fetch(running.origin+route,{
      method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const report=(game,cookie=alice,origin=running.origin)=>post('/api/activity/registered',{game},cookie,origin);
    assert.equal((await report('roblox','')).status,401);
    assert.equal((await report('roblox',alice,'https://unrelated.invalid')).status,403);
    assert.equal((await report('some-other-app')).status,400);
    assert.equal((await (await report('roblox')).json()).disabled,true);
    await post('/api/activity/settings',{enabled:true});
    const mine=await openSocket(running.origin,alice);
    const a=mine.socket, name=mine.ready.me.username;
    const b=(await openSocket(running.origin,bob)).socket;
    sockets.push(a,b);
    await sendAndWait(a,{type:'friend_request',to:'registeredfriend'},m=>m.type==='friend_status'&&m.status==='pending');
    await sendAndWait(b,{type:'friend_accept',with:'registeredplayer'},m=>m.type==='friend_status'&&m.status==='accepted');
    const received=waitFor(b,m=>m.type==='activity_update'&&m.username===name&&m.activity?.game==='roblox');
    assert.equal((await report('roblox')).status,200);
    const activity=(await received).activity;
    assert.deepEqual(Object.keys(activity).sort(),['active','game','lastSeenAt','source','startedAt']);
    const stranger=await make('RegisteredStranger'), strangerSocket=await openSocket(running.origin,stranger);
    sockets.push(strangerSocket.socket);
    assert.equal(strangerSocket.ready.activities[name],undefined);
    const cleared=waitFor(b,m=>m.type==='activity_update'&&m.username===name&&m.activity===null);
    assert.equal((await post('/api/auth/logout',{})).status,200);
    await cleared;
    const relogged=await loginAccount(running.origin,'RegisteredPlayer');
    assert.equal((await report('among-us',relogged)).status,200);
    const clearedAgain=waitFor(b,m=>m.type==='activity_update'&&m.username===name&&m.activity===null);
    await post('/api/activity/settings',{enabled:false},relogged);
    await clearedAgain;
    assert.equal((await (await report('roblox',relogged)).json()).disabled,true);
  } finally {
    for(const socket of sockets)await closeSocket(socket);
    await stopServer(running.child);
  }
});

test('channel mentions mark only the eligible target and never leak in history', async () => {
  const running = await startServer(await availablePort());
  const sockets = [];
  try {
    for (const name of ['MentionSender', 'MentionReader', 'MentionBystander', 'MentionOutsider']) {
      const cookie = await createAccount(running.origin, name);
      sockets.push((await openSocket(running.origin, cookie)).socket);
    }
    const [sender, reader, bystander, outsider] = sockets;
    const { server } = await sendAndWait(sender, { type: 'create_server', name: 'Mention fixture' }, m => m.type === 'server_created');
    for (const socket of [reader, bystander]) {
      const invite = await sendAndWait(sender, { type: 'invite_create', serverId: server.id }, m => m.type === 'invite');
      await sendAndWait(socket, { type: 'invite_join', code: invite.code }, m => m.type === 'server_joined');
    }
    const scope = server.id + ':general';
    const leak = [];
    outsider.on('message', raw => { const payload = JSON.parse(raw); if (payload.type === 'message') leak.push(payload); });
    const post = text => {
      const copies = [sender, reader, bystander].map(socket => waitFor(socket, m => m.type === 'message' && m.item?.text === text));
      sender.send(JSON.stringify({ type: 'message', scope, text }));
      return Promise.all(copies);
    };
    const [own, pinged, plain] = await post('Hey @MENTIONREADER @MentionReader @MentionOutsider @everyone');
    assert.equal(pinged.mentioned, true);
    assert.equal(own.mentioned, undefined);
    assert.equal(plain.mentioned, undefined);
    assert.equal(leak.length, 0);
    await sendAndWait(reader, { type: 'presence_update', status: 'dnd' }, m => m.type === 'presence_updated');
    const [, quiet] = await post('Quiet @MentionReader');
    assert.equal(quiet.mentioned, undefined);
    const history = await sendAndWait(reader, { type: 'history', scope }, m => m.type === 'history' && m.scope === scope);
    assert.equal(history.messages.length, 2);
    assert.ok(history.messages.every(message => !Object.hasOwn(message, 'mentioned')));
    const unauthorized = await sendAndWait(outsider, { type: 'message', scope, text: '@MentionReader' }, m => m.type === 'error');
    assert.match(unauthorized.message, /permission/);
  } finally {
    for (const socket of sockets) socket.terminate();
    await stopServer(running.child);
  }
});

test('exact-username DMs default open without a shared server; blocks and explicit friend-only privacy persist', { timeout: 40000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port);
  const origin = running.origin;
  const sockets = [];
  try {
    const Alice = 'OpenDMAlice', Bob = 'OpenDMBob', Other = 'OpenDMOther', Pending = 'OpenDMPending';
    const ac = await createAccount(origin, Alice);
    const bc = await createAccount(origin, Bob);
    const oc = await createAccount(origin, Other);
    const pc = await createAccount(origin, Pending, { onboard: false });
    const a = (await openSocket(origin, ac)).socket, b = (await openSocket(origin, bc)).socket;
    const outsider = (await openSocket(origin, oc)).socket;
    sockets.push(a,b,outsider);
    const post = (cookie, action, body) => httpJson(origin, '/api/direct-messages/' + action, { cookie, method:'POST', body });
    const privacy = cookie => httpJson(origin, '/api/direct-messages/privacy', { cookie });
    const check = async (cookie, username) => (await post(cookie, 'check', { username })).json;
    let sendId=100;
    const dm = (socket,to,text) => {
      const clientMessageId=String(++sendId);
      return sendAndWait(socket,{type:'dm',to,text,clientMessageId},m=>m.type==='message_send_result'&&m.clientMessageId===clientMessageId);
    };
    assert.deepEqual((await privacy(bc)).json, {allowSharedServerDMs:true,disableIncomingFriendRequests:false,blockedUsers:[]});
    assert.equal((await post(bc,'privacy',{allowSharedServerDMs:'true'})).response.status,400);
    assert.equal((await post(pc,'privacy',{allowSharedServerDMs:true})).response.status,403);
    assert.equal(Object.hasOwn((await httpJson(origin,'/api/auth/me',{cookie:bc})).json.user,'allowSharedServerDMs'),false);
    assert.deepEqual(await check(ac,'OpenDMB'),{allowed:false});
    assert.deepEqual(await check(ac,Pending),{allowed:false});
    assert.deepEqual(await check(ac, Bob.toLowerCase()),{allowed:true,username:Bob});
    const id=(await httpJson(origin,'/api/auth/me',{cookie:bc})).json.user.id;
    assert.deepEqual(await check(ac,id),{allowed:false});
    assert.equal((await dm(a,id,'cannot address opaque IDs')).ok,false);
    assert.equal((await dm(a,Pending,'pending onboarding')).ok,false);
    const incoming=waitFor(b,m=>m.type==='dm'&&m.message?.text==='first message');
    assert.equal((await dm(a,Bob,'first message')).ok,true);
    assert.equal((await incoming).message.from,Alice);
    assert.equal((await dm(b,Alice,'allowed reply')).ok,true);
    const unrelatedHistory=await sendAndWait(outsider,{type:'dm_history',username:Bob},m=>m.type==='dm_history');
    assert.deepEqual(unrelatedHistory.messages,[],'Opening a new DM does not read another pair’s conversation');

    assert.deepEqual((await post(bc,'block',{username:Alice,blocked:true})).json.blockedUsers,[Alice]);
    assert.deepEqual((await privacy(ac)).json.blockedUsers,[]);
    assert.equal((await dm(a,Bob,'blocked inbound')).ok,false);
    assert.equal((await dm(b,Alice,'blocked outgoing')).ok,false);
    assert.equal((await post(bc,'privacy',{allowSharedServerDMs:false})).response.status,200);
    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running=await startServer(port);
    assert.deepEqual((await privacy(bc)).json,{allowSharedServerDMs:false,disableIncomingFriendRequests:false,blockedUsers:[Alice]});
    assert.equal((await privacy(oc)).json.allowSharedServerDMs,true,'an existing account without an explicit setting still defaults open after restart');
    const a2=(await openSocket(origin,ac)).socket, b2=(await openSocket(origin,bc)).socket, o2=(await openSocket(origin,oc)).socket;
    sockets.push(a2,b2,o2);
    const history=await sendAndWait(a2,{type:'dm_history',username:Bob},m=>m.type==='dm_history');
    assert.deepEqual(history.messages.map(m=>m.text),['first message','allowed reply']);
    assert.equal((await post(bc,'block',{username:Alice,blocked:false})).response.status,200);
    assert.equal((await dm(a2,Bob,'explicit friend-only denies existing nonfriend')).ok,false);
    assert.equal((await dm(o2,Bob,'explicit friend-only denies stranger')).ok,false);
    await sendAndWait(a2,{type:'friend_request',to:Bob},m=>m.type==='friend_status');
    await sendAndWait(b2,{type:'friend_accept',with:Alice},m=>m.type==='friend_status');
    assert.equal((await dm(a2,Bob,'friend still allowed')).ok,true);
    assert.equal((await dm(a2,id,'existing friend may use legacy ID')).ok,true);
    assert.equal((await post(bc,'privacy',{allowSharedServerDMs:true})).response.status,200);
    assert.equal((await dm(o2,Bob,'allowed after re-enabling')).ok,true);
    for(let n=0;n<12;n++)await dm(a2,'NonexistentDM'+n,'bounded probe');
    assert.match((await dm(a2,Other,'limited new DM')).error,/Too many new direct messages/);
    assert.equal((await dm(a2,Bob,'existing friend remains available')).ok,true);
  } finally {
    await Promise.all(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('incoming friend request privacy is independent, private, and only affects new incoming requests', { timeout: 30000 }, async () => {
  const running = await startServer(await availablePort());
  const { origin } = running;
  const sockets = [];
  try {
    const A = 'FriendGateAlice', B = 'FriendGateBob', C = 'FriendGateCarol', D = 'FriendGateDave';
    async function account(username) {
      const cookie = await createAccount(origin, username);
      const { socket } = await openSocket(origin, cookie);
      sockets.push(socket);
      return { cookie, socket };
    }
    const a = await account(A), b = await account(B), c = await account(C), d = await account(D);
    const set = (value, cookie = b.cookie) => httpJson(origin, '/api/direct-messages/privacy',
      { cookie, method: 'POST', body: { disableIncomingFriendRequests: value } });
    const requestFriend = (actor, name, type = 'friend_status') =>
      sendAndWait(actor.socket, { type: 'friend_request', to: name }, msg => msg.type === type);

    assert.equal((await set('true')).response.status, 400);
    assert.equal((await requestFriend(a, B)).status, 'pending');
    assert.equal((await set(true)).json.allowSharedServerDMs, true);
    const otherProfile = (await httpJson(origin, '/api/auth/me', { cookie: b.cookie })).json.user;
    assert.equal(Object.hasOwn(otherProfile, 'disableIncomingFriendRequests'), false);
    const denied = await requestFriend(c, B.toLowerCase(), 'error');
    assert.match(denied.message, /not accepting new friend requests/);
    const bNext = await openSocket(origin, b.cookie);
    sockets.push(bNext.socket);
    assert.deepEqual(bNext.ready.pendingFriendRequests, [A]);
    const accepted = await sendAndWait(b.socket, { type: 'friend_accept', with: A }, msg => msg.type === 'friend_status');
    assert.equal(accepted.status, 'accepted');
    assert.equal((await requestFriend(a, B)).status, 'accepted');
    assert.equal((await requestFriend(b, D)).status, 'pending');
    const dm = await sendAndWait(a.socket, { type: 'dm', to: B, text: 'Friend DMs unchanged', clientMessageId: '902' },
      msg => msg.type === 'message_send_result');
    assert.equal(dm.ok, true);
    assert.equal((await set(false)).json.disableIncomingFriendRequests, false);
    assert.equal((await requestFriend(c, B)).status, 'pending');
  } finally {
    await Promise.all(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});

test('owner can assign Tester, Beta Tester, and YouTuber labels without granting staff permissions', { timeout: 30000 }, async () => {
  const { ROLES, can } = require('../server/roles');
  const port = await availablePort();
  let running = await startServer(port);
  const { origin } = running;
  try {
    const ownerCookie = await createAccount(origin, 'BadgeRoleOwner');
    const owner = (await httpJson(origin, '/api/auth/me', { cookie: ownerCookie })).json.user;
    const examples = [
      ['BadgeRoleTester', ROLES.TESTER, 'Tester'],
      ['BadgeRoleBeta', ROLES.BETA_TESTER, 'Beta Tester'],
      ['BadgeRoleYT', ROLES.YOUTUBER, 'YouTuber']
    ];
    for (const example of examples) example.push(await createAccount(origin, example[0]));
    await stopServer(running.child);
    running = await startServer(port, owner.id);
    const setRole = (cookie, username, role) => httpJson(origin, '/api/admin/users/' + username + '/role', {
      cookie, method: 'POST', body: { role }
    });
    assert.equal((await setRole(examples[0][3], examples[1][0], ROLES.TESTER)).response.status, 403);
    assert.equal((await setRole(ownerCookie, 'BadgeRoleOwner', ROLES.YOUTUBER)).response.status, 400);
    assert.equal((await setRole(ownerCookie, examples[0][0], 'test-er')).response.status, 400);
    for (const [username, role, label, cookie] of examples) {
      assert.equal((await setRole(ownerCookie, username, role)).response.status, 200);
      const profile = (await httpJson(origin, '/api/auth/me', { cookie })).json.user;
      assert.equal(profile.role, role);
      assert.equal(profile.roleLabel, label);
      assert.equal(profile.requiresGuidelines, false);
      for (const permission of ['manage_roles', 'manage_reports', 'moderate_content', 'manage_platform_settings']) {
        assert.equal(can(profile, permission, owner.id), can({ id: profile.id, role: ROLES.MEMBER }, permission, owner.id));
        assert.equal(can(profile, permission, owner.id), false);
      }
      assert.equal((await httpJson(origin, '/api/admin/bans', { cookie, method:'POST', body: {
        username: 'BadgeRoleOwner', permanent: true, reason: 'No escalation'
      }})).response.status,403);
    }
    assert.equal((await httpJson(origin, '/api/admin/roles/audit', { cookie: ownerCookie })).json.entries
      .filter(entry => examples.some(([username,,label]) => entry.account === username && entry.newRole === label)).length, 3);
    await stopServer(running.child);
    running = await startServer(port, owner.id);
    const directory = (await httpJson(origin, '/api/admin/users?view=directory', { cookie: ownerCookie })).json.users;
    for (const [username, role, label] of examples) {
      const entry = directory.find(member => member.username === username);
      assert.equal(entry?.role,role);
      assert.equal(entry?.roleLabel,label);
    }
    const features = await (await fetch(origin + '/features.js')).text();
    for (const [, role, label] of examples) assert.ok(features.includes("['" + role + "', '" + label + "']"));
  } finally {
    await stopServer(running.child);
  }
});

test('messaging privacy syncs only to the actor and direct/group mutes survive reconnect and restart', { timeout: 30000 }, async () => {
  const port = await availablePort();
  let running = await startServer(port, '', '', '', '', '', '', true);
  const { origin } = running;
  const sockets = [];
  const A = 'MuteCaseAlice', B = 'MuteCaseBob', C = 'MuteCaseCarol', D = 'MuteCaseDan';
  const req = (cookie, path, body) => httpJson(origin, '/api/direct-messages/' + path, {
    cookie, ...(body ? {method:'POST',body} : {})
  });
  const open = async cookie => {
    const result = await openSocket(origin, cookie);
    sockets.push(result.socket);
    return result;
  };
  const accept = async (source, target, sourceName, targetName) => {
    await sendAndWait(source,{type:'friend_request',to:targetName},m=>m.type==='friend_status');
    await sendAndWait(target,{type:'friend_accept',with:sourceName},m=>m.type==='friend_status');
  };
  try {
    const ac=await createAccount(origin,A), bc=await createAccount(origin,B);
    const cc=await createAccount(origin,C), dc=await createAccount(origin,D);
    const {socket:a}=await open(ac), {socket:b,ready:initial}=await open(bc);
    const {socket:b2}=await open(bc), {socket:c}=await open(cc), {socket:d}=await open(dc);
    assert.deepEqual(initial.messagingPrivacy.mutedUsers,[]);
    assert.equal(initial.me.mutedUsers,undefined);
    assert.equal(initial.members[A]?.messagingPrivacy,undefined);
    assert.equal((await req(null,'mute',{username:A,muted:true})).response.status,401);
    assert.equal((await req(bc,'mute',{username:A,muted:'true'})).response.status,400);
    assert.equal((await req(bc,'mute',{username:B,muted:true})).response.status,404);
    assert.equal((await req(bc,'mute',{username:D,muted:true})).response.status,404);
    const crossOrigin = await fetch(origin + '/api/direct-messages/mute', {
      method:'POST',headers:{Cookie:bc,Origin:'https://example.com','Content-Type':'application/json'},
      body:JSON.stringify({username:A,muted:true}),
    });
    assert.equal(crossOrigin.status,403);

    await accept(a,b,A,B);
    await accept(a,c,A,C);
    const group=(await sendAndWait(a,{type:'group_dm_create',members:[B,C]},m=>m.type==='group_dm_created')).group;
    const otherUpdates=[];
    const observe = raw => {const msg=JSON.parse(raw); if(msg.type==='messaging_privacy_updated')otherUpdates.push(msg);};
    d.on('message',observe); a.on('message',observe); c.on('message',observe);
    const first=waitFor(b,m=>m.type==='messaging_privacy_updated');
    const second=waitFor(b2,m=>m.type==='messaging_privacy_updated');
    const muted=await req(bc,'mute',{username:A.toLowerCase(),muted:true});
    assert.equal(muted.response.headers.get('cache-control'),'no-store');
    assert.deepEqual(muted.json.mutedUsers,[A]);
    assert.deepEqual((await first).messagingPrivacy,muted.json);
    assert.deepEqual((await second).messagingPrivacy,muted.json);

    const direct=waitFor(b,m=>m.type==='dm'&&m.message.text==='muted dm is delivered');
    assert.equal((await sendAndWait(a,{type:'dm',to:B,text:'muted dm is delivered',clientMessageId:'7103'},m=>m.clientMessageId==='7103')).ok,true);
    const directFrame=await direct;
    assert.equal(directFrame.suppressNotification,true);
    assert.equal(directFrame.unread,1);

    const groupB=waitFor(b,m=>m.type==='group_dm_message'&&m.groupId===group.id);
    const groupC=waitFor(c,m=>m.type==='group_dm_message'&&m.groupId===group.id);
    assert.equal((await sendAndWait(a,{type:'group_dm_message',groupId:group.id,text:'muted group message arrives',clientMessageId:'7104'},m=>m.clientMessageId==='7104')).ok,true);
    assert.equal((await groupB).suppressNotification,true);
    assert.equal((await groupC).suppressNotification,undefined);

    await closeSocket(b);
    sockets.splice(sockets.indexOf(b),1);
    const blockEvent=waitFor(b2,m=>m.type==='messaging_privacy_updated');
    assert.deepEqual((await req(bc,'block',{username:A,blocked:true})).json.blockedUsers,[A]);
    assert.deepEqual((await blockEvent).messagingPrivacy.blockedUsers,[A]);
    const {ready:reconnected}=await open(bc);
    assert.deepEqual(reconnected.messagingPrivacy,{allowSharedServerDMs:true,disableIncomingFriendRequests:false,blockedUsers:[A],mutedUsers:[A]});
    const {ready:sender}=await open(ac);
    assert.deepEqual(sender.messagingPrivacy.mutedUsers,[]);
    assert.deepEqual(sender.messagingPrivacy.blockedUsers,[]);
    assert.deepEqual(otherUpdates,[]);

    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running=await startServer(port,'','','','','','',true);
    const {socket:newB,ready:restarted}=await open(bc);
    assert.deepEqual(restarted.messagingPrivacy,reconnected.messagingPrivacy);
    const receipt=waitFor(newB,m=>m.type==='messaging_privacy_updated');
    assert.deepEqual((await req(bc,'mute',{username:A,muted:false})).json.mutedUsers,[]);
    assert.deepEqual((await receipt).messagingPrivacy.mutedUsers,[]);
    assert.deepEqual((await req(bc,'privacy')).json.blockedUsers,[A]);

    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running=await startServer(port);
    const {ready:disabled}=await open(bc);
    assert.equal(disabled.messagingPrivacy.mutedUsers,undefined);
    assert.deepEqual(disabled.messagingPrivacy.blockedUsers,[A]);
    assert.equal((await req(bc,'mute',{username:A,muted:true})).response.status,404);
  } finally {
    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
  }
});

test('server timeouts are scoped, private, persistent and delegated only by the server owner', {timeout:30000}, async () => {
  const port=await availablePort(), sockets=[];
  let running=await startServer(port,'','','','','','',true);
  const {origin}=running;
  const O='TimeoutOwner', M='TimeoutMod', U='TimeoutUser', X='TimeoutOutside';
  const connect=async cookie=>{const opened=await openSocket(origin,cookie);sockets.push(opened.socket);return opened};
  async function account(name){const cookie=await createAccount(origin,name);return {cookie,...await connect(cookie)};}
  async function newServer(socket,name){return (await sendAndWait(socket,{type:'create_server',name},m=>m.type==='server_created')).server;}
  async function join(member,creator,serverId){
    const {code}=await sendAndWait(creator,{type:'invite_create',serverId},m=>m.type==='invite');
    await sendAndWait(member,{type:'invite_join',code},m=>m.type==='joined_server'||m.type==='server_joined'||m.type==='server_member_joined');
  }
  function access(cookie,serverId,body){
    return httpJson(origin,'/api/moderation/server-timeouts/'+serverId,{cookie,...(body?{method:'POST',body}:{})});
  }
  let seq=8600;
  function sendText(socket,scope,val){const clientMessageId=String(++seq);return sendAndWait(socket,{type:'message',scope,text:val,clientMessageId,includeSavedItem:true},m=>m.type==='message_send_result'&&m.clientMessageId===clientMessageId);}
  try {
    const owner=await account(O), mod=await account(M), user=await account(U), outsider=await account(X);
    const first=await newServer(owner.socket,'Timeout testing');
    const second=await newServer(user.socket,'Unrelated server');
    await join(mod.socket,owner.socket,first.id);
    await join(user.socket,owner.socket,first.id);
    const groupText=first.id+':general', voice=first.id+':voice';
    const command=(action,username=U,extra={})=>({action,username,...extra});
    const timed=command('timeout',U,{durationMinutes:15,reason:'Private synthetic audit note'});
    assert.equal((await access(outsider.cookie,first.id)).response.status,404);
    assert.equal((await access(mod.cookie,first.id,timed)).response.status,403);
    assert.equal((await access(user.cookie,first.id,command('grant',M))).response.status,403);
    assert.equal((await access(owner.cookie,first.id,command('timeout',O,{durationMinutes:15,reason:'Protected'}))).response.status,404);
    assert.equal((await access(owner.cookie,first.id,command('timeout',U,{durationMinutes:10081,reason:'Invalid duration'}))).response.status,400);

    assert.equal((await access(owner.cookie,first.id,command('grant',M))).response.status,200);
    assert.equal((await access(mod.cookie,first.id)).json.canManage,true);
    assert.equal((await access(mod.cookie,first.id,command('grant',U))).response.status,403);
    assert.equal((await access(mod.cookie,second.id,timed)).response.status,404);
    assert.equal((await access(mod.cookie,first.id,command('timeout',O,{durationMinutes:15,reason:'Protected'}))).response.status,404);
    const original=(await sendText(user.socket,groupText,'A message existing before timeout')).savedItem;
    assert.ok(original.id);
    await sendAndWait(owner.socket,{type:'voice_join',room:voice},m=>m.type==='voice_members'&&m.room===voice);
    await sendAndWait(user.socket,{type:'voice_join',room:voice},m=>m.type==='voice_members'&&m.room===voice);
    const evicted=waitFor(owner.socket,m=>m.type==='voice_peer_left'&&m.peer===U&&m.room===voice);
    const status=waitFor(user.socket,m=>m.type==='server_timeout_updated');
    const leaked=[];
    for(const sock of [owner.socket,outsider.socket])sock.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='server_timeout_updated'||JSON.stringify(m).includes(timed.reason))leaked.push(m);});
    const result=await access(mod.cookie,first.id,timed);
    assert.equal(result.response.status,200);
    assert.equal(result.response.headers.get('cache-control'),'no-store');
    assert.equal(result.json.audit,undefined,'delegates do not get private audit notes');
    const until=(await status).timeoutUntil;
    assert.ok(until>Date.now());
    await evicted;
    assert.deepEqual((await access(user.cookie,first.id)).json,{canGrant:false,canManage:false,timeoutUntil:until});
    assert.ok((await access(owner.cookie,first.id)).json.audit.find(row=>row.actor===M&&row.reason===timed.reason));
    assert.deepEqual(leaked,[]);
    assert.equal((await sendText(user.socket,groupText,'Do not deliver in server')).ok,false);
    const edit=await sendAndWait(user.socket,{type:'edit_message',scope:groupText,messageId:original.id,text:'Do not edit'},m=>m.type==='error');
    assert.match(edit.message,/timed out/);
    const history=await sendAndWait(user.socket,{type:'history',scope:groupText},m=>m.type==='history');
    assert.equal(history.messages.find(row=>row.id===original.id).text,'A message existing before timeout');
    const joinResult=await sendAndWait(user.socket,{type:'voice_join',room:voice},m=>m.type==='error');
    assert.match(joinResult.message,/timed out/);
    assert.equal((await sendText(user.socket,second.id+':general','Allowed in another server')).ok,true);
    const privateSend=await sendAndWait(user.socket,{type:'dm',to:O,text:'Private DM unaffected',clientMessageId:'8620'},m=>m.type==='message_send_result'&&m.clientMessageId==='8620');
    assert.equal(privateSend.ok,true);

    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running=await startServer(port,'','','','','','',true);
    const resumed=await connect(user.cookie);
    assert.deepEqual(resumed.ready.serverTimeouts,{[first.id]:until});
    assert.deepEqual((await connect(owner.cookie)).ready.serverTimeouts,{});
    assert.equal((await sendText(resumed.socket,groupText,'Still blocked after restart')).ok,false);
    const clearNotice=waitFor(resumed.socket,m=>m.type==='server_timeout_updated'&&m.timeoutUntil===null);
    assert.equal((await access(mod.cookie,first.id,command('clear',U,{reason:'Resolved'}))).response.status,200);
    await clearNotice;
    assert.equal((await sendText(resumed.socket,groupText,'Allowed after timeout ends')).ok,true);
    assert.equal((await access(owner.cookie,first.id,command('revoke',M))).response.status,200);
    assert.equal((await access(mod.cookie,first.id,timed)).response.status,403);

    await Promise.all(sockets.splice(0).map(closeSocket));
    await stopServer(running.child);
    running=await startServer(port);
    assert.equal((await access(owner.cookie,first.id)).response.status,404);
    assert.equal((await connect(user.cookie)).ready.serverTimeouts,undefined);
  } finally {
    await Promise.all(sockets.map(closeSocket));
    await stopServer(running.child);
  }
});
