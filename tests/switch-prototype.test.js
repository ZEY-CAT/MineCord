const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../prototypes/switch/index.html'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, '../prototypes/switch/prototype.js'), 'utf8');

function fixture({ compact = false } = {}) {
  const events = new Map();
  const frames = new Map();
  let frameId = 0;
  let calls = 0;
  let time = 0;
  let pads = [];
  let focused = true;
  const document = { activeElement: null, hidden: false, documentElement: { dataset: {} }, hasFocus: () => focused };
  const dispatch = (target, type, event = {}) => events.get(target)?.get(type)?.(event);
  const record = target => (type, callback) => {
    if (!events.has(target)) events.set(target, new Map());
    events.get(target).set(type, callback);
  };
  const node = (screen = '') => ({
    children: [],
    dataset: { screen },
    attrs: {},
    focus() {
      document.activeElement = this;
      dispatch('document', 'focusin', { target: this });
    },
    click() { this.onclick?.(); },
    contains(el) { return this.children.includes(el); },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    replaceChildren(...children) {
      this.children = children;
      this.firstElementChild = children[0];
    }
  });
  const tabs = ['Friends', 'Channels', 'Activity'].map(node);
  const items = node();
  const detail = node();
  const title = node();
  const status = node();
  const mode = node();
  mode.value = 'automatic';
  mode.addEventListener = record('layout');
  const selectors = { '#display-mode': mode, '#items': items, '#detail': detail, '#screen-title': title, '#controller-status': status };
  document.querySelectorAll = selector => selector === '[data-screen]' ? tabs : [];
  document.querySelector = selector => selectors[selector];
  document.createElement = () => node();
  document.addEventListener = record('document');
  const media = { matches: compact };
  const window = { matchMedia: () => media, addEventListener: record('window') };
  vm.runInNewContext(source, {
    document, window,
    navigator: { getGamepads() { calls++; return pads; } },
    requestAnimationFrame(cb) { frames.set(++frameId, cb); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); }
  });
  return {
    document, tabs, items, detail, status, media, mode,
    layout(value) { mode.value = value; dispatch('layout', 'change'); },
    get reads() { return calls; },
    get queuedFrames() { return frames.size; },
    setPads(value) { pads = value; },
    frame(elapsed = 16) {
      time += elapsed;
      const next = frames.entries().next().value;
      if (next) {
        frames.delete(next[0]);
        next[1](time);
      }
    },
    hide(value) {
      document.hidden = value;
      dispatch('document', 'visibilitychange');
    },
    focusWindow(value) {
      focused = value;
      dispatch('window', value ? 'focus' : 'blur');
    },
    disconnect(gamepad) { dispatch('window', 'gamepaddisconnected', { gamepad }); },
    key(key, extra = {}) {
      let prevented = false;
      dispatch('document', 'keydown', { key, preventDefault() { prevented = true; }, ...extra });
      return prevented;
    }
  };
}

function pad(index, button, id = 'standard test controller', axes = [0, 0]) {
  const pressed = Array.isArray(button) ? button : [button];
  const buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) }));
  return { index, id, buttons, connected: true, axes, mapping: 'standard' };
}

test('Switch prototype follows the visible navigation axis and returns focus to its tab', () => {
  assert.doesNotMatch(html + source, /eaglercraft/i);
  const { tabs, items, media, document, key } = fixture({ compact: true });
  tabs[0].focus();
  key('ArrowRight');
  assert.equal(document.activeElement, tabs[1]);
  key('ArrowDown');
  assert.equal(document.activeElement, items.firstElementChild);
  assert.equal(tabs[1].attrs['aria-current'], 'page');
  key('ArrowUp');
  assert.equal(document.activeElement, tabs[1]);
  media.matches = false;
  key('ArrowDown');
  assert.equal(document.activeElement, tabs[2]);
  key('ArrowRight');
  assert.equal(tabs[2].attrs['aria-current'], 'page');
  assert.equal(key('ArrowLeft', { altKey: true }), false);
  assert.equal(key('ArrowLeft', { isComposing: true }), false);
  assert.equal(document.activeElement, items.firstElementChild);
});

test('first connection, controller handoff and same-slot reconnect require a neutral sample', () => {
  const f = fixture();
  f.tabs[0].focus();
  f.frame(); // No connected pad cannot arm navigation.
  f.setPads([pad(0, 0)]);
  f.frame();
  assert.equal(f.document.activeElement, f.tabs[0]);
  assert.match(f.status.textContent, /Release/);
  f.setPads([pad(0)]);
  f.frame();
  f.setPads([pad(0, 0)]);
  f.frame();
  assert.equal(f.document.activeElement, f.items.firstElementChild);

  f.setPads([pad(1, 0)]);
  f.frame();
  assert.equal(f.detail.textContent, '');
  f.setPads([pad(1)]);
  f.frame();
  f.setPads([pad(1, 0)]);
  f.frame();
  assert.equal(f.detail.textContent, 'Alex is online.');

  const active = pad(1, 13);
  f.disconnect(active);
  f.setPads([active]);
  f.frame();
  assert.equal(f.document.activeElement, f.items.firstElementChild);
});

