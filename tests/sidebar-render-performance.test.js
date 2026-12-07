'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const features = fs.readFileSync(path.join(root, 'public/features.js'), 'utf8');
const pairs = [
  ['servers', 'drawerServers'], ['channels', 'drawerChannels'],
  ['dms', 'drawerDms'], ['groupDms', 'drawerGroupDms'],
  ['friendList', 'drawerFriendList'], ['people', 'drawerPeople'],
  ['activityList', 'drawerActivityList'], ['worldsGrid', 'drawerWorldsList'],
];

function drawerFixture(source, previous = false) {
  const writes = new Map();
  const pending = new Set();
  const observers = new Map();
  const nodes = new Map();
  for (const [sourceId, targetId] of pairs) {
    for (const id of [sourceId, targetId]) {
      let markup = '';
      nodes.set(id, {
        scrollTop: 0,
        scrollLeft: 0,
        get innerHTML() { return markup; },
        set innerHTML(value) {
          markup = value;
          this.scrollTop = this.scrollLeft = 0;
          if (id === targetId) writes.set(id, (writes.get(id) || 0) + 1);
          if (observers.has(this)) pending.add(observers.get(this));
        },
      });
    }
  }
  function MutationObserver(callback) {
    this.observe = (element, options) => {
      assert.deepEqual(Object.keys(options).sort(), ['attributes', 'characterData', 'childList', 'subtree']);
      observers.set(element, callback);
    };
  }
  const snippet = source.slice(source.indexOf(previous ? 'function syncDrawers()' : 'function installDrawerMirrors()'),
    source.indexOf(previous ? 'setTimeout(syncDrawers' : '// Escape key to close game page'));
  const mirror = vm.runInNewContext(snippet + (previous ? '\nsyncDrawers' : '\ninstallDrawerMirrors'), {
    $: id => nodes.get(id),
    MutationObserver,
  });
  mirror();
  writes.clear();
  return {
    nodes,
    writes,
    flush() {
      if (previous) mirror();
      else {
        for (const callback of pending) callback();
        pending.clear();
      }
    },
  };
}

test('mobile drawers copy only changed lists, preserve scroll, and flush same-turn mutations together', () => {
  const { nodes, writes, flush } = drawerFixture(html);
  nodes.get('drawerDms').scrollTop = 123;
  nodes.get('drawerDms').scrollLeft = 31;
  nodes.get('dms').innerHTML = 'earlier edit';
  nodes.get('dms').innerHTML = 'latest chat preview';
  nodes.get('people').innerHTML = 'presence edit';
  flush();
  assert.deepEqual([...writes], [['drawerDms', 1], ['drawerPeople', 1]]);
  assert.equal(nodes.get('drawerDms').innerHTML, 'latest chat preview');
  assert.equal(nodes.get('drawerDms').scrollTop, 123);
  assert.equal(nodes.get('drawerDms').scrollLeft, 31);
  nodes.get('dms').innerHTML = 'latest chat preview';
  flush();
  assert.equal(writes.get('drawerDms'), 1);
  nodes.get('worldsGrid').innerHTML = 'world changed';
  flush();
  assert.equal(nodes.get('drawerWorldsList').innerHTML, 'world changed');
});

function peopleFixture(source, previous = false) {
  let nodesCreated = 0, writes = 0;
  class Node {
    constructor(doc) { nodesCreated++; this.ownerDocument = doc; this.nodes = []; this.dataset = {}; this.style = {}; this.title = ''; }
    get firstChild() { return this.nodes[0] || null; }
    get nextSibling() {
      const peers = this.parent?.nodes;
      return peers?.[peers.indexOf(this) + 1] || null;
    }
    remove() {
      if (this.parent) this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1);
      this.parent = null;
    }
    replaceChildren() { writes++; for (const node of [...this.nodes]) node.remove(); }
    insertBefore(node, before) {
      writes++;
      node.remove();
      const index = before ? this.nodes.indexOf(before) : this.nodes.length;
      assert.notEqual(index, -1);
      this.nodes.splice(index, 0, node);
      node.parent = this;
    }
    appendChild(node) { this.insertBefore(node, null); }
    set innerHTML(value) { this.markup = value; this.replaceChildren(); }
    get innerHTML() { return this.markup || ''; }
  }
  const doc = { createElement: () => new Node(doc) };
  const container = new Node(doc);
  const profiles = {};
  const contexts = {
    $: () => container,
    document: doc,
    online: ['self', 'first', 'second'],
    me: { username: 'self' },
    memberProfiles: profiles,
    statusFor: () => 'online',
    richPresenceLabel: (name, profile) => profile.presence || 'online',
    esc: value => value,
    presenceDot: () => '',
    identityAvatar: () => '',
    identityName: (_, name) => name,
    badge: () => '',
    cosmeticBadge: () => '',
    titleBadge: () => '',
    nitroTag: () => '',
    renderActivities: () => {},
    openDM: () => {},
  };
  const start = source.indexOf(previous ? '  renderPeople = function () {' : '  const peopleLists');
  const end = source.indexOf(previous ? '  createMessageRow = function' : '  let messageTimeFormat', start);
  const context = vm.createContext(contexts);
  vm.runInContext(source.slice(start, end), context);
  return { context, container, counters: () => ({ nodesCreated, writes }) };
}

