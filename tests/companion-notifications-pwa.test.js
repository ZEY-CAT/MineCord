const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('MineCord Companion offers original pets, persistent preferences, and all requested animations', () => {
  const html = read('public/index.html');
  const script = read('public/companion.js');
  const css = read('public/companion.css');
  for (const skin of ['slime', 'fox', 'bee', 'axolotl']) assert.match(script, new RegExp(`^\\s+${skin}:`, 'm'));
  for (const animation of ['idle', 'walking', 'sleeping', 'happy', 'excited', 'playful']) {
    assert.match(script, new RegExp(`'${animation}'`));
    assert.match(css, new RegExp(`mc-pet-animation-${animation}`));
  }
  assert.match(script, /minecord\.companion\.v1\./);
  assert.match(script, /minecord:pet-reaction/);
  assert.match(script, /overlay-ready/);
  assert.match(script, /set_companion_overlay/);
  assert.match(script, /!preferences\.enabled \|\| !menu\.hidden/);
  assert.match(script, /typeof online !== 'undefined'/);
  assert.match(html, /src="\/companion\.js"/);
  assert.match(read('public/companion.html'), /companion\.js/);
  assert.doesNotMatch(script, /setInterval\s*\(/);
});

test('the companion overlay has allowlisted activity categories and never receives private message text', () => {
  const script = read('public/companion.js');
  assert.match(script, /channel\?\.postMessage\(\{ type: 'reaction', kind \}\)/);
  assert.match(script, /\['message', 'dm', 'group_dm_message'\]\.includes\(packet\?\.type\)/);
  assert.doesNotMatch(script, /postMessage\(\{[^}]*message\.message/);
  assert.doesNotMatch(script, /postMessage\(\{[^}]*\.text/);
  assert.match(script, /preferences\.reactionsEnabled/);
  assert.match(script, /document\.visibilityState/);
});

test('Android keeps the pet in-app and leaves desktop overlays unavailable', () => {
  const script = read('public/companion.js');
  const rust = read('src-tauri/src/lib.rs');
  const manifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
  assert.match(script, /Android\|iPhone\|iPad/);
  assert.match(rust, /#\[cfg\(mobile\)\][\s\S]*desktop pet overlay is not available/);
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
});

test('PWA worker caches the app shell without caching auth, API, or message responses', () => {
  const worker = read('public/sw.js');
  const notifications = read('public/notifications.js');
  assert.match(worker, /addEventListener\('install'/);
  assert.match(worker, /request\.mode === 'navigate'/);
  assert.match(worker, /pathname\.startsWith\('\/api\/'\)/);
  assert.match(worker, /pathname\.startsWith\('\/auth\/'\)/);
  assert.match(worker, /pathname\.startsWith\('\/download'/);
  assert.match(worker, /addEventListener\('push'/);
  assert.match(worker, /new Set\(\['message', 'friendOnline', 'call', 'invite'\]\)/);
  assert.match(notifications, /You have a new message in MineCord\./);
  assert.doesNotMatch(notifications, /message\.message\.text/);
  assert.match(notifications, /requestPermission/);
  assert.match(notifications, /typeof friendsList !== 'undefined'/);
});

test('the service worker refreshes stale shell assets and falls back on an offline launch', async () => {
  const handlers = new Map();
  const entries = new Map([['/calls.js', new Response('old client')], ['/app', new Response('app shell')]]);
  let offline = false;
  let rejectWrites = false;
  const cache = {
    match: async path => entries.get(path)?.clone(),
    put: async (path, response) => {
      if (rejectWrites) throw new Error('Quota exceeded');
      entries.set(path, response);
    }
  };
  vm.runInNewContext(read('public/sw.js'), {
    self: {
      location: { origin: 'https://minecord.test' },
      addEventListener: (type, listener) => handlers.set(type, listener)
    },
    caches: { open: async () => cache },
    URL,
    Response,
    async fetch(_request, options) {
      assert.equal(options.cache, 'no-cache');
      if (offline) throw new Error('Offline');
      return new Response('fresh client');
    }
  });
  function request(path, mode) {
    let result;
    handlers.get('fetch')({
      request: { method: 'GET', url: `https://minecord.test${path}`, mode },
      respondWith: response => { result = response; }
    });
    return result;
  }

  assert.equal(await (await request('/calls.js', 'cors')).text(), 'fresh client');
  rejectWrites = true;
  assert.equal(await (await request('/password-settings.js', 'cors')).text(), 'fresh client');
  offline = true;
  assert.equal(await (await request('/calls.js', 'cors')).text(), 'fresh client');
  assert.equal(await (await request('/app?view=home', 'navigate')).text(), 'app shell');
  assert.equal(request('/privacy', 'navigate'), undefined);
  assert.equal(request('/api/messages', 'cors'), undefined);
  assert.equal(request('/auth/google', 'navigate'), undefined);
});

test('mobile browsers show private notifications through the active service worker', async () => {
  const notifications = [];
  const identity = { username: 'Alice', manualPresence: 'online' };
  const loadPreferences = () => JSON.stringify({ enabled: true });
  let sent;
  const received = new Promise(resolve => { sent = resolve; });
  function Notification() {
    assert.fail('the mobile Notification constructor must not run');
  }
  Notification.permission = 'granted';
  const window = { handle() {}, Notification, addEventListener() {} };
  vm.runInNewContext(read('public/notifications.js'), {
    window,
    document: { getElementById: () => null, visibilityState: 'hidden' },
    localStorage: { getItem: loadPreferences },
    me: identity,
    friendsList: ['Bob'],
    online: [],
    Notification,
    navigator: {
      serviceWorker: {
        getRegistration: async () => ({
          active: true,
          showNotification(title, options) {
            notifications.push({ title, options });
            sent();
          }
        })
      }
    },
    location: { protocol: 'https:', hostname: 'minecord.test' }
  });

  window.handle({ type: 'ready', me: { id: 'one' }, online: ['Bob'] });
  window.handle({ type: 'dm', message: { from: 'Bob', text: 'PRIVATE' } });
  await received;
  assert.equal(notifications.length, 1, 'the initial presence snapshot is not a friend arrival');
  assert.equal(notifications[0].title, 'MineCord');
  assert.equal(notifications[0].options.body, 'You have a new message in MineCord.');
  assert.equal(notifications[0].options.silent, true);

  window.handle({ type:'dm', suppressNotification:true, message:{from:'Bob',text:'MUTED'} });
  window.handle({ type:'group_dm_message', suppressNotification:true, message:{from:'Bob',text:'MUTED IN GROUP'} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notifications.length, 1, 'recipient mute suppresses direct and group alerts');

  identity.manualPresence = 'dnd';
  window.handle({ type: 'incoming_call' });
  identity.manualPresence = 'online';
  window.handle({ type: 'message', item: { from: 'Alice', text: 'PRIVATE' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notifications.length, 1, 'DND and messages sent by the account are silent');
  window.handle({ type:'incoming_call' });
  window.handle({ type:'message', item:{from:'Bob',text:'channel message'} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notifications.length, 3, 'calls and channel messages are unaffected by DM mute');
});

test('native desktop pet restores saved opt-in only after account readiness, and mobile does not offer an overlay', async () => {
  const script = read('public/companion.js');
  const expanded = [];
  const window = { __TAURI__: { core: { invoke: async (...args) => { expanded.push(args); } } } };
  const navigator = { userAgent: 'MineCord Windows', maxTouchPoints: 0 };
  const context = vm.createContext({ window, navigator, console, preferences: { overlayEnabled: true }, accountId: 'guest' });
  const helpers = script.slice(script.indexOf('  function desktopOverlayAvailable()'), script.indexOf('  function load()'));
  const run = value => vm.runInContext(helpers + '\n' + value, context);
  await run('restoreDesktopOverlay()');
  assert.equal(expanded.length, 0);
  context.accountId = 'signed-in';
  await run('restoreDesktopOverlay()');
  assert.equal(expanded[0][0], 'set_companion_overlay');
  assert.equal(expanded[0][1].visible, true);
  context.preferences.overlayEnabled = false;
  await run('restoreDesktopOverlay(true)');
  assert.equal(expanded[1][1].visible, false);
  context.preferences.overlayEnabled = true;
  for (const [userAgent, maxTouchPoints] of [['Mozilla Android', 3], ['Mozilla iPhone', 3], ['Mozilla Macintosh', 5]]) {
    Object.assign(navigator, { userAgent, maxTouchPoints });
    assert.equal(run('desktopOverlayAvailable()'), false);
    await run('restoreDesktopOverlay()');
  }
  assert.equal(expanded.length, 2);
  assert.match(read('public/companion.css'), /#minecordOverlayRow\[hidden\][^{]*\{display:none!important\}/);
  assert.match(script, /art\.querySelector\('svg'\)\.style\.animationPlayState/);
});

test('channel mentions respect device mention preferences and never preview message text', async () => {
  const notifications = [];
  const identity = { username: 'Alice', manualPresence: 'online' };
  let preferences = { enabled: true, mentions: true, messages: false };
  function Notification() { assert.fail('must use service worker notifications'); }
  Notification.permission = 'granted';
  const window = { handle() {}, Notification, addEventListener() {} };
  vm.runInNewContext(read('public/notifications.js'), {
    window,
    document: { getElementById: () => null, visibilityState: 'hidden' },
    localStorage: { getItem: () => JSON.stringify(preferences) },
    me: identity, Notification,
    navigator: {
      serviceWorker: { getRegistration: async () => ({
        active: true, showNotification: async (_title, options) => notifications.push(options.body)
      }) }
    },
    location: { protocol: 'https:', hostname: 'minecord.test' }
  });
  const ready = id => window.handle({ type: 'ready', me: { id }, online: [] });
  const ping = () => window.handle({ type: 'message', mentioned: true, item: { from: 'Bob', text: '@Alice private body' } });
  ready('first');
  ping();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(notifications, ['You were mentioned in a MineCord channel.']);
  preferences = { enabled: true, mentions: false, messages: true };
  ready('second');
  ping();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(notifications.length, 1, 'disabling mentions also avoids a duplicate generic alert');
});