test('background pauses polling and resume/blur require release before focus recovery', () => {
  const f = fixture();
  f.tabs[0].focus();
  f.setPads([pad(0)]);
  f.frame();
  f.setPads([pad(0, 0)]);
  f.frame(); // Open Friends.
  f.items.children[1].focus();
  f.document.activeElement = null;
  const reads = f.reads;
  f.hide(true);
  assert.equal(f.queuedFrames, 0);
  for (let i = 0; i < 10; i++) f.frame();
  assert.equal(f.reads, reads);
  f.hide(false);
  f.focusWindow(false);
  assert.equal(f.queuedFrames, 0);
  f.focusWindow(true);
  assert.equal(f.queuedFrames, 1);
  f.frame(); // Still held: do not restore or act until after neutral.
  assert.equal(f.document.activeElement, null);
  f.setPads([pad(0)]);
  f.frame();
  f.setPads([pad(0, 0)]);
  f.frame(); // First deliberate input recovers focus only.
  assert.equal(f.document.activeElement, f.items.children[1]);
  assert.equal(f.detail.textContent, '');
  f.frame(); // Holding primary must not activate.
  assert.equal(f.detail.textContent, '');
  f.setPads([pad(0)]);
  f.frame();
  f.setPads([pad(0, 0)]);
  f.frame();
  assert.equal(f.detail.textContent, 'Sam is away.');
});

test('holding a direction repeats after a delay, without jumping after a slow frame', () => {
  const f = fixture();
  f.tabs[0].focus();
  f.setPads([pad(0)]);
  f.frame();
  f.setPads([pad(0, 13)]);
  f.frame();
  assert.equal(f.document.activeElement, f.tabs[1]);
  f.frame(349);
  assert.equal(f.document.activeElement, f.tabs[1]);
  f.frame(1);
  assert.equal(f.document.activeElement, f.tabs[2]);
  f.frame(700);
  assert.equal(f.document.activeElement, f.tabs[0]);
  f.frame(124);
  assert.equal(f.document.activeElement, f.tabs[0]);
  f.frame(1);
  assert.equal(f.document.activeElement, f.tabs[1]);
  f.setPads([pad(0)]);
  f.frame(900);
  assert.equal(f.document.activeElement, f.tabs[1]);
});

test('stick waits for a real neutral sample after reconnection and resists direction jitter', () => {
  const f = fixture({ compact: true });
  f.tabs[0].focus();
  const sample = (x, y, elapsed) => {
    f.setPads([pad(0, null, 'stick', [x, y])]);
    f.frame(elapsed);
  };
  sample(.60, 0);
  sample(.80, 0);
  assert.equal(f.document.activeElement, f.tabs[0]);
  sample(0, 0);
  sample(.80, .35);
  assert.equal(f.document.activeElement, f.tabs[1]);
  sample(.54, .75);
  assert.equal(f.document.activeElement, f.tabs[1]);
  sample(.54, .75, 350);
  assert.equal(f.document.activeElement, f.tabs[2]);
  assert.equal(f.tabs[0].attrs['aria-current'], 'page');
});

test('holding select with direction or back cannot activate after the other control releases', () => {
  const f = fixture();
  f.tabs[0].focus();
  f.setPads([pad(0)]);
  f.frame();
  for (const overlap of [13, 1]) {
    f.setPads([pad(0, [0, overlap])]);
    f.frame();
    f.setPads([pad(0, 0)]);
    f.frame(1000);
    assert.equal(f.document.activeElement, f.tabs[0]);
    f.setPads([pad(0)]);
    f.frame();
  }
  f.setPads([pad(0, 0)]);
  f.frame();
  assert.equal(f.document.activeElement, f.items.firstElementChild);
  f.frame(1000);
  assert.equal(f.detail.textContent, '');
});

test('handheld and TV preview presets change focus axes without replacing the focused element', () => {
  const view = fixture({ compact: false });
  view.tabs[0].focus();
  view.layout('handheld');
  assert.equal(view.document.documentElement.dataset.displayMode, 'handheld');
  assert.equal(view.document.activeElement, view.tabs[0]);
  view.key('ArrowRight');
  assert.equal(view.document.activeElement, view.tabs[1]);
  view.key('ArrowDown');
  assert.equal(view.document.activeElement, view.items.firstElementChild);
  view.layout('tv');
  assert.equal(view.document.activeElement, view.items.firstElementChild);
  view.key('ArrowLeft');
  assert.equal(view.document.activeElement, view.tabs[1]);
  view.key('ArrowDown');
  assert.equal(view.document.activeElement, view.tabs[2]);
  view.layout('unknown');
  assert.equal(view.document.documentElement.dataset.displayMode, 'automatic');
  view.media.matches = true;
  view.key('ArrowLeft');
  assert.equal(view.document.activeElement, view.tabs[1]);
  assert.equal(view.key('ArrowUp', { target: view.mode }), false);
});

test('controller reads fixture channel messages, bounds the cursor, and returns focus to the same channel', () => {
  const f = fixture();
  f.tabs[1].click();
  const row = f.items.children[1];
  row.focus();
  const input = button => { f.setPads([pad(0)]); f.frame(); f.setPads([pad(0, button)]); f.frame(); };
  input(0);
  assert.equal(f.document.activeElement, f.detail);
  assert.equal(f.detail.attrs.tabindex, '0');
  assert.match(f.detail.textContent, /^Message 1 of 2/);
  input(12);
  assert.match(f.detail.textContent, /^Message 1 of 2/);
  input(13);
  assert.match(f.detail.textContent, /^Message 2 of 2/);
  input(13);
  assert.match(f.detail.textContent, /^Message 2 of 2/);
  f.layout('handheld');
  assert.equal(f.document.activeElement, f.detail);
  input(1);
  assert.equal(f.document.activeElement, row);
  assert.equal(f.detail.attrs.tabindex, undefined);
  assert.equal(f.detail.textContent, '');
});
