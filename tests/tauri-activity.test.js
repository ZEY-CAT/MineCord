'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const script = readFileSync(join(__dirname, '../public/tauri-activity.js'), 'utf8');
const native = readFileSync(join(__dirname, '../src-tauri/src/activity.rs'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function harness({ consent = [true], activity = { java: true, bedrock: false }, hasTauri = true,
  selected, detectRegistered = () => [], userAgent = 'Mozilla Windows NT 10.0', path = '/app', member = { id: 'one', showGameActivity: true } } = {}) {
  let now = 1000;
  let counter = 0;
  const events = new Map(), timers = new Map(), calls = [], posts = [];
  const context = {
    window: {
      __TAURI__: hasTauri ? { core: { invoke: async (cmd,args) => {
        calls.push(['invoke', cmd]);
        if(cmd==='detect_registered_games')return detectRegistered(args.games);
        return typeof activity === 'function' ? activity() : activity;
      } } } : undefined,
      minecordRegisteredGamesFor:selected,
      addEventListener(type, callback) { events.set(type, callback); }
    },
    navigator: { userAgent },
    location: { origin: 'https://minecord-8vg2.onrender.com', pathname: path },
    me: member,
    Date: { now: () => now },
    setTimeout(callback) { const id = ++counter; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
    async fetch(url, options) {
      calls.push(['fetch', url]);
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      if (url.endsWith('/settings')) {
        const enabled = consent.length > 1 ? consent.shift() : consent[0];
        return { ok: true, json: async () => ({ enabled }) };
      }
      posts.push({ ...JSON.parse(options.body), keepalive: options.keepalive });
      return { ok: true, json: async () => ({}) };
    }
  };
  vm.runInNewContext(script, context);
  await tick();
  return { calls, posts, timers, context, events, next: async elapsed => {
    now += elapsed;
    const list = [...timers.values()];
    timers.clear();
    for (const fn of list) fn();
    await tick();
  } };
}

test('no native activity on web, non-Windows, other paths, or before an opted-in account', async () => {
  for (const options of [{ hasTauri: false }, { userAgent: 'Mozilla Android' }, { path: '/companion.html' }, { member: null }, { member: { id: 'one', showGameActivity: false } }, { member: { id: 'one', showGameActivity: true, requiresGuidelines: true } }]) {
    assert.deepEqual((await harness(options)).calls, []);
  }
  const locallyDisabled = await harness({ member: { id: 'one', showGameActivity: false } });
  await locallyDisabled.next(5000);
  assert.deepEqual(locallyDisabled.calls, []);
  locallyDisabled.context.me.showGameActivity = true;
  await locallyDisabled.next(5000);
  assert.equal(locallyDisabled.posts[0].active, true);
  const x = await harness({ consent: [false] });
  assert.deepEqual(x.calls, [['fetch', '/api/activity/settings']]);
  const changed = await harness({ consent: [true, false] });
  assert.deepEqual(changed.calls, [['fetch', '/api/activity/settings'], ['invoke', 'detect_minecraft_activity'], ['fetch', '/api/activity/settings']]);
  assert.deepEqual(changed.posts, []);
});

test('reports only changed/sustained booleans and clears reported presence on exit', async () => {
  let active = true;
  const x = await harness({ activity: () => ({ java: active, bedrock: false }) });
  assert.deepEqual(x.posts, [{ game: 'java', active: true, keepalive: false }]);
  await x.next(5000);
  assert.equal(x.posts.length, 1);
  await x.next(10000);
  assert.equal(x.posts.length, 2);
  active = false;
  await x.next(5000);
  assert.deepEqual(x.posts.at(-1), { game: 'java', active: false, keepalive: false });
  active = true;
  await x.next(5000);
  x.events.get('pagehide')();
  await tick();
  assert.deepEqual(x.posts.at(-1), { game: 'java', active: false, keepalive: true });
  assert.equal(x.timers.size, 0);
});

test('ignores detector results after account switch and does not retry old builds without a command', async () => {
  let resolve;
  const x = await harness({ activity: () => new Promise(r => { resolve = r; }) });
  x.context.me = { id: 'two' };
  resolve({ java: true, bedrock: true });
  await tick();
  assert.deepEqual(x.posts, []);
  const missing = await harness({ activity: () => { throw 'Command detect_minecraft_activity not found'; } });
  assert.equal(missing.timers.size, 0);
  assert.deepEqual(missing.posts, []);
});

test('native command permits only first-party main app and returns no process metadata', () => {
  assert.match(native, /main\.label\(\) != "main"/);
  assert.match(native, /url\.path\(\) == "\/app"/);
  assert.match(native, /url\.origin\(\)\.ascii_serialization\(\) == HOSTED_ORIGIN/);
  assert.match(native, /java: bool,\s+bedrock: bool/);
  assert.match(native, /Get-Process -Name 'javaw'/);
  assert.match(native, /Get-Process -Name 'Minecraft\.Windows'/);
  assert.match(native, /child\.kill\(\)/);
  assert.doesNotMatch(native, /ExecutionPolicy|CommandLine|Get-CimInstance|Win32_Process/);
});

test('Registered Games checks only selected titles and clears on deselect without another scan',async()=>{
 let games=[];
 const probes=[];
 const h=await harness({activity:{java:false,bedrock:false},selected:id=>id==='one'?games:[],
  detectRegistered:ids=>{probes.push([...ids]);return ['roblox'];}});
 assert.deepEqual(probes,[]);
 games=['roblox'];
 await h.next(10000);
 assert.deepEqual(probes,[['roblox']]);
 assert.deepEqual(h.posts,[{game:'roblox',keepalive:false}]);
 games=[];
 await h.next(10000);
 assert.deepEqual(probes,[['roblox']]);
 assert.deepEqual(h.posts.at(-1),{game:null,keepalive:false});
});

test('an unselected detector result and an opt-out during detection never reach the server',async()=>{
 const flags={java:false,bedrock:false};
 const unexpected=await harness({activity:flags,selected:()=>['roblox'],detectRegistered:()=>['fortnite']});
 assert.deepEqual(unexpected.posts,[]);
 let release;
 const race=await harness({activity:flags,selected:()=>['roblox'],detectRegistered:()=>new Promise(r=>{release=r;})});
 race.context.me.showGameActivity=false;
 release(['roblox']);
 await tick();
 assert.deepEqual(race.posts,[]);
});
