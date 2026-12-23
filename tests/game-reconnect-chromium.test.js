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

test('/app Games menu restores authoritative multiplayer snapshots after reconnect', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  const requests = [];
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    let body = '';
    if (req.method !== 'GET') for await (const chunk of req) body += chunk;
    requests.push({ url:req.url, body });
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-game-browser-'));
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
  await cdp('Emulation.setDeviceMetricsOverride', { width:1200, height:850, deviceScaleFactor:1, mobile:false });
  await cdp('Page.navigate', { url: base + '/app' });
  await until(() => js("document.readyState === 'complete' && !!document.getElementById('gamePage')"), 'Actual /app failed to load');
  await js(`(() => {
    window.syntheticMessages = [];
    ws = { readyState:WebSocket.OPEN, send(message){ window.syntheticMessages.push(message); } };
    handle({ type:'ready', me:{ id:'synthetic-game-id', username:'GameBob' }, servers:[], online:['GameAlice','GameBob'], friends:['GameAlice'] });
    releaseMineCordSessionCheck();
    show('login', false);
  })()`);
  await until(() => js("!document.querySelector('.app').inert"), 'Test sign-in did not activate app');
  const get = id => 'document.getElementById(' + JSON.stringify(id) + ')';
  async function tap(selector) {
    const { x, y } = await js(`(() => {
      const item = document.querySelector(${JSON.stringify(selector)});
      item.scrollIntoView({block:'nearest'});
      const r = item.getBoundingClientRect();
      if (!r.width || !r.height) throw new Error('Not interactable: ' + item.outerHTML);
      const hit = document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
      if (!item.contains(hit)) throw new Error('Click intercepted by '+hit?.outerHTML.slice(0,300)+' for '+item.outerHTML.slice(0,300));
      return {x:r.left + r.width / 2, y:r.top + r.height / 2};
    })()`);
    await cdp('Input.dispatchMouseEvent', { type:'mousePressed', x,y, button:'left', clickCount:1 });
    await cdp('Input.dispatchMouseEvent', { type:'mouseReleased', x,y, button:'left', clickCount:1 });
  }

  const { createGameSession, deleteGameSession, handleGameAccept } = require('../server/games-multiplayer');
  await tap('.app .mcGamesLink');
  assert.equal(await js("currentGame"), 'flappy');
  await tap('#gameTabChess');
  assert.equal(await js("currentGame"), 'chess');
  const statuses = { flappy: 'flappyInviteStatus', snake: 'snakeMatchStatus', paintball: 'paintballMatchStatus' };
  for (const [game, tab] of [['flappy','Flappy'], ['snake','Snake'], ['paintball','Paintball']]) {
    await tap('#gameTab' + tab);
    await until(() => js("currentGame === "+JSON.stringify(game)), "game tab did not switch");
    const session = createGameSession(game, 'GameAlice', 'GameBob');
    session.inviteId = 'browser-fixture-' + session.id;
    session.inviteExpires = Date.now() + 60_000;
    try {
      const context = { data: { users: { GameAlice: {}, GameBob: {} } }, users: {}, clients: new Map(), clean: value => value, isAcceptedFriend: () => true };
      handleGameAccept({ inviteId: session.inviteId }, context, 'GameBob', () => {}, () => {});
      const snapshot = { type: 'game_state', gameType: game, gameId: session.id, state:'playing', started:true, gameData: session.gameData, players: session.players };
      await js(`handleGameState(${JSON.stringify(snapshot)});window.syntheticMessages=[];handleGameTransportFrame({type:'ready'});`);
      const messages = await js("window.syntheticMessages.map(JSON.parse)");
      assert.deepEqual(messages.filter(m => m.type.endsWith('_sync')), [{type: game+'_sync', gameId:session.id}]);
      await js(`handleGameTransportFrame({type:${JSON.stringify(game+'_unavailable')},gameId:'unrelated'})`);
      assert.notEqual(await js(get(statuses[game])+'.textContent'), 'This match is no longer available.');
      await js(`handleGameState(${JSON.stringify({...snapshot,started:false,state:'finished',winner:'GameBob'})});window.syntheticMessages=[];handleGameTransportFrame({type:'ready'});`);
      assert.match(await js(get(statuses[game])+'.textContent'), /You won!|Victory!/);
      assert.equal((await js("window.syntheticMessages.map(JSON.parse)")).filter(m => m.type.endsWith('_sync')).length,0);
      await js(`handleGameState(${JSON.stringify(snapshot)});handleGameTransportFrame({type:${JSON.stringify(game+'_unavailable')},gameId:${JSON.stringify(session.id)}})`);
      assert.equal(await js(get(statuses[game])+'.textContent'), 'This match is no longer available.');
    } finally { deleteGameSession(session.id); }
  }
});
