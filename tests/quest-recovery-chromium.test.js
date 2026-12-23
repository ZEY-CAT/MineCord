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

test('web Quests recovers missed automatic credit once and reads durable receipt despite lost response', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  let rewardConfirmed = false;
  let rewardSeen = false;
  const writes = [];
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const json = (status, payload) => res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(payload));
    const baseQuest = {id:'fixture-friend',title:'Make a friend',description:'Fixture quest.',rewardCredits:45};
    if (pathname === '/api/quests' && req.method === 'GET') {
      return json(200,{autoClaims:true,hasNewRewards:rewardConfirmed&&!rewardSeen,quests:[
        {...baseQuest,...(rewardConfirmed?{completionStatus:'rewarded',claimedReward:45,autoCredited:true,newReward:!rewardSeen}:{completionStatus:'completed'})},
        {id:'no-credits',title:'Welcome',description:'No reward.',rewardCredits:0,completionStatus:'completed'},
        {id:'winter-ended',title:'Winter closed',description:'Expired fixture.',rewardCredits:20,completionStatus:'pending',seasonEnded:true,seasonEndsAt:'2026-12-20T00:00:00.000Z'},
        {id:'winter-open',title:'Winter open',description:'Open fixture.',rewardCredits:20,completionStatus:'pending',seasonEnded:false,seasonStarted:true,seasonEndsAt:'2027-01-07T00:00:00.000Z'},
        {id:'winter-upcoming',title:'Winter upcoming',description:'Upcoming fixture.',rewardCredits:20,completionStatus:'pending',seasonEnded:false,seasonStarted:false,seasonStartsAt:'2027-01-10T00:00:00.000Z',seasonEndsAt:'2027-01-20T00:00:00.000Z'}
      ]});
    }
    if (pathname.startsWith('/api/quests/') && req.method==='POST') {
      let body=''; for await (const chunk of req) body+=chunk;
      writes.push([pathname,JSON.parse(body)]);
      if(pathname==='/api/quests/evaluate') {rewardConfirmed=true;return json(503,{error:'Fixture lost response'});}
      if(pathname==='/api/quests/rewards/seen') {rewardSeen=true;return json(200,{ok:true,hasNewRewards:false});}
      return json(400,{error:'Unexpected write'});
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-report-browser-'));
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
  await until(() => js("document.readyState === 'complete' && !!document.getElementById('minecordQuestsNav')"), 'Actual app did not expose Quests');
  await js("window.minecordQuestSession('fixture-user')");
  await wait(250);
  assert.deepEqual(writes, [], 'background badge is read-only');
  await js("document.getElementById('minecordQuestsNav').click()");
  await until(() => js("document.querySelector('.minecordQuestList').textContent.includes('Automatically credited 45 MineCreds')"),'Missing durable receipt');
  await until(() => rewardSeen,'Seen receipt not persisted');
  assert.deepEqual(writes,[['/api/quests/evaluate',{}],['/api/quests/rewards/seen',{questIds:['fixture-friend']}]]);
  assert.equal(await js("document.querySelectorAll('.minecordQuestList article')[1].textContent.includes('Reward pending')"),false);
  assert.equal(await js("document.querySelectorAll('.minecordQuestList article')[2].textContent.includes('Season ended. No eligible completion was verified.')"),true);
  assert.equal(await js("document.querySelectorAll('.minecordQuestList article')[3].textContent.includes('Season ends')"),true);
  assert.equal(await js("document.querySelectorAll('.minecordQuestList article')[4].textContent.includes('Season starts')"),true);
  await js("document.getElementById('minecordQuests').close(); document.getElementById('minecordQuestsNav').click()");
  await until(() => js("document.querySelector('.minecordQuestList').textContent.includes('Automatically credited')"),'Could not reopen quests');
  await wait(250);
  assert.equal(writes.length,2,'No duplicate evaluation or receipt acknowledgement after reload');
  await js("window.minecordQuestSession(null)");
  assert.equal(await js("document.getElementById('minecordQuests').open"),false);
  assert.equal(await js("document.querySelector('.minecordQuestList').textContent"),'');
});
