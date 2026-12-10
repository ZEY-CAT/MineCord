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

test('web reports and moderator controls respect capability, consent, and exact target', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  const reports = [];
  let rateLimited = true;
  let pendingReview = true;
  let stale = true;
  const reportId = '64c178a9-a024-4c9d-a7a9-7e2cbc03047e';
  const serverReportId = '64c178a9-a024-4c9d-a7a9-7e2cbc03047f';
  const unsafeText = '<img src=x onerror=window.__bad=1>';
  const reviewRequests = [];
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/api/moderation/reports' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      reports.push(JSON.parse(body));
      const response = rateLimited ? [429, { error: 'Too many reports' }]
        : [201, { reportId: 'test-report', status: 'pending' }];
      return res.writeHead(response[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(response[1]));
    }
    if (pathname === '/api/moderation/reports' && req.method === 'GET') {
      const reports = pendingReview ? [
        { reportId, kind: 'group', subjectId: 'person-1', reason: 'spam', messageText: unsafeText, description: null, canRemove: true }
      ] : [{
        reportId: serverReportId, kind: 'server', serverId: 'server-second',
        reason: 'threat', subjectId: 'unused-account', messageText: 'unused message',
        canRemove: true
      }];
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ reports }));
    }
    if (pathname === '/api/moderation/reports/' + reportId + '/resolve' && req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { decision } = JSON.parse(raw);
      reviewRequests.push({ decision });
      if (stale) return res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'message_changed' }));
      pendingReview = false;
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ reportId, status: decision }));
    }
    if (pathname.startsWith('/api/')) return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{}');
    const filename = path.resolve(staticDir, pathname === '/app' ? 'index.html' : pathname === '/moderation' ? 'moderation-review.html' : pathname.slice(1));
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
  await until(() => js("document.readyState === 'complete' && !!document.getElementById('messageReportForm')"), 'Actual app failed to load');
  await js(`(() => {
    const viewer = { id: 'synthetic-viewer-id', username: 'synthetic_viewer' };
    ws = { readyState: WebSocket.OPEN, send() {} };
    const ready = { type: 'ready', me: viewer, servers: [], online: [], friends: [] };
    handle(ready);
    currentDM = 'synthetic_friend';
    currentGroupDm = null;
    const inbound = { id: 'dm-synthetic-incoming', from: 'synthetic_friend', to: viewer.username, text: 'fixture private text' };
    addMessage(inbound);
    if (document.querySelector('.msgReport')) throw Error('Report unexpectedly available before capability');
    handle({ ...ready, messageReporting: true });
    currentDM = 'synthetic_friend';
    currentGroupDm = null;
    document.getElementById('messages').replaceChildren();
    addMessage({ id:'dm-self', from:viewer.username, to:currentDM, text:'own' });
    addMessage({ ...inbound, id:'dm-unrelated', from:'synthetic_outsider' });
    addMessage({ ...inbound, id:'dm-wrong-recipient', to:'synthetic_outsider' });
    addMessage({ ...inbound, id:undefined });
    addMessage({ ...inbound, to:undefined });
  })()`);
  assert.equal(await js("document.querySelectorAll('.msgReport').length"), 1);
  await js("document.querySelector('.msgReport').click()");
  assert.equal(await js("document.getElementById('messageReportDialog').open"), true);
  await js("document.getElementById('messageReportCancel').click()");
  assert.deepEqual(reports, []);
  await js(`(() => {
    document.querySelector('.msgReport').click();
    document.getElementById('messageReportReason').value = 'spam';
    document.getElementById('messageReportDescription').value = ' Fixture details ';
    document.getElementById('messageReportSubmit').click();
    document.getElementById('messageReportSubmit').click();
  })()`);
  await until(() => js("document.getElementById('messageReportStatus').textContent.includes('Too many')"), 'Rate limit not surfaced');
  const captured = { kind: 'dm', scope: 'synthetic_friend', messageId: 'dm-synthetic-incoming', reason: 'spam', description: 'Fixture details' };
  assert.deepEqual(reports, [captured]);
  rateLimited = false;
  await js("document.getElementById('messageReportSubmit').click()");
  await until(() => js("document.getElementById('messageReportStatus').textContent.includes('Report received')"), 'No confirmed receipt');
  assert.deepEqual(reports, [captured, captured]);
  await js(`(() => {
    document.getElementById('messageReportCancel').click();
    currentDM = null;
    currentGroupDm = null;
    currentServer = { id:'synthetic-server' };
    currentChannel = { id:'synthetic-channel', type:'text' };
    document.getElementById('messages').replaceChildren();
    addMessage({ id:'channel-message', from:'synthetic_friend', text:'fixture channel text' });
    document.querySelector('.msgReport').click();
    document.getElementById('messageReportReason').value = 'privacy';
    document.getElementById('messageReportSubmit').click();
  })()`);
  await until(() => js("document.getElementById('messageReportStatus').textContent.includes('Report received')"), 'No channel receipt');
  assert.deepEqual(reports[2], { kind:'channel', scope:'synthetic-server:synthetic-channel',
    messageId:'channel-message', reason:'privacy', description:'' });
  await js(`(() => {
    document.getElementById('messageReportCancel').click();
    currentDM = null;
    currentGroupDm = { id:'test-group', name:'Test group' };
    renderMessages([{ id:'group-message', from:'synthetic_friend', text:'group fixture' }]);
    if (document.querySelector('.msgReport')) throw Error('Legacy ready enabled group reports');
    document.querySelector('.mc-message-profile').click();
    if ([...document.querySelectorAll('.mc-profile-actions button')].some(button => button.textContent === 'Report user'))
      throw Error('Legacy ready enabled profile reports');
    document.querySelector('.mc-profile-actions').close();
    handle({ type:'ready', me:me, servers:[], online:[], friends:[], members:{
      synthetic_friend:{ id:'friend-canonical-id', username:'synthetic_friend' }
    }, messageReporting:true, groupMessageReporting:true, userReporting:true });
    currentDM = null;
    currentGroupDm = { id:'test-group', name:'Test group' };
    renderMessages([{ id:'group-message', from:'synthetic_friend', text:'group fixture' }]);
    document.querySelector('.msgReport').click();
    document.getElementById('messageReportReason').value = 'threat';
    document.getElementById('messageReportSubmit').click();
  })()`);
  await until(() => js("document.getElementById('messageReportStatus').textContent.includes('Report received')"), 'No group receipt');
  assert.deepEqual(reports[3], { kind:'group', scope:'test-group', messageId:'group-message', reason:'threat', description:'' });
  await js(`(() => {
    document.getElementById('messageReportCancel').click();
    document.querySelector('.mc-message-profile').click();
    Array.from(document.querySelectorAll('.mc-profile-actions button')).find(button => button.textContent === 'Report user').click();
    if (document.getElementById('messageReportTitle').textContent !== 'Report user') throw Error('Incorrect consent dialog');
    document.getElementById('messageReportReason').value = 'harassment';
    document.getElementById('messageReportSubmit').click();
  })()`);
  await until(() => js("document.getElementById('messageReportStatus').textContent.includes('Report received')"), 'No profile receipt');
  assert.deepEqual(reports[4], { kind:'user', subjectId:'friend-canonical-id', reason:'harassment', description:'' });
  const deletion = await js(`(() => {
    document.getElementById('messageReportCancel').click();
    const row = () => !!document.querySelector('[data-message-id="group-message"]');
    handle({type:'message_deleted',scope:'gdm:other-group',groupId:'other-group',messageId:'group-message'});
    const otherStayed = row();
    handle({type:'message_deleted',scope:'gdm:test-group',groupId:'test-group',messageId:'group-message'});
    const groupRemoved = !row();
    currentGroupDm = null; currentDM = 'synthetic_friend'; currentServer = null; currentChannel = null;
    renderMessages([{ id:'dm-delete', from:currentDM, text:'direct fixture' }]);
    dmLastMessages[currentDM] = {id:'dm-delete'};
    handle({type:'message_deleted',scope:'dm:synthetic_friend::synthetic_viewer',peer:currentDM,messageId:'dm-delete'});
    return [otherStayed, groupRemoved, !document.querySelector('[data-message-id="dm-delete"]'), !dmLastMessages[currentDM]];
  })()`);
  assert.deepEqual(deletion, [true, true, true, true]);
  const gate = await js(`(() => {
    const viewer = me;
    const first = { id:'server-first', name:'First Realm', owner:'owner', channels:[], members:[viewer.username] };
    const second = { id:'server-second', name:'Second <img src=x>', owner:'owner', channels:[], members:[viewer.username] };
    handle({type:'ready',me:viewer,servers:[first,second],online:[],friends:[],messageReporting:true});
    selectServer(first.id);
    openServerSettings();
    const hiddenOnLegacy = !$('serverSettingsReport');
    show('serverSettingsModal',false);
    handle({type:'ready',me:viewer,servers:[first,second],online:[],friends:[],serverReporting:true});
    selectServer(first.id);
    openServerSettings();
    const stale = $('serverSettingsReport');
    selectServer(second.id);
    openServerSettings();
    stale.click();
    const ignoresOldButton = !$('messageReportDialog').open;
    $('serverSettingsReport').click();
    return [hiddenOnLegacy, ignoresOldButton, $('messageReportTitle').textContent,
      $('messageReportIdentity').textContent, $('messageReportIdentity').querySelector('img') === null,
      $('messageReportPrivacy').textContent.includes('No channel history is attached')];
  })()`);
  assert.deepEqual(gate, [true, true, 'Report server', 'Server: Second <img src=x>', true, true]);
  await js(`(() => {
    $('messageReportCancel').click();
    $('serverSettingsReport').click();
    $('messageReportReason').value = 'threat';
    $('messageReportDescription').value = ' Server concern ';
    $('messageReportSubmit').click();
  })()`);
  await until(() => js("$('messageReportStatus').textContent.includes('Report received')"), 'No server receipt');
  assert.deepEqual(reports[5], { kind:'server', scope:'server-second', reason:'threat', description:'Server concern' });
  await js(`(() => {
    $('messageReportCancel').click();
    $('serverSettingsReport').click();
    $('messageReportReason').value = 'spam';
    selectServer('server-first');
    $('messageReportSubmit').click();
    setChatTransportState('reconnecting');
  })()`);
  assert.equal(reports.length, 6);
  assert.equal(await js("!$('serverSettingsReport') && $('messageReportStatus').textContent.includes('Reopen')"), true);
  await cdp('Page.navigate', { url: base + '/moderation' });
  await until(() => js("document.getElementById('review-status')?.textContent.includes('pending reports shown')"), 'Moderator queue did not render');
  assert.equal(await js("document.querySelector('article').textContent.includes('<img src=x')"), true);
  assert.equal(await js("document.querySelector('article img') === null && window.__bad === undefined"), true);
  const openRemoval = "Array.from(document.querySelectorAll('article button')).find(button => button.textContent === 'Remove message').click()";
  await js(openRemoval);
  assert.equal(await js("document.getElementById('confirm-removal').open"), true);
  await js("document.querySelector('#confirm-removal button[value=cancel]').click()");
  assert.deepEqual(reviewRequests, []);
  await js(openRemoval);
  await js("document.querySelector('#confirm-removal button[value=remove]').click()");
  await until(() => js("document.getElementById('review-status').textContent.includes('Nothing was removed')"), 'Stale removal not surfaced');
  assert.equal(await js("document.querySelector('article') === null"), true);
  stale = false;
  await js("document.getElementById('refresh').click()");
  await until(() => js("document.getElementById('review-status').textContent.includes('pending reports shown')"), 'Queue did not refresh');
  await js(openRemoval);
  await js("document.querySelector('#confirm-removal button[value=remove]').click()");
  await until(() => js("document.getElementById('review-status').textContent.includes('Message removed')"), 'Removal receipt not rendered');
  assert.deepEqual(reviewRequests, [{ decision: 'removed' }, { decision: 'removed' }]);
  assert.deepEqual(await js(`(() => {
    const article = document.querySelector('article');
    return [article.textContent.includes('Reported server: server-second'),
      article.textContent.includes('unused account') || article.textContent.includes('unused-account') ||
      article.textContent.includes('unused message'),
      [...article.querySelectorAll('button')].map(button => button.textContent)];
  })()`), [true, false, ['Mark reviewed', 'Dismiss report']]);
});
