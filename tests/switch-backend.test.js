'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const backendModule = import('../public/switch/backend.mjs');

class FakeSocket extends EventTarget {
  static last;
  constructor(url) {
    super();
    FakeSocket.last = this;
    this.url = url;
    this.readyState = 0;
    this.sent = [];
  }
  receive(payload) {
    this.dispatchEvent(new MessageEvent('message', { data: typeof payload === 'string' ? payload : JSON.stringify(payload) }));
  }
  send(frame) { this.sent.push(JSON.parse(frame)); }
  close() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1000 }));
  }
}

const alice = { id: 'usr-alice', username: 'alice' };
const ready = { type: 'ready', me: alice, servers: [], friends: ['bob'] };
function response(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}
async function setup(overrides = {}) {
  const { createSwitchBackend } = await backendModule;
  return createSwitchBackend({
    WebSocketImpl: FakeSocket, location: { protocol: 'https:', host: 'minecord.test' }, connectTimeoutMs: 100,
    ...overrides
  });
}

test('auth uses real same-origin cookie APIs, never stores a token, and propagates bans', async () => {
  const calls = [];
  const results = [response(401, { error: 'Sign in again.' }),
    response(200, { user: alice }), response(200, { user: alice }), response(200, { ok: true }),
    response(403, { code: 'account_banned', error: 'Account restricted.' })];
  const b = await setup({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return results.shift();
  } });
  assert.equal(await b.me(), null);
  assert.deepEqual(await b.signIn(' alice ', 'unpersisted password'), alice);
  assert.deepEqual(await b.me(), alice);
  await b.signOut();
  await assert.rejects(b.me(), { name: 'SwitchBackendError', status: 403, code: 'account_banned', message: 'Account restricted.' });
  assert.deepEqual(calls.map(({ url }) => url),
    ['/api/auth/me', '/api/auth/login', '/api/auth/me', '/api/auth/logout', '/api/auth/me']);
  assert.deepEqual(JSON.parse(calls[1].options.body), { username: 'alice', password: 'unpersisted password' });
  assert.equal(calls[3].options.method, 'POST');
  assert.ok(calls.every(({ options }) => options.credentials === 'same-origin' && options.cache === 'no-store' && options.redirect === 'error'));
  assert.equal(b.oauthUrl('google'), '/auth/google');
  assert.equal(b.oauthUrl('microsoft'), '/auth/microsoft');
  assert.throws(() => b.oauthUrl('https://elsewhere.test'), /Choose Google or Microsoft/);
});

test('transport waits for matching authenticated ready, filters stale and unsupported packets, and closes cleanly', async () => {
  const b = await setup();
  const events = [];
  const stop = b.subscribe(event => events.push(event));
  const p = b.connect(alice.id);
  const initial = FakeSocket.last;
  assert.equal(initial.url, 'wss://minecord.test/');
  assert.equal(b.connect(alice.id), p);
  initial.readyState = 1;
  initial.receive({ type: 'dm', message: { text: 'early' } });
  initial.receive('bad JSON');
  assert.throws(() => b.sendMessage({ kind: 'dm', username: 'bob' }, 'early'), /offline/);
  initial.receive({ type: 'ready', me: { id: 'wrong', username: 'wrong' } });
  await assert.rejects(p, { code: 'account_changed' });
  const next = b.connect(alice.id);
  const active = FakeSocket.last;
  active.readyState = 1;
  active.receive(ready);
  assert.deepEqual(await next, ready);
  initial.receive(ready);
  active.receive({ type: 'incoming_call', private: 1 });
  active.receive({ type: 'presence_updated', user: alice });
  assert.deepEqual(events.map(e => e.type === 'connection' ? e.state : e.type),
    ['connecting', 'offline', 'connecting', 'connected', 'ready', 'presence_updated']);
  b.disconnect();
  assert.equal(active.readyState, 3);
  assert.equal(events.at(-1).state, 'offline');
  stop();
  const cancelled = b.connect();
  b.disconnect();
  await assert.rejects(cancelled, /Disconnected/);
  assert.equal(events.length, 7);
});

test('chat, friendship and presence frames match existing WebSocket protocol; rejects invalid targets', async () => {
  const b = await setup();
  const p = b.connect(alice.id);
  const active = FakeSocket.last;
  active.readyState = 1;
  active.receive(ready);
  await p;
  const dm = { kind: 'dm', username: 'bob' };
  const group = { kind: 'group', groupId: 'gdm-group' };
  const channel = { kind: 'channel', serverId: 'minecord-official', channelId: 'general' };
  for (const target of [dm, group, channel]) {
    b.history(target);
    b.markRead(target);
    b.sendMessage(target, ' hello ');
  }
  b.requestFriend('  ZEY-CAT  ');
  b.acceptFriend('bob');
  b.setPresence('dnd');
  assert.deepEqual(active.sent, [
    { type: 'dm_history', username: 'bob' }, { type: 'dm_read', username: 'bob' }, { type: 'dm', to: 'bob', text: 'hello' },
    { type: 'group_dm_history', groupId: 'gdm-group' }, { type: 'group_dm_read', groupId: 'gdm-group' }, { type: 'group_dm_message', groupId: 'gdm-group', text: 'hello' },
    { type: 'history', scope: 'minecord-official:general' }, { type: 'message', scope: 'minecord-official:general', text: 'hello' },
    { type: 'friend_request', to: 'ZEY-CAT' }, { type: 'friend_accept', with: 'bob' }, { type: 'presence_update', status: 'dnd' }
  ]);
  assert.throws(() => b.requestFriend(null), /valid username/);
  assert.throws(() => b.history({ ...channel, serverId: 'minecord-official:general' }), /valid server/);
  assert.throws(() => b.history({ kind: 'unknown' }), /Choose a conversation/);
  assert.throws(() => b.sendMessage(dm, 'x'.repeat(2001)), /2,000/);
  assert.throws(() => b.setPresence('hidden-user-defined-value'), /Choose Online/);
  b.disconnect();
});

test('unsupported browser, handshake timeouts and failed connections do not queue messages', async () => {
  const b = await setup({ connectTimeoutMs: 8 });
  const timeout = b.connect();
  await assert.rejects(timeout, /did not connect in time/);
  assert.equal(FakeSocket.last.readyState, 3);
  assert.throws(() => b.sendMessage({ kind: 'dm', username: 'bob' }, 'not queued'), /offline/);
  const denied = await setup({ WebSocketImpl: null });
  await assert.rejects(denied.connect(), /unavailable/);
});
