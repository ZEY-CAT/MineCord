'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const publicDir = path.resolve(__dirname, '../public');
const executable = process.env.MINECORD_TEST_CHROMIUM;
const hash = value => createHash('sha256').update(value).digest('hex');
const read = name => fs.readFileSync(path.join(publicDir, name), 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function poll(predicate, reason, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const result = await predicate();
      if (result) return result;
    } catch { /* The page or service worker may be changing state. */ }
    await wait(75);
  }
  assert.fail(reason);
}

async function cdp(socketURL) {
  const ws = new WebSocket(socketURL);
  await once(ws, 'open');
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', message => {
    const value = JSON.parse(message.data);
    const done = pending.get(value.id);
    if (!done) return;
    pending.delete(value.id);
    if (value.error) done.reject(new Error(value.error.message));
    else done.resolve(value.result);
  });
  return {
    close: () => ws.close(),
    command(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, sessionId }));
      });
    }
  };
}

function appShell(version) {
  return `<!doctype html><html><body>
    <output id="release">${version}</output><input id="draft"><p id="composerStatus"></p>
    <script src="/version.js"></script><script src="/chat-composer.js"></script>
    <script>
      window.inCall = false;
      window.minecordCallState = () => ({ activeCall: window.inCall ? { id: 'fixture-call' } : null });
      const chatComposer = window.createMineCordChatComposer({
        input: document.querySelector('#draft'), status: document.querySelector('#composerStatus'),
        target: () => ({ key: 'fixture-dm', packet: {} }), send: () => true
      });
    </script>
    <script src="/pwa-updates.js" defer></script>
    </body></html>`;
}

function fixture() {
  const requests = [];
  const state = { version: 'A', corrupt: false };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    requests.push({ pathname, cookie: req.headers.cookie || '' });
    const assets = {
      '/app': [appShell(state.version), 'text/html'],
      '/version.js': [`window.currentScriptRelease = '${state.version}';`, 'text/javascript'],
      '/chat-composer.js': [read('chat-composer.js'), 'text/javascript'],
      '/pwa-updates.js': [read('pwa-updates.js'), 'text/javascript']
    };
    let asset = assets[pathname];
    if (pathname === '/sw.js') asset = [read('sw.js'), 'text/javascript'];
    if (pathname === '/pwa-shell-release.js') {
      const entries = Object.entries(assets).map(([route, [text, type]]) => [route, {
        sha256: hash(text), mime: [type]
      }]);
      asset = [
        'self.MineCordShellRelease = ' + JSON.stringify({
          revision: hash(state.version), assets: Object.fromEntries(entries)
        }),
        'text/javascript'
      ];
    }
    if (pathname === '/version.js' && state.corrupt) asset = ["window.currentScriptRelease = 'MIXED';", 'text/javascript'];
    if (pathname === '/api/private') asset = ['fixture-private-response-never-cache', 'text/plain'];
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': asset[1], 'cache-control': 'no-store' }).end(asset[0]);
  });
  return { server, state, requests };
}

