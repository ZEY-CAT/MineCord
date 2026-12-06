'use strict';

const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { createComposer } = require('../public/chat-composer.js');
const { restartBlockReason } = require('../public/pwa-updates.js');

const worker = fs.readFileSync(path.resolve(__dirname, '../public/sw.js'), 'utf8');
const origin = 'https://minecord.test';
const absolute = path => origin + path;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const contents = {
  '/app': { text: 'MineCord shell', mime: 'text/html' },
  '/calls.js': { text: 'working calls', mime: 'text/javascript' }
};
const app = id => ({ id, url: origin + '/app?view=test', type: 'window' });

function makeWorker() {
  const handlers = new Map();
  const caches = new Map();
  const removed = [];
  const requests = [];
  const state = {
    windows: [app('my-app')],
    cacheId: 'minecord-shell-pinned-test-release',
    skipCalls: 0,
    requests,
    offline: false,
    rejectPath: null,
    mismatch: null,
    rejectedWrite: false,
    removed,
    caches
  };
  function open(key) {
    if (!caches.has(key)) caches.set(key, new Map());
    const entries = caches.get(key);
    return {
      match: async key => entries.get(key)?.clone(),
      put: async (key, response) => {
        if (state.rejectedWrite && key.endsWith('/calls.js')) throw new Error('quota');
        entries.set(key, response);
      }
    };
  }
  const release = Object.fromEntries(Object.entries(contents).map(([route, { text, mime }]) => [
    route, { sha256: sha256(text), mime: [mime] }
  ]));
  vm.runInNewContext(worker, {
    importScripts: file => assert.equal(file, '/pwa-shell-release.js'),
    self: {
      MineCordShellRelease: { revision: 'test-release', assets: release },
      location: { origin },
      addEventListener: (type, listener) => handlers.set(type, listener),
      skipWaiting: async () => { state.skipCalls++; },
      clients: { matchAll: async () => state.windows }
    },
    caches: {
      open: async key => open(key),
      keys: async () => [...caches.keys()],
      delete: async key => { removed.push(key); return caches.delete(key); }
    },
    crypto: webcrypto, URL, Request, Response,
    async fetch(request) {
      requests.push(request);
      if (state.offline) throw new Error('offline');
      const route = new URL(request.url).pathname;
      if (!contents[route] || state.rejectPath === route) return new Response('404', { status: 404 });
      const { text, mime } = contents[route];
      return new Response(state.mismatch === route ? 'different deployment bytes' : text, {
        headers: { 'content-type': mime }
      });
    }
  });
  state.trigger = (name, extra = {}) => {
    let result;
    handlers.get(name)({ ...extra, waitUntil: value => { result = value; }, respondWith: value => { result = value; } });
    return result;
  };
  state.fetch = (path, mode = 'cors', method = 'GET') => state.trigger('fetch', {
    request: { method, mode, url: path.startsWith('https://') ? path : absolute(path) }
  });
  return state;
}

test('warms an anonymous complete shell, then serves that exact release online and offline', async () => {
  const state = makeWorker();
  state.caches.set('minecord-shell-v31', new Map());
  state.caches.set('unrelated-app-cache', new Map());
  await state.trigger('install');
  assert.equal(state.skipCalls, 0, 'install must not kick old chats off the current shell');
  assert.deepEqual([...state.caches.get(state.cacheId).keys()], [absolute('/app'), absolute('/calls.js')]);
  for (const request of state.requests) {
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'error');
    assert.equal(request.cache, 'reload');
    assert.equal(new URL(request.url).search, '');
  }
  state.mismatch = '/calls.js';
  assert.equal(await (await state.fetch('/calls.js?v=current')).text(), 'working calls');
  assert.equal(state.requests.length, 2, 'online loads are pinned too');
  state.offline = true;
  assert.equal(await (await state.fetch('/app?invite=private', 'navigate')).text(), 'MineCord shell');
  assert.equal(state.fetch('/api/messages'), undefined);
  assert.equal(state.fetch('/auth/google', 'navigate'), undefined);
  assert.equal(state.fetch('/download', 'navigate'), undefined);
  assert.equal(state.fetch('/ws'), undefined);
  assert.equal(state.fetch('https://another.test/calls.js'), undefined);
  assert.equal(state.fetch('/app', 'navigate', 'POST'), undefined);
  await state.trigger('activate');
  assert.ok(state.caches.has(state.cacheId));
  assert.ok(state.caches.has('unrelated-app-cache'));
  assert.deepEqual(state.removed, ['minecord-shell-v31']);
});

