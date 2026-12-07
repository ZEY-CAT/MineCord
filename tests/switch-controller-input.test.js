const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = name => fs.readFileSync(path.join(__dirname, '../prototypes/switch', name), 'utf8');
const controllerSource = file('controller.js');
const factory = vm.runInNewContext(`${controllerSource}\ncreatePrototypeController`);
const pad = ({ index = 0, id = 'mock', buttons = [], axes = [0, 0] } = {}) => ({
  index, id, axes, connected: true, mapping: 'standard',
  buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) }))
});

test('directions repeat after a delay without replaying missed frames; actions stay edge-triggered', () => {
  const controller = factory();
  assert.equal(controller.update(pad(), 0), '');
  assert.equal(controller.update(pad({ buttons: [13] }), 10), 'down');
  assert.equal(controller.update(pad({ buttons: [13] }), 359), '');
  assert.equal(controller.update(pad({ buttons: [13] }), 360), 'down');
  assert.equal(controller.update(pad({ buttons: [13] }), 900), 'down');
  assert.equal(controller.update(pad({ buttons: [13] }), 901), '');
  assert.equal(controller.update(pad({ buttons: [13, 0] }), 902), 'select');
  assert.equal(controller.update(pad({ buttons: [13, 0] }), 2000), '');
  assert.equal(controller.update(pad({ buttons: [13, 0, 1] }), 2001), 'back');
  assert.equal(controller.update(pad({ buttons: [0] }), 2200), '');
  assert.equal(controller.update(pad(), 2201), '');
  assert.equal(controller.update(pad({ buttons: [0] }), 2202), 'select');
});

test('analog hysteresis avoids repeated edges when a stick jitters at its engage threshold', () => {
  const controller = factory();
  assert.equal(controller.update(pad({ axes: [0.5, 0] }), 0), '');
  assert.equal(controller.update(pad({ axes: [0.7, 0] }), 1), '');
  assert.equal(controller.update(pad(), 2), '');
  assert.equal(controller.update(pad({ axes: [0.7, 0] }), 3), 'right');
  assert.equal(controller.update(pad({ axes: [0.6, 0] }), 4), '');
  assert.equal(controller.update(pad({ axes: [0.66, 0] }), 5), '');
  assert.equal(controller.update(pad({ axes: [0.35, 0] }), 6), '');
  assert.equal(controller.update(pad({ axes: [0.68, 0] }), 7), 'right');
});

test('disconnect/frame gaps re-arm only after all controls are neutral', () => {
  const controller = factory();
  controller.update(pad(), 0);
  assert.equal(controller.update(pad({ buttons: [0] }), 1), 'select');
  assert.equal(controller.update(null, 2), '');
  assert.equal(controller.update(null, 3), '');
  assert.equal(controller.update(pad({ buttons: [0] }), 4), '');
  assert.equal(controller.update(pad({ buttons: [1] }), 5), '');
  assert.equal(controller.update(pad(), 6), '');
  assert.equal(controller.update(pad({ buttons: [1] }), 7), 'back');
});

test('poll keeps the active controller when another appears and ignores held actions on replacement', () => {
  const source = file('prototype.js');
  const start = source.indexOf('function signature(pad)');
  const end = source.indexOf("document.addEventListener('visibilitychange'", start);
  const document = { hidden: false, hasFocus: () => true };
  const navigator = { getGamepads: () => [] };
  const inputs = [];
  const poll = vm.runInNewContext(`let activePad = null;\n${source.slice(start, end)}\npollGamepad`, {
    document, navigator, controller: factory(), controllerStatus: {},
    move: input => inputs.push(input), requestAnimationFrame() {}
  });
  navigator.getGamepads = () => [pad({ index: 1 })];
  poll(0);
  navigator.getGamepads = () => [pad({ buttons: [0] }), pad({ index: 1 })];
  poll(1);
  assert.deepEqual(inputs, []);
  navigator.getGamepads = () => [pad({ buttons: [0] })];
  poll(2);
  assert.deepEqual(inputs, []);
  navigator.getGamepads = () => [pad()];
  poll(3);
  navigator.getGamepads = () => [pad({ buttons: [0] })];
  poll(4);
  assert.deepEqual(inputs, ['select']);
  document.hidden = true;
  poll(5);
  document.hidden = false;
  poll(6);
  assert.deepEqual(inputs, ['select']);
});