test('Chromium verifies update staging, active call/draft protection, and offline version coherence', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to a Chrome/Chromium executable.',
  timeout: 60000
}, async t => {
  const site = fixture();
  site.server.listen(0, '127.0.0.1');
  await once(site.server, 'listening');
  const base = `http://127.0.0.1:${site.server.address().port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-pwa-chromium-'));
  const browser = spawn(executable, [
    '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--disable-background-networking', '--no-first-run',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  browser.stderr.on('data', chunk => { errors += chunk; });
  let connection;
  t.after(async () => {
    connection?.close();
    if (browser.exitCode == null) {
      browser.kill();
      await Promise.race([once(browser, 'exit'), wait(2000)]);
    }
    await new Promise(resolve => site.server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  });
  const browserUrl = await poll(() => errors.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1],
    'Chromium did not start the DevTools endpoint');
  connection = await cdp(browserUrl);
  async function tab() {
    const { targetId } = await connection.command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await connection.command('Target.attachToTarget', { targetId, flatten: true });
    const command = (name, args) => connection.command(name, args, sessionId);
    await command('Network.enable');
    await command('Network.setCacheDisabled', { cacheDisabled: true });
    return {
      command,
      navigate: suffix => command('Page.navigate', { url: base + suffix }),
      close: () => connection.command('Target.closeTarget', { targetId }),
      async js(expression) {
        const r = await command('Runtime.evaluate', {
          expression, awaitPromise: true, returnByValue: true, userGesture: true
        });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      }
    };
  }
  const page = await tab();
  await page.command('Network.setCookie', {
    url: base, name: 'mc_preview_cookie_test', value: 'synthetic', httpOnly: true
  });
  await page.navigate('/app');
  await poll(() => page.js('!!window.navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true)'),
    'first PWA worker did not activate');
  await page.navigate('/app?reload=A');
  await poll(() => page.js('window.currentScriptRelease === "A" && !!navigator.serviceWorker.controller'),
    'shell A did not gain control after normal navigation');
  const another = await tab();
  await another.navigate('/app?second-app=1');
  await poll(() => another.js('window.currentScriptRelease === "A"'), 'second PWA tab did not load');
  assert.ok(site.requests.filter(request => request.pathname === '/app').some(request => !request.cookie),
    'the service worker should stage anonymous public app HTML');

  const check = 'navigator.serviceWorker.getRegistration().then(r => r.update()).then(() => true, () => false)';
  site.state.version = 'B';
  site.state.corrupt = true;
  const requestCount = site.requests.length;
  await page.js(check);
  await poll(() => site.requests.slice(requestCount).some(request => request.pathname === '/version.js'),
    'worker did not attempt staging the deliberately mixed shell');
  await poll(() => page.js('navigator.serviceWorker.getRegistration().then(r => !r.installing && !r.waiting)'),
    'corrupted shell should have become redundant, not waiting');
  assert.match(await page.js('fetch("/version.js").then(r => r.text())'), /'A'/);
  assert.equal(await page.js('document.querySelector(".minecord-pwa-update").hidden'), true);

  site.state.corrupt = false;
  await page.js(check);
  await poll(() => page.js('navigator.serviceWorker.getRegistration().then(r => !!r.waiting)'),
    'verified update should be waiting');
  await poll(() => page.js('document.querySelector(".minecord-pwa-update")?.hidden === false'),
    'verified staged update should display a restart prompt');
  const startUpdate = 'document.querySelector(".minecord-pwa-update .primary").click()';
  await page.js('document.querySelector("#draft").value = "draft to preserve"');
  await page.js(startUpdate);
  assert.match(await page.js('document.querySelector(".minecord-pwa-update p").textContent'), /your drafts/);
  assert.equal(await page.js('document.querySelector("#draft").value'), 'draft to preserve');
  await page.js('window.inCall = true; document.querySelector("#draft").value = ""');
  await page.js(startUpdate);
  assert.match(await page.js('document.querySelector(".minecord-pwa-update p").textContent'), /Finish your voice or video call/);
  await page.js('window.inCall = false');
  await page.js(startUpdate);
  await poll(() => page.js('document.querySelector(".minecord-pwa-update p").textContent.includes("other MineCord tabs")'),
    'another app tab must prevent activation');
  assert.equal(await another.js('window.currentScriptRelease'), 'A');
  await another.close();

  await page.js(startUpdate);
  await poll(() => page.js('document.querySelector("#release")?.textContent === "B" && window.currentScriptRelease === "B"'),
    'deliberate restart should open one consistent shell B');
  assert.equal(await page.js('fetch("/api/private").then(r => r.text())'), 'fixture-private-response-never-cache');
  const saved = await page.js('caches.keys().then(keys => Promise.all(keys.map(k => caches.open(k).then(c => c.keys().then(ks => ks.map(x => x.url)))))).then(x => x.flat())');
  assert.equal(saved.some(url => url.includes('/api/') || url.includes('?')), false);

  // A draft or call can appear after the initial restart click and before
  // activation completes. Recheck immediately before the actual reload.
  site.state.version = 'C';
  await page.js(check);
  await poll(() => page.js('document.querySelector(".minecord-pwa-update")?.hidden === false'),
    'third update should be waiting');
  await page.js(startUpdate + '; document.querySelector("#draft").value = "typed during activation"');
  await poll(() => page.js('document.querySelector(".minecord-pwa-update p").textContent.includes("your drafts")'),
    'the restart must recheck for work that started during activation');
  assert.equal(await page.js('document.querySelector("#release").textContent'), 'B');
  assert.equal(await page.js('document.querySelector("#draft").value'), 'typed during activation');
  await page.js('document.querySelector("#draft").value = ""');
  await page.js(startUpdate);
  await poll(() => page.js('document.querySelector("#release")?.textContent === "C" && window.currentScriptRelease === "C"'),
    'the restart may proceed once the late draft was deliberately cleared');

  await page.command('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });
  await page.navigate('/app?offline=1');
  await poll(() => page.js('document.querySelector("#release")?.textContent === "C" && window.currentScriptRelease === "C"'),
    'shell C should survive an offline navigation without mixing versions');
  assert.equal(await page.js('fetch("/api/private").then(() => true, () => false)'), false);
});