test('a partial or mismatching deployment never stages, activates, or removes a usable prior shell', async () => {
  for (const fault of ['rejectPath', 'mismatch', 'rejectedWrite']) {
    const state = makeWorker();
    state.caches.set('minecord-shell-v31', new Map());
    state[fault] = '/calls.js';
    await assert.rejects(state.trigger('install'), /unavailable|integrity|storage/);
    assert.equal(state.skipCalls, 0);
    assert.equal(state.caches.has(state.cacheId), false);
    assert.equal(state.caches.has('minecord-shell-v31'), true);
    assert.equal(state.removed.includes('minecord-shell-v31'), false);
  }
});

test('an evicted asset can recover only by matching the current release hash', async () => {
  const state = makeWorker();
  await state.trigger('install');
  state.caches.get(state.cacheId).delete(absolute('/calls.js'));
  state.mismatch = '/calls.js';
  assert.equal((await state.fetch('/calls.js')).type, 'error');
  assert.equal(state.caches.get(state.cacheId).has(absolute('/calls.js')), false);
  state.mismatch = null;
  assert.equal(await (await state.fetch('/calls.js')).text(), 'working calls');
  assert.equal(state.caches.get(state.cacheId).has(absolute('/calls.js')), true);
});

test('waiting worker only activates after an explicit request from the sole app window', async () => {
  const state = makeWorker();
  const statuses = [];
  const send = (source, type = 'MINECORD_ACTIVATE_WAITING_RELEASE') => state.trigger('message', {
    data: { type }, source, ports: [{ postMessage: result => statuses.push(result.status) }]
  });
  state.windows.push(app('another-app'));
  assert.equal(send({ id: 'frame', url: 'https://unrelated.test/app', type: 'window' }), undefined);
  assert.equal(send(app('my-app'), 'SKIP_WAITING'), undefined);
  await send(app('my-app'));
  assert.equal(state.skipCalls, 0);
  assert.deepEqual(statuses, ['other-app-tabs']);
  state.windows = [app('my-app'), { type: 'window', id: 'landing', url: origin + '/' }];
  await send(app('my-app'));
  assert.equal(state.skipCalls, 1);
  assert.deepEqual(statuses, ['other-app-tabs', 'activating']);
});

test('restart blocks all drafts and pending sends, including work in another conversation', () => {
  let target = 'first';
  const input = { value: '' };
  const composer = createComposer({
    input, status: { textContent: '' },
    target: () => ({ key: target, packet: {} }),
    send: () => true,
    clock: { setTimeout: () => 1, clearTimeout() {} }
  });
  const win = { minecordCallState: () => ({ queued: 0 }) };
  const reason = () => restartBlockReason(win, () => composer);
  composer.syncTarget();
  input.value = 'Unsent draft that must never be persisted';
  target = 'second';
  composer.syncTarget();
  assert.equal(input.value, '');
  assert.match(reason(), /your drafts/);
  target = 'first';
  composer.syncTarget();
  assert.match(input.value, /Unsent draft/);
  input.value = '';
  assert.equal(reason(), '', 'cleared active draft must not block permanently');
  input.value = 'A message about to send';
  composer.submit({ preventDefault() {} });
  input.value = '';
  assert.match(reason(), /your drafts/);
  composer.result({ type: 'message_send_result', clientMessageId: '1', ok: true });
  assert.equal(reason(), '');
  for (const call of [
    { activeCall: {} }, { incomingCall: {} }, { queued: 2 }, { startingCall: true }, { voiceRoom: 'channel' }, { hasLocalStream: true }
  ]) {
    win.minecordCallState = () => call;
    assert.match(reason(), /Finish your voice or video call/);
  }
  delete win.minecordCallState;
  assert.match(reason(), /still loading/);
});
