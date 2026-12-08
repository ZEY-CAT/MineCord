'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const m = require('../prototypes/console/model.js');

test('section and row focus is bounded and back restores the exact conversation', () => {
  let state = m.initialState();
  const send = (action) => { state = m.move(state, action); };
  send('left');
  assert.deepEqual(state, { tab: 0, row: 0, pane: 'tabs' });
  send('right'); send('confirm'); send('down'); send('down'); send('confirm');
  assert.deepEqual(state, { tab: 1, row: 1, pane: 'thread' });
  assert.equal(m.data[m.tabs[state.tab]][state.row].name, 'River (demo)');
  send('back'); assert.deepEqual(state, { tab: 1, row: 1, pane: 'directory' });
  send('back'); assert.equal(state.pane, 'tabs');
  send('right'); send('down');
  assert.deepEqual(state, { tab: 2, row: 0, pane: 'directory' });
});

test('controller held direction is bounded and confirm/back require a new neutral sample', () => {
  const gate = m.createInputGate({ delay: 300, step: 100 });
  assert.equal(gate.sample('confirm', 0), null);
  assert.equal(gate.sample(null, 10), null);
  assert.equal(gate.sample('right', 11), 'right');
  assert.equal(gate.sample('right', 110), null);
  assert.equal(gate.sample('right', 311), 'right');
  assert.equal(gate.sample('right', 312), null);
  assert.equal(gate.sample('confirm', 315), 'confirm');
  assert.equal(gate.sample('back', 700), null);
  gate.sample(null, 701);
  assert.equal(gate.sample('back', 702), 'back');
  gate.reset();
  assert.equal(gate.sample('confirm', 800), null);
});

test('stick drift is ignored and dominant directions and standard buttons are read', () => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  assert.equal(m.gamepadAction({ buttons, axes: [0, .99] }), null);
  assert.equal(m.gamepadAction({ mapping: 'standard', buttons, axes: [.4, .41] }), null);
  assert.equal(m.gamepadAction({ mapping: 'standard', buttons, axes: [.66, -.79] }), 'up');
  buttons[15].pressed = true;
  assert.equal(m.gamepadAction({ mapping: 'standard', buttons, axes: [0, .99] }), 'right');
  buttons[1].pressed = true;
  assert.equal(m.gamepadAction({ mapping: 'standard', buttons, axes: [0, .99] }), 'back');
});

test('entry script opens fixture messages, restores row focus, and stops background polling', () => {
  const docListeners = {}, windowListeners = {}, callbacks = new Map();
  let counter = 0;
  let hasFocus = true;
  class Element {
    constructor() { this.children = []; this.attributes = new Map(); this.handlers = {}; }
    append(...elements) { this.children.push(...elements); }
    replaceChildren(...elements) { this.children = elements; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    addEventListener(name, handler) { this.handlers[name] = handler; }
    focus() { document.activeElement = this; docListeners.focusin?.({ target: this }); }
    click() { this.handlers.click?.(); }
  }
  const nodes = Object.fromEntries(['tabs', 'directory', 'thread', 'thread-title', 'messages', 'close-thread'].map(id => [id, new Element()]));
  const document = {
    hidden: false,
    hasFocus: () => hasFocus,
    getElementById: (id) => nodes[id],
    createElement: () => new Element(),
    addEventListener: (name, handler) => { docListeners[name] = handler; },
  };
  const window = {
    MineCordConsolePreview: m,
    addEventListener: (name, handler) => { windowListeners[name] = handler; },
    requestAnimationFrame: (callback) => { callbacks.set(++counter, callback); return counter; },
    cancelAnimationFrame: (id) => { callbacks.delete(id); },
  };
  const pad = { mapping: 'standard', connected: true, index: 0, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
  const file = path.join(__dirname, '../prototypes/console/preview.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { window, document, navigator: { getGamepads: () => [pad] } });
  const tick = (time) => { const [[id, callback]] = callbacks; callbacks.delete(id); callback(time); };
  assert.equal(nodes.thread.hidden, true);
  nodes.tabs.children[0].click();
  assert.equal(document.activeElement, nodes.directory.children[0]);
  tick(0);
  pad.buttons[13].pressed = true;
  tick(20);
  assert.equal(document.activeElement, nodes.directory.children[1]);
  pad.buttons[13].pressed = false;
  pad.buttons[0].pressed = true;
  tick(35);
  assert.equal(nodes.thread.hidden, false);
  assert.equal(nodes['thread-title'].textContent, '# builds');
  assert.equal(nodes.messages.children[0].textContent, 'Demo Builder: The bridge is finished!');
  assert.equal(document.activeElement, nodes['close-thread']);
  pad.buttons[0].pressed = false;
  tick(50);
  pad.buttons[1].pressed = true;
  tick(65);
  assert.equal(nodes.thread.hidden, true);
  assert.equal(document.activeElement, nodes.directory.children[1]);
  hasFocus = false;
  windowListeners.blur();
  assert.equal(callbacks.size, 0);
  hasFocus = true;
  windowListeners.focus();
  tick(90);
  assert.equal(document.activeElement, nodes.directory.children[1]);
});
