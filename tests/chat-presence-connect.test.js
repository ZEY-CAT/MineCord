const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

test('chat connects before relay configuration, and reconnect shows a distinct status', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const states = [], handled = [], scheduled = [];
  let warmCalls = 0;
  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = 0;
    constructor(url) { this.url = url; }
  }
  const box = {
    ws: null, me: { id: 'test-1' }, WebSocket: FakeSocket,
    location: { protocol: 'https:', host: 'app.test' },
    navigator: { onLine: true },
    $: () => ({}),
    window: {
      renderMineCordOwnPresence: () => states.push(vm.runInContext('chatTransportState', box)),
      warmMineCordVoice: () => { warmCalls++; return new Promise(() => {}); }
    },
    chatComposer: { result() {}, disconnected() {} },
    handle: value => handled.push(value),
    leaveServerVoice() {}, finishCall() {}, hideIncomingCall() {},
    callPeers: new Map(), console, setTimeout: callback => scheduled.push(callback)
  };
  vm.createContext(box);
  vm.runInContext(html.slice(html.indexOf("let chatTransportState ="), html.indexOf('function promptFriendRequests')), box);
  vm.runInContext('connect()', box);
  assert.equal(box.ws.url, 'wss://app.test');
  assert.deepEqual(states, ['connecting']);
  assert.equal(warmCalls, 0);
  const first = box.ws;
  first.readyState = 1;
  first.onmessage({ data: '{"type":"ready"}' });
  first.onmessage({ data: '{"type":"dm"}' });
  assert.equal(warmCalls, 1);
  assert.deepEqual(states, ['connecting', 'connected']);
  assert.equal(handled.at(-1).type, 'dm');
  first.readyState = 3;
  first.onclose({ code: 1006 });
  assert.equal(states.at(-1), 'reconnecting');
  scheduled.pop()();
  const second = box.ws;
  assert.notEqual(first, second);
  first.onclose({ code: 1006 });
  assert.equal(scheduled.length, 0);
  second.onclose({ code: 1008 });
  assert.equal(states.at(-1), 'offline');
  assert.equal(scheduled.length, 0);
});