test('retains unchanged people rows and attached profile controls when one presence changes', () => {
  const { context, container, counters } = peopleFixture(features);
  context.renderPeople();
  const old = [...container.nodes];
  const action = container.ownerDocument.createElement('button');
  old[1].appendChild(action);
  const baseline = counters();
  context.renderPeople();
  assert.deepEqual(counters(), baseline);
  context.memberProfiles.first = { presence: 'Playing Minecraft' };
  context.renderPeople();
  assert.deepEqual(container.nodes, old);
  assert.equal(old[1].nodes[1], action);
  assert.equal(old[1].title, 'Playing Minecraft');
  assert.deepEqual(counters(), { ...baseline, writes: baseline.writes + 1 });
  context.online.splice(0, 3, 'second', 'self');
  context.renderPeople();
  assert.deepEqual(container.nodes, [old[2], old[0]]);
});

function messageClock(source, previous = false) {
  const start = source.indexOf(previous ? '    const when = new Date(message.at' : '    const at = new Date(message.at');
  const end = source.indexOf('    const canDelete', start);
  const clock = vm.runInNewContext(`let messageTimeFormat; (message) => {
${source.slice(start, end)}
  return when;
}`);
  return clock;
}

test('cached message clock keeps localized output and tolerates invalid timestamps', () => {
  const now = new Date('2026-12-07T01:54:00.000Z');
  const clock = messageClock(features);
  assert.equal(clock({ at: now.toISOString() }), now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  assert.equal(clock({ at: 'not-a-time' }), 'Invalid Date');
});

// Optional before/after replay against an explicit checked-out commit.
// MINECORD_PERF_BASE=472aa319 node --test tests/sidebar-render-performance.test.js
if (process.env.MINECORD_PERF_BASE) test('report deterministic before/after DOM operation counts', t => {
  const base = process.env.MINECORD_PERF_BASE;
  assert.match(base, /^[0-9a-f]{7,40}$/);
  const git = file => execFileSync('git', ['show', base + ':' + file], { cwd: root, encoding: 'utf8' });
  function simulateDrawers(source, previous) {
    const fixture = drawerFixture(source, previous);
    for (let frame = 0; frame < 100; frame++) {
      fixture.nodes.get('dms').innerHTML = 'message ' + frame;
      if (previous) fixture.flush(); // renderDMs
      fixture.nodes.get('people').innerHTML = 'presence ' + frame;
      if (previous) fixture.flush(); // renderPeople
      fixture.flush(); // renderActivities, or the one observer checkpoint
    }
    return Array.from(fixture.writes.values()).reduce((sum, writes) => sum + writes, 0);
  }
  function simulatePeople(source, previous) {
    const fixture = peopleFixture(source, previous);
    fixture.context.online = Array.from({ length: 250 }, (_, n) => 'member' + n);
    fixture.context.renderPeople();
    const initial = fixture.counters();
    for (let index = 0; index < 100; index++) {
      fixture.context.memberProfiles.member10 = { presence: 'status ' + index };
      fixture.context.renderPeople();
    }
    const final = fixture.counters();
    return { rowsCreated: final.nodesCreated - initial.nodesCreated, domWrites: final.writes - initial.writes };
  }
  const drawersBefore = simulateDrawers(git('public/index.html'), true);
  const drawersAfter = simulateDrawers(html, false);
  const peopleBefore = simulatePeople(git('public/features.js'), true);
  const peopleAfter = simulatePeople(features, false);
  const timestamps = Array.from({ length: 1000 }, (_, index) => ({ at: Date.UTC(2026, 11, 7, 1, index) }));
  function clockBench(clock) {
    const warmup = timestamps.map(clock);
    const runs = Array.from({ length: 7 }, () => {
      const start = performance.now();
      timestamps.map(clock);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    return { result: warmup, medianMs: Number(runs[3].toFixed(2)) };
  }
  const clockBefore = clockBench(messageClock(git('public/features.js'), true));
  const clockAfter = clockBench(messageClock(features));
  assert.deepEqual(clockAfter.result, clockBefore.result);
  t.diagnostic(JSON.stringify({
    drawersBefore, drawersAfter, peopleBefore, peopleAfter,
    clockBeforeMs: clockBefore.medianMs, clockAfterMs: clockAfter.medianMs,
  }));
  assert.ok(drawersAfter < drawersBefore);
  assert.ok(peopleAfter.domWrites < peopleBefore.domWrites);
});
