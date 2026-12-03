const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Electron sends only validated MineCord OAuth starts to the system browser', () => {
  const main = read('desktop/main.js');
  const preload = read('desktop/preload.js');
  const config = JSON.parse(read('package.json'));
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /setAsDefaultProtocolClient\('minecord'/);
  assert.match(main, /minecord:open-external-auth/);
  assert.match(main, /https:\/\/minecord-8vg2\.onrender\.com/);
  assert.match(main, /google\|microsoft\|github/);
  assert.match(main, /shell\.openExternal\(url\.toString\(\)\)/);
  assert.match(preload, /contextBridge\.exposeInMainWorld/);
  assert.match(preload, /ipcRenderer\.invoke\('minecord:open-external-auth'/);
  assert.doesNotMatch(preload, /nodeIntegration/);
  assert.deepEqual(config.build.protocols, [{ name: 'MINECORD sign-in return', schemes: ['minecord'] }]);
});

test('Electron and Tauri clients correlate deep-link returns with the pending PKCE request', () => {
  const main = read('desktop/main.js');
  const frontend = read('public/native-oauth.js');
  assert.match(main, /url\.protocol !== 'minecord:'/);
  assert.match(main, /url\.hostname !== 'oauth'/);
  assert.match(main, /minecord:oauth-url/);
  assert.match(frontend, /window\.minecordDesktop\?\.onOAuthUrl/);
  assert.match(frontend, /pending\.state !== state/);
  assert.match(frontend, /credentials: 'same-origin'/);
  assert.match(frontend, /minecord:\/\/|protocol !== 'minecord:'/);
});

test('Electron opens the canonical MineCord application route', () => {
  const main = read('desktop/main.js');
  assert.match(main, /win\.loadURL\(new URL\('\/app', serverUrl\)\.toString\(\)\)/);
});

test('provider buttons still bind and start native PKCE or normal web sign-in', async () => {
  const listeners = new Map();
  const error = { textContent: '' };
  const buttons = ['Google', 'Microsoft', 'GitHub'].map(provider => ({
    textContent: 'Continue with ' + provider,
    removeAttribute(name) { assert.equal(name, 'onclick'); },
    addEventListener(name, listener) { listeners.set(provider + ':' + name, listener); }
  }));
  const values = new Map();
  const opened = [];
  const assigned = [];
  const client = {
    minecordDesktop: { openExternalAuth: async url => { opened.push(new URL(url)); } }
  };
  runInNewContext(read('public/native-oauth.js'), {
    URL, URLSearchParams, TextEncoder, btoa, crypto: require('node:crypto').webcrypto,
    window: client,
    location: { origin: 'https://minecord.example', search: '?invite=abc', assign: url => assigned.push(url) },
    document: {
      querySelectorAll(selector) { assert.equal(selector, '#login .oauthButton'); return buttons; },
      getElementById(id) { assert.equal(id, 'loginError'); return error; }
    },
    localStorage: {
      getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key)
    }
  });
  assert.deepEqual([...listeners.keys()], ['Google:click', 'Microsoft:click', 'GitHub:click']);
  await client.minecordBeginOAuth('google');
  assert.equal(opened[0].pathname, '/auth/google');
  assert.equal(opened[0].searchParams.get('native'), '1');
  assert.match(opened[0].searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(opened[0].searchParams.get('client_state'), /^[A-Za-z0-9_-]{43}$/);
  delete client.minecordDesktop;
  await client.minecordBeginOAuth('microsoft');
  assert.deepEqual(assigned, ['/auth/microsoft?returnTo=%2Fapp%3Finvite%3Dabc']);
  assert.equal(values.size, 0);
});
