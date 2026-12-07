'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
const script = fs.readFileSync(require.resolve('../public/app-performance.js'), 'utf8');
const css = fs.readFileSync(require.resolve('../public/app-performance.css'), 'utf8');
const sw = fs.readFileSync(require.resolve('../public/sw.js'), 'utf8');
const key = 'minecord.web.performance.v1';

function options(saved = null, { reduced = false, blocked = false, mount = true } = {}) {
  const dataset = {};
  const listeners = {};
  const controls = Object.fromEntries(['Mode', 'Motion', 'Detail', 'System'].map(name => [
    '#mcPerformance' + name,
    { addEventListener(event, callback) { listeners[name + event] = callback; } },
  ]));
  const system = {
    matches: reduced,
    addEventListener(event, callback) { listeners['system' + event] = callback; },
  };
  const localStorage = {
    getItem(name) { assert.equal(name, key); if (blocked) throw new Error('blocked'); return saved; },
    setItem(name, value) { assert.equal(name, key); if (blocked) throw new Error('blocked'); saved = value; },
  };
  vm.runInNewContext(script, {
    document: {
      documentElement: { dataset },
      querySelector() { return mount ? { append() {} } : null; },
      createElement() { return { setAttribute() {}, querySelector(id) { return controls[id]; } }; },
    },
    window: {
      localStorage,
      matchMedia(query) { assert.equal(query, '(prefers-reduced-motion: reduce)'); return system; },
      addEventListener(event, fn) { listeners[event] = fn; },
    },
  });
  return {
    dataset, system, listeners, controls,
    saved: () => JSON.parse(saved),
    reload(next) { saved = JSON.stringify(next); listeners.storage({ key }); },
    select(value) { controls['#mcPerformanceMode'].value = value; listeners.Modechange(); },
    toggle(checked) { controls['#mcPerformanceMotion'].checked = checked; listeners.Motionchange(); },
  };
}

test('local visual mode and motion preference persist and sync; system motion reduction overrides Quality', () => {
  const ui = options(null);
  assert.deepEqual(ui.dataset, { mcPerformance: 'balanced', mcReducedMotion: 'false' });
  ui.select('quality');
  assert.deepEqual(ui.saved(), { mode: 'quality', reduceMotion: false });
  ui.system.matches = true;
  ui.listeners.systemchange();
  assert.equal(ui.dataset.mcReducedMotion, 'true');
  ui.toggle(false);
  assert.equal(ui.dataset.mcReducedMotion, 'true', 'the web setting cannot override the OS');
  ui.system.matches = false;
  ui.listeners.systemchange();
  assert.equal(ui.dataset.mcReducedMotion, 'false');
  ui.toggle(true);
  assert.deepEqual(ui.saved(), { mode: 'quality', reduceMotion: true });
  assert.equal(ui.dataset.mcReducedMotion, 'true');
  ui.reload({ mode: 'performance', reduceMotion: false });
  assert.deepEqual(ui.dataset, { mcPerformance: 'performance', mcReducedMotion: 'false' });
});

test('handles unavailable storage and unknown modes without blocking the UI', () => {
  const ui = options(null, { reduced: true, blocked: true });
  assert.deepEqual(ui.dataset, { mcPerformance: 'balanced', mcReducedMotion: 'true' });
  ui.select('performance');
  assert.equal(ui.dataset.mcPerformance, 'performance');
  const noSettings = options('{"mode":"__proto__","reduceMotion":"yes"}', { mount: false });
  assert.deepEqual(noSettings.dataset, { mcPerformance: 'balanced', mcReducedMotion: 'false' });
});

test('performance and motion styling is in the offline app shell', () => {
  assert.match(html, /href="\/app-performance.css"/);
  assert.match(html, /src="\/app-performance.js" defer/);
  for (const asset of ['/app-performance.css', '/app-performance.js']) assert.ok(sw.includes("'" + asset + "'"));
  assert.match(css, /data-mc-performance="performance"[^{}]*\{\s*backdrop-filter: none/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /data-mc-reduced-motion="true"/);
});

const initial = html.indexOf('function handle(m){if(m.type');
const handler = html.slice(initial, html.indexOf('function renderAll()', initial));
const renderers = html.slice(html.indexOf('function renderMessages('), html.indexOf('function createMessageRow('));
const oldRender = "renderMessages(m.messages)";
const originalRender = "$('messages').innerHTML='';m.messages.forEach(addMessage)";

function runHistory(source, frame) {
  const nodes = ['old'];
  let reads = 0, writes = 0, position = 0;
  const list = {
    set innerHTML(_) { nodes.length = 0; writes++; },
    replaceChildren(batch) { nodes.splice(0, nodes.length, ...batch.children); writes++; },
    appendChild(row) { nodes.push(row); writes++; },
    get scrollHeight() { reads++; return nodes.length * 20; },
    get scrollTop() { return position; },
    set scrollTop(value) { position = value; },
    clientHeight: 200,
  };
  const context = vm.createContext({
    me: { username: 'self' }, currentDM: 'friend', currentGroupDm: { id: 'group' },
    $(id) { assert.equal(id, 'messages'); return list; },
    document: { createDocumentFragment() {
      return { children: [], appendChild(message) { this.children.push(message); } };
    } },
    createMessageRow(message) { return message.id; },
  });
  vm.runInContext(renderers + source, context);
  context.handle(frame);
  return { reads, writes, nodes, position };
}

test('actual 500-row private and group history handlers batch rows without changing order or scroll', () => {
  // The production baseline used clear + addMessage for each DM/group row.
  const before = handler.replaceAll(oldRender + "}", originalRender + "}");
  const messages = Array.from({ length: 500 }, (_, id) => ({ id, from: 'friend' }));
  for (const frame of [
    { type: 'dm_history', username: 'friend', messages },
    { type: 'group_dm_history', group: { id: 'group' }, messages },
  ]) {
    const baseline = runHistory(before, frame);
    const batched = runHistory(handler, frame);
    assert.deepEqual(batched.nodes, baseline.nodes);
    assert.equal(batched.position, baseline.position);
    assert.equal(batched.nodes.length, 500);
    assert.deepEqual([baseline.writes, baseline.reads], [501, 1000]);
    assert.deepEqual([batched.writes, batched.reads], [1, 1]);
  }
});
