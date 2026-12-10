'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const staticDir = path.resolve(__dirname, '../public');
const executable = process.env.MINECORD_TEST_CHROMIUM;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, description) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await wait(50);
  }
  assert.fail(description);
}

test('web /app settings reconcile private block and mute state after reconnect without losing drafts', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  let snapshot = { allowSharedServerDMs:true, disableIncomingFriendRequests:false, blockedUsers:[], mutedUsers:[] };
  const posted = [];
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/api/direct-messages/privacy') {
      return res.writeHead(200, { 'Content-Type':'application/json' }).end(JSON.stringify(snapshot));
    }
    if (pathname === '/api/direct-messages/mute' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const mutation = JSON.parse(body);
      posted.push(mutation);
      snapshot = { ...snapshot, mutedUsers:mutation.muted ? [mutation.username] : [] };
      return res.writeHead(200, { 'Content-Type':'application/json' }).end(JSON.stringify(snapshot));
    }
    if (pathname.startsWith('/api/')) return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{}');
    const filename = path.resolve(staticDir, pathname === '/app' ? 'index.html' : pathname.slice(1));
    if (!filename.startsWith(staticDir + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      return res.writeHead(404).end();
    }
    const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
      '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(filename)];
    res.writeHead(200, { 'Content-Type': mime || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(filename).pipe(res);
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  const base = 'http://127.0.0.1:' + site.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-privacy-browser-'));
  const browser = spawn(executable, ['--headless', '--no-sandbox', '--disable-gpu',
    '--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  let socket;
  browser.stderr.on('data', chunk => { errors += chunk; });
  t.after(async () => {
    socket?.close();
    if (browser.exitCode == null) {
      browser.kill();
      await Promise.race([once(browser, 'exit'), wait(1500)]);
    }
    site.closeAllConnections();
    await new Promise(resolve => site.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  });
  await until(() => errors.includes('DevTools listening on ws://'), 'Chromium did not start');
  const debuggerBase = errors.match(/DevTools listening on ws:\/\/([^/\s]+)/)[1];
  const pages = await fetch('http://' + debuggerBase + '/json/list').then(response => response.json());
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const result = JSON.parse(event.data);
    const handler = pending.get(result.id);
    if (!handler) return;
    pending.delete(result.id);
    if (result.error) handler.reject(Error(result.error.message));
    else handler.resolve(result.result);
  });
  function cdp(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function js(expression) {
    const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  await cdp('Page.navigate', { url: base + '/app' });
  await until(() => js("document.readyState === 'complete' && !!document.getElementById('mcMuteForm')"), 'Actual app failed to load');
  await js(`(() => {
    const viewer = { id:'synthetic-viewer-id', username:'synthetic_viewer' };
    ws = { readyState:WebSocket.OPEN, send(){} };
    window.fixtureReady = { type:'ready', me:viewer, servers:[], online:[], friends:[] };
    handle(window.fixtureReady);
    document.getElementById('settingsModal').classList.remove('hidden');
  })()`);
  await until(() => js("!document.getElementById('mcMuteControls').hidden"), 'Settings never consumed HTTP private state');
  await js(`(() => {
    const name = document.getElementById('mcMuteUsername');
    name.value = 'synthetic_friend';
    document.getElementById('mcMuteForm').requestSubmit();
  })()`);
  await until(() => js("document.getElementById('mcMuteList').textContent.includes('synthetic_friend')"), 'Mute receipt did not render');
  assert.deepEqual(posted, [{ username:'synthetic_friend', muted:true }]);
  const blocked = { ...snapshot, blockedUsers:['blocked_peer'], mutedUsers:['other_peer'] };
  await js(`(() => {
    document.getElementById('mcDmBlockUsername').value = 'draft-unsubmitted';
    handle({ ...window.fixtureReady, messagingPrivacy:${JSON.stringify(blocked)} });
  })()`);
  assert.equal(await js("document.getElementById('mcMuteList').textContent.includes('other_peer')"), true);
  assert.equal(await js("document.getElementById('mcMuteList').textContent.includes('synthetic_friend')"), false);
  assert.equal(await js("document.getElementById('mcDmBlockList').textContent.includes('blocked_peer')"), true);
  assert.equal(await js("document.getElementById('mcDmBlockUsername').value"), 'draft-unsubmitted');
  await js(`handle({type:'messaging_privacy_updated', messagingPrivacy:{...window.fixtureReady.messagingPrivacy, blockedUsers:[]}})`);
  assert.equal(await js("document.getElementById('mcDmBlockList').textContent"), '');
  assert.equal(await js("document.getElementById('mcMuteControls').hidden"), true);
});
