const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');

const extensionDir = path.resolve(__dirname, '..', 'browser-extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'));
const detector = fs.readFileSync(path.join(extensionDir, 'detector.js'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(extensionDir, 'service-worker.js'), 'utf8');

function contentScriptMatches(value) {
  const url = new URL(value);
  return manifest.content_scripts[0].matches.some(pattern => {
    const match = new URL(pattern);
    if (url.origin !== match.origin) return false;
    return match.pathname.endsWith('*')
      ? url.pathname.startsWith(match.pathname.slice(0, -1))
      : url.pathname === match.pathname;
  });
}

function detect(url, hasCanvas = true) {
  const messages = [];
  const canvas = {
    width: 640,
    height: 360,
    getBoundingClientRect: () => ({ width: 640, height: 360 })
  };
  runInNewContext(detector, {
    URL,
    location: new URL(url),
    chrome: { runtime: { sendMessage: message => { messages.push(message); return Promise.resolve(); } } },
    document: {
      visibilityState: 'visible',
      documentElement: {},
      querySelectorAll: () => hasCanvas ? [canvas] : [],
      addEventListener() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    window: { addEventListener() {} },
    setInterval: () => 1,
    clearInterval() {}
  });
  return JSON.parse(JSON.stringify(messages));
}

test('Eaglercraft extension matches only the supported game page patterns', () => {
  assert.deepEqual(manifest.content_scripts[0].matches, [
    'https://eaglercraft-26-2-u1-cdn.u2471966200.workers.dev/eaglercraft-26.2-u1.html*',
    'https://eaglercraft.com/play'
  ]);
  assert.equal(contentScriptMatches('https://eaglercraft.com/play?version=26.2'), true);
  assert.equal(contentScriptMatches('https://eaglercraft.com/playground?version=26.2'), false);
  assert.equal(contentScriptMatches('https://unrelated.example/play?version=26.2'), false);
  assert.deepEqual(detect('https://eaglercraft.com/play?version=26.2'), [
    { type: 'eaglercraft-state', active: true }
  ]);
  assert.deepEqual(detect('https://eaglercraft-26-2-u1-cdn.u2471966200.workers.dev/eaglercraft-26.2-u1.html?v=u1-20260930'), [
    { type: 'eaglercraft-state', active: true }
  ]);
  assert.deepEqual(detect('https://eaglercraft.com/play?version=26.1'), []);
  assert.deepEqual(detect('https://unrelated.example/play?version=26.2'), []);
  assert.deepEqual(detect('https://eaglercraft.com/other?version=26.2'), []);
  assert.deepEqual(detect('https://eaglercraft.com/play?version=26.2', false), [
    { type: 'eaglercraft-state', active: false }
  ]);
});

test('extension popup uses the accessible responsive pairing interface and shared theme', () => {
  const popup = fs.readFileSync(path.join(extensionDir, 'popup.html'), 'utf8');
  const theme = fs.readFileSync(path.join(extensionDir, 'options.css'), 'utf8');
  const popupLogic = fs.readFileSync(path.join(extensionDir, 'popup.js'), 'utf8');
  for (const id of ['server', 'code', 'pair', 'unpair', 'status', 'options']) assert.match(popup, new RegExp(`id="${id}"`));
  assert.match(popup, /href="options\.css"/);
  assert.match(popup, /aria-live="polite"/);
  assert.match(popup, /type="url"/);
  assert.match(theme, /body\.popup/);
  assert.match(theme, /prefers-reduced-motion:\s*reduce/);
  assert.match(popupLogic, /requestOriginPermission/);
  assert.match(popupLogic, /serverOrigin/);
});

test('Eaglercraft pairing accepts only a credential-free server origin over HTTPS or local HTTP', () => {
  const start = serviceWorker.indexOf('function normalizeMinecordServerOrigin(');
  const end = serviceWorker.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, 'expected the extension pairing origin validator');
  const source = serviceWorker.slice(start, end + 2);
  const normalize = runInNewContext(`(${source})`, { URL });

  assert.equal(normalize('https://minecord.example/'), 'https://minecord.example');
  assert.equal(normalize('https://minecord.example:8443/'), 'https://minecord.example:8443');
  assert.equal(normalize('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(normalize('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
  assert.equal(normalize('https://user:secret@minecord.example/'), null);
  assert.equal(normalize('https://minecord.example/app'), null);
  assert.equal(normalize('https://minecord.example/?next=https://attacker.example'), null);
  assert.equal(normalize('http://minecord.example/'), null);
  assert.equal(normalize('file:///tmp/minecord'), null);
  assert.match(fs.readFileSync(path.join(extensionDir, 'popup.js'), 'utf8'), /url\.username \|\| url\.password/);
});

test('download archive is a valid ZIP containing the exact current extension sources', () => {
  const { createEaglercraftArchive } = require('../server/extension-archive');
  const archive = createEaglercraftArchive(extensionDir);
  const endOffset = archive.length - 22;
  assert.equal(archive.readUInt32LE(endOffset), 0x06054b50);
  const count = archive.readUInt16LE(endOffset + 10);
  const centralOffset = archive.readUInt32LE(endOffset + 16);
  const files = new Map();
  let cursor = centralOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(archive.readUInt32LE(cursor), 0x02014b50);
    assert.equal(archive.readUInt16LE(cursor + 10), 0, 'entries use standard uncompressed ZIP storage');
    const checksum = archive.readUInt32LE(cursor + 16);
    const size = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    assert.equal(archive.readUInt32LE(localOffset), 0x04034b50);
    assert.equal(archive.readUInt32LE(localOffset + 14), checksum);
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const contentOffset = localOffset + 30 + localNameLength + localExtraLength;
    const content = archive.subarray(contentOffset, contentOffset + size);
    assert.equal(content.length, size);
    assert.deepEqual(content, fs.readFileSync(path.join(extensionDir, name)), `${name} matches source`);
    files.set(name, content);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(cursor, endOffset);
  assert.ok(files.has('popup.html'));
  assert.ok(files.has('options.css'));
  assert.match(files.get('popup.html').toString('utf8'), /Private game activity sharing/);
});

test('pairing popup defaults to MineCord and accepts the exact old copied label', async () => {
  const popup = fs.readFileSync(path.join(extensionDir, 'popup.js'), 'utf8');
  const triggers = {}, requests = [], messages = [];
  const fields = Object.fromEntries(['server','code','status','pair','unpair','options'].map(id => [id, {
    value: '', dataset: {}, focus() { this.focused = true; },
    addEventListener(event, listener) { triggers[id + ':' + event] = listener; }
  }]));
  runInNewContext(popup, { URL, document: { getElementById: id => fields[id] }, chrome: {
    runtime: { sendMessage(message, done) {
      messages.push(message);
      done(message.type === 'status' ? { paired: messages.some(m => m.type === 'pair') } : { ok: true });
    } },
    permissions: { request(details, done) { requests.push(details); done(true); } }
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fields.server.value, 'https://minecord-8vg2.onrender.com');
  fields.code.value = 'Please paste a valid code';
  await triggers['pair:click']();
  assert.equal(requests.length, 0);
  assert.equal(fields.code.focused, true);
  assert.match(fields.status.textContent, /32-character/);
  const code = 'Abcdef123456789_FgHiJkLmNoPQrS-1';
  assert.equal(code.length, 32);
  fields.code.value = 'One-time code (expires in 5 minutes): ' + code;
  await triggers['pair:click']();
  assert.equal(requests[0].origins[0], 'https://minecord-8vg2.onrender.com/*');
  const pair = messages.find(m => m.type === 'pair');
  assert.equal(pair.code, code);
  assert.equal(pair.serverUrl, 'https://minecord-8vg2.onrender.com');
  assert.equal(fields.code.value, '');
  assert.match(fields.status.textContent, /^Paired\./);
});

test('a successfully redeemed code stays paired even if the first activity request fails', async () => {
  const storage = {};
  let handleMessage;
  const event = { addListener() {} };
  const hit = [];
  runInNewContext(serviceWorker, { URL, console: {error(){}}, fetch: async url => {
    hit.push(url);
    if (url.endsWith('/claim')) return { ok: true, json: async () => ({token:'test-activity-token'}) };
    throw new Error('Simulated offline heartbeat');
  }, chrome: {
    runtime: {onInstalled:event,onStartup:event,onMessage:{addListener(handler){handleMessage=handler;}}},
    alarms:{onAlarm:event}, tabs:{onRemoved:event,onUpdated:event,query:async()=>[]},
    storage:{local:{get:async()=>storage,set:async object=>Object.assign(storage,object)}}
  } });
  const response = await new Promise(resolve => handleMessage({
    type:'pair',serverUrl:'https://minecord-8vg2.onrender.com',code:'Abcdef123456789_FgHiJkLmNoPQrS-1'
  },{},resolve));
  assert.equal(response.ok,true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hit.length,2);
  const status = await new Promise(resolve=>handleMessage({type:'status'}, {}, resolve));
  assert.equal(status.paired,true);
  assert.equal('activityToken' in status,false);
});

test('MineCord Activity uses a separate read-only code and copies only the token', () => {
  const app = fs.readFileSync(path.join(extensionDir,'../public/index.html'),'utf8');
  assert.match(app,/id="pairingCodeValue" readonly/);
  assert.match(app,/id="copyPairingCode">Copy pairing code/);
  assert.match(app,/const code=field\.value;\s*try\{await navigator\.clipboard\.writeText\(code\)/);
  assert.match(app,/Code expired\. Generate a fresh one to pair\./);
});
