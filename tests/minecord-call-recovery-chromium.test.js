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

test('web call panel recovers from failed/disconnected peer state in Chromium', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-call-browser-'));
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
  await until(() => js("document.readyState === 'complete' && typeof window.renderCallBar === 'function'"), 'Actual /app failed to load');
  await js(`(() => {
    me = { id:'test-call-id', username:'local_test' };
    activeCall = { id:'test-call', type:'group', mediaType:'audio',
      participants: new Set([me.username, 'remote_test']) };
    window.testRestarts = 0;
    window.localPeer = new RTCPeerConnection();
    callPeers.set('remote_test', localPeer);
    monitorPeer(localPeer, 'remote_test', () => { testRestarts++; });
    Object.defineProperty(localPeer, 'connectionState', {configurable:true, value:'failed'});
    localPeer.onconnectionstatechange();
  })()`);
  assert.match(await js("document.getElementById('voiceStatus').textContent"), /Could not connect/);
  assert.equal(await js('testRestarts'), 1);
  assert.equal(await js('voiceFailure'), '');
  // Inject transport transitions rather than claim network/TURN or physical media coverage.
  const status = () => js("document.getElementById('voiceStatus').textContent");
  const state = value => js(`(() => {
    Object.defineProperty(localPeer, 'connectionState', {configurable:true, value:${JSON.stringify(value)}});
    localPeer.onconnectionstatechange();
  })()`);
  await state('connected');
  assert.equal(await status(), 'Connected.');
  assert.match(await js("document.getElementById('callAvatarGrid').textContent"), /remote_test\s*Connected/);
  await state('disconnected');
  assert.match(await status(), /attempting to reconnect/);
  await state('connected');
  assert.equal(await status(), 'Connected.');

  await js("activeCall.participants.add('pending_peer');window.renderCallBar()");
  assert.equal(await status(), 'Connecting…');
  await js("activeCall.participants.delete('pending_peer');window.renderCallBar()");
  assert.equal(await status(), 'Connected.');

  await js("setVoiceStatus('Microphone permission denied','error')");
  await state('failed');
  await state('connected');
  assert.equal(await status(), 'Microphone permission denied', 'transport recovery must not clear a separate media error');

  await js(`(() => {
    voiceFailure = '';
    activeCall = null;
    voiceRoom = 'test-channel';
    voiceMembers = new Set([me.username, 'remote_test']);
    serverPeers.set('remote_test', localPeer);
    window.renderCallBar();
  })()`);
  assert.equal(await status(), 'Connected to the voice channel.');
  await state('failed');
  assert.match(await status(), /Could not connect/);
  await state('connected');
  assert.equal(await status(), 'Connected to the voice channel.');
});
