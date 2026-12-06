const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createContext, runInContext } = require('node:vm');
const { test } = require('node:test');
const {createComposer} = require('../public/chat-composer');

const html = readFileSync(join(__dirname, '../public/index.html'), 'utf8');
const composerCode = html.slice(html.indexOf('const chatComposer ='), html.indexOf("$('enter').onclick="));
const paneCode = html.slice(html.indexOf('let appPane ='), html.indexOf('function showTips()'));
const locationSource = html.match(/<script>\s*\(\(\) => \{\s*const originalSelectServer = selectServer;[\s\S]*?<\/script>/)[0]
  .replace(/^<script>|<\/script>$/g, '');

function makeApp(initialPath = '/app') {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: false, value: '', textContent: '', dataset: {}, attributes: {},
      setAttribute(key, value) { this.attributes[key] = value; },
      focus() { this.focused = true; },
      replaceChildren() { this.cleared = true; }
    });
    return elements.get(id);
  };
  const listeners = {};
  const initial = new URL(initialPath, 'https://minecord.test');
  const location = { pathname: initial.pathname, search: initial.search, hash: initial.hash };
  const writeUrl = (_, _title, value) => {
    const next = new URL(value, initial);
    Object.assign(location, { pathname: next.pathname, search: next.search, hash: next.hash });
  };
  let cleanups = 0;
  const c = {
    URLSearchParams, location, history: { pushState: writeUrl, replaceState: writeUrl },
    $: get, document: { querySelector: selector => get(selector) },
    send: () => true, scope: () => [c.currentServer?.id, c.currentChannel?.id].join(':'),
    window: { createMineCordChatComposer: createComposer, addEventListener: (name, callback) => { listeners[name] = callback; } },
    cleanupGame: () => { cleanups++; }, closeDrawer() {},
    renderServers() {}, renderChannels() {}, renderDMs() {}, renderGroupDms() {},
    servers: [{ id: 'server', channels: [{ id: 'general', name: 'general', type: 'text' }, { id: 'voice', type: 'voice' }] }],
    currentServer: null, currentChannel: null, currentDM: null, currentGroupDm: null,
    me: { username: 'alice' }, voiceRoom: null, leaveServerVoice() {},
    dmPeers: ['bob'], friendsList: ['bob'], groupDms: [{ id: 'group', name: 'Crew' }],
    handle() {}, selectServer(id) { c.currentServer = c.servers.find(s => s.id === id); c.currentDM = c.currentGroupDm = null; c.selectChannel('general'); },
    selectChannel(id) { c.currentChannel = c.currentServer.channels.find(n => n.id === id); c.currentDM = c.currentGroupDm = null; },
    openDM(name) { c.currentDM = name; c.currentChannel = c.currentGroupDm = null; },
    openGroupDM(id) { c.currentGroupDm = c.groupDms.find(g => g.id === id); c.currentDM = c.currentChannel = null; }
  };
  createContext(c);
  runInContext(composerCode, c);
  runInContext(paneCode + '\n' + locationSource, c);
  return { c, get, listeners, cleanups: () => cleanups };
}

test('the Start Chatting view and Minecraft recap live in the same app column', () => {
  const main = html.match(/<main class="main"[\s\S]*?<\/main>/)?.[0];
  assert.match(main, /<h1 id="chatWelcomeTitle">Start Chatting<\/h1>/);
  assert.match(main, /Minecraft LIVE Recaps/);
  assert.match(main, /<button[^>]*aria-label="Minecraft LIVE recaps">LIVE<\/button>/);
  assert.doesNotMatch(main, /Welcome back|Official Minecraft Server List|Tips &amp; Guide<\/button>.*Home/);
  assert.doesNotMatch(html, /app\.style\.display\s*=\s*on\s*\?/);
});

