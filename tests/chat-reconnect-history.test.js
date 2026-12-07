'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function fixture(values = {}) {
  const page = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const start = page.indexOf('let chatRetryAttempt = 0;');
  const end = page.indexOf('function promptFriendRequests(', start);
  assert(start >= 0 && end > start);
  const sent = [];
  const timers = [];
  const listeners = new Map();
  class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    constructor() { this.readyState = Socket.OPEN; }
  }
  const context = vm.createContext({
    WebSocket: Socket, ws: null, me: { id: 'user-one' },
    location: { protocol: 'https:', host: 'minecord.example' },
    currentGroupDm: null, currentDM: null, currentServer: null, currentChannel: null,
    groupDms: [], servers: [], chatTransportState: 'offline',
    window: { renderMineCordOwnPresence() {}, addEventListener(event, fn) { listeners.set(event, fn); } },
    navigator: { onLine: true },
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {},
    chatComposer: { result() {}, disconnected() {} }, handle() {},
    leaveServerVoice() {}, finishCall() {}, hideIncomingCall() {}, callPeers: new Map(),
    send: command => sent.push(JSON.parse(JSON.stringify(command))), console,
    ...values,
  });
  vm.runInContext(page.slice(start, end), context);
  const ready = socket => socket.onmessage({ data: '{"type":"ready"}' });
  return { context, sent, ready, timers, listeners };
}

test('web reconnect requests only the active thread once, after authenticated ready', () => {
  const f = fixture({ currentDM: 'friend' });
  f.context.connect({ retry: true });
  assert.deepEqual(f.sent, []);
  f.ready(f.context.ws);
  f.ready(f.context.ws);
  assert.deepEqual(f.sent, [{ type: 'dm_history', username: 'friend' }]);
  const group = fixture({ currentGroupDm: { id: 'one' }, groupDms: [{ id: 'one' }] });
  group.context.connect({ retry: true });
  group.ready(group.context.ws);
  assert.deepEqual(group.sent, [{ type: 'group_dm_history', groupId: 'one' }]);
  const text = fixture({ currentServer: { id: 'server' }, currentChannel: { id: 'text' }, servers: [{ id: 'server', channels: [{ id: 'text', type: 'text' }] }] });
  text.context.connect({ retry: true });
  text.ready(text.context.ws);
  assert.deepEqual(text.sent, [{ type: 'history', scope: 'server:text' }]);
});

test('initial connection, signed-out replacement, and unavailable/voice rooms do not request catch-up', () => {
  const f = fixture({ currentDM: 'friend' });
  f.context.connect();
  f.ready(f.context.ws);
  assert.deepEqual(f.sent, []);
  f.context.ws = null;
  f.context.connect({ retry: true });
  f.context.me = { id: 'user-two' };
  f.ready(f.context.ws);
  assert.deepEqual(f.sent, []);
  const removed = fixture({ currentGroupDm: { id: 'removed' }, groupDms: [] });
  removed.context.connect({ retry: true });
  removed.ready(removed.context.ws);
  assert.deepEqual(removed.sent, []);
  const voice = fixture({ currentServer: { id: 'server' }, currentChannel: { id: 'voice' }, servers: [{ id: 'server', channels: [{ id: 'voice', type: 'voice' }] }] });
  voice.context.connect({ retry: true });
  voice.ready(voice.context.ws);
  assert.deepEqual(voice.sent, []);
});

test('outage retries slow down, pause without network, and stop after session loss', () => {
  const f = fixture();
  const close = (code = 1006) => {
    f.context.ws.readyState = 3;
    f.context.ws.onclose({ code });
  };
  f.context.connect();
  const actual = [];
  let time = 0;
  for (let i = 0; i < 6; i++) {
    close();
    const next = f.timers.at(-1);
    time += next.delay;
    actual.push(time);
    next.fn();
  }
  assert.deepEqual(actual, [1000, 3000, 7000, 15000, 31000, 61000]);
  assert.equal(actual.filter(ms => ms <= 60_000).length, 5);
  assert.equal(Math.floor(60_000 / 3_000), 20); // prior fixed interval
  f.context.navigator.onLine = false;
  close();
  assert.equal(f.timers.length, 6);
  f.context.navigator.onLine = true;
  f.listeners.get('online')();
  f.ready(f.context.ws);
  close(1008);
  assert.equal(f.timers.length, 6);
  const signedOut = f.context.ws;
  f.listeners.get('online')();
  assert.equal(f.context.ws, signedOut);
});