test('no conversation is selected on sign-in; servers, DMs, and group chats open the center pane', () => {
  const { c, get } = makeApp();
  c.handle({ type: 'ready' });
  assert.equal(c.currentServer, null);
  assert.equal(get('chatWelcome').hidden, false);
  assert.equal(get('composer').hidden, true);
  c.selectServer('server');
  assert.equal(c.currentChannel.id, 'general');
  assert.equal(get('composer').hidden, false);
  assert.equal(get('chatWelcome').hidden, true);
  c.selectChannel('voice');
  assert.equal(get('messages').hidden, false);
  assert.equal(get('composer').hidden, true);
  c.openDM('bob');
  assert.equal(get('composer').hidden, false);
  assert.equal(c.location.search, '?dm=bob');
  get('messageInput').value = 'private DM draft';
  c.showHome(true);
  c.openGroupDM('group');
  assert.equal(get('homePage').hidden, true);
  assert.equal(get('composer').hidden, false);
  assert.equal(c.location.search, '?group=group');
  assert.equal(get('messageInput').value, '');
  c.openDM('bob');
  assert.equal(get('messageInput').value, 'private DM draft');
});

test('LIVE opens separately, returns to the same conversation, and Back restores the empty pane', () => {
  const { c, get, listeners, cleanups } = makeApp('/app?dm=bob&live=1');
  c.handle({ type: 'ready' });
  assert.equal(c.currentDM, 'bob');
  assert.equal(get('homePage').hidden, false);
  assert.equal(get('composer').hidden, true);
  c.showHome(false);
  assert.equal(get('homePage').hidden, true);
  assert.equal(get('composer').hidden, false);
  assert.equal(c.location.search, '?dm=bob');
  c.setAppPane('game');
  assert.equal(get('gamePage').hidden, false);
  c.setAppPane('worlds');
  assert.equal(get('gamePage').hidden, true);
  assert.equal(get('worldsPage').hidden, false);
  assert.equal(cleanups(), 1);
  c.location.search = '';
  listeners.popstate();
  assert.equal(get('chatWelcome').hidden, false);
  assert.equal(get('worldsPage').hidden, true);
  assert.equal(c.currentDM, null);
});

test('desktop and mobile share a single scroll container, with account controls pinned', () => {
  const desktopStart = html.indexOf('id="sidebarScroll"');
  const accountBar = html.indexOf('class="userBar"', desktopStart);
  assert.ok(desktopStart > 0 && accountBar > desktopStart);
  const scrollable = html.slice(desktopStart, accountBar);
  assert.match(scrollable, /tabindex="0" role="region"/);
  for (const id of ['channels', 'dms', 'groupDms', 'friendList', 'worldsTabMy']) {
    assert.ok(scrollable.includes('id="' + id + '"'));
  }
  assert.match(html, /class="side sidebarScroll"[^>]*aria-label="Mobile chat and server navigation"/);
  const css = readFileSync(join(__dirname, '../public/app-theme.css'), 'utf8');
  const features = readFileSync(join(__dirname, '../public/features.js'), 'utf8');
  assert.match(css, /\.sidebarScroll\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
  assert.match(css, /\.sidebarScroll \.nav\s*\{\s*overflow:\s*visible;/);
  assert.match(css, /\.userBar\s*\{\s*flex:\s*0 0 auto;/);
  assert.match(features, /sideScroll\.append\(shopSection, nav\)/);
});

test('phone framing uses one chat pane and moves the one real settings bar into the navigation drawer', () => {
  const html = readFileSync(join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const css = readFileSync(join(__dirname, '..', 'public', 'app-theme.css'), 'utf8');
  const phone = readFileSync(join(__dirname, '..', 'public', 'mobile-layout.js'), 'utf8');
  const release = readFileSync(join(__dirname, '..', 'public', 'pwa-shell-release.js'), 'utf8');
  assert.equal((html.match(/id="profileBtn"/g) || []).length, 1);
  assert.match(html, /id="drawerCreateServer"/);
  assert.equal((html.match(/class="miniGamesNavigation" hidden/g) || []).length, 2);
  assert.match(html, /id="drawerAddFriend" onclick="promptAddFriend\(\)"/);
  assert.match(css, /\.app > \.rail, \.app > \.side, \.app > \.right \{ display: none; \}/);
  assert.match(css, /\.composer \{\s*position: static;/);
  assert.match(phone, /phone\.matches \? drawer : desktop/);
  assert.match(phone, /visualViewport/);
  assert.match(release, /"\/mobile-layout\.js":/);
});
