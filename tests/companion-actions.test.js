'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../public/companion.js'), 'utf8');
const source = script.slice(script.indexOf('  function pausedByGame()'), script.indexOf('  function currentOnlineUsers()'));

function fixture({ overlayMode = false } = {}) {
  const changes = [];
  const timers = new Map();
  let sequence = 0;
  let now = 22000;
  const node = { textContent: '', classList: {
    add() { changes.push('bubble:' + node.textContent); },
    remove() {}
  } };
  const context = vm.createContext({
    preferences: { enabled: true, ambientEnabled: true, reactionsEnabled: true,
      resting: false, animationsEnabled: true, overlayEnabled: overlayMode, animation: 'idle' },
    motion: { matches: false },
    ownGameActive: false,
    overlayMode,
    menu: { hidden: true },
    document: { visibilityState: 'visible', getElementById: () => node },
    Math: { floor: Math.floor, random: () => 0 },
    Date: { now: () => now },
    setTimeout: (callback, delay) => { timers.set(++sequence, { callback, delay }); return sequence; },
    clearTimeout: id => timers.delete(id),
    channel: { postMessage: message => changes.push('channel:' + message.type) },
    CustomEvent: class {},
    window: { dispatchEvent: () => changes.push('dispatch') },
    save: () => changes.push('save')
  });
  vm.runInContext(`
    let temporaryAnimation = '', ambientTimer = 0, returnTimer = 0, bubbleTimer = 0;
    let lastReaction = -Infinity, dragged = false, peerNoticeTimer = 0;
    let pendingPeerNotices = [], overflowPeerNotices = 0;
    const seenPeerNotices = new Set();
    const reactions = {ringing:['Incoming call!']};
    const ambientMoves = ['stretch','peek'];
    function render(){ note(temporaryAnimation || (preferences.resting ? 'sleeping' : 'idle')); scheduleAmbient(); }
    ${source}
  `, vm.createContext(Object.assign(context, { note: mood => changes.push(mood) })));
  const run = value => vm.runInContext(value, context);
  const fire = delay => {
    const found = [...timers].find(([,timer]) => timer.delay === delay);
    assert.ok(found, 'expected timer at ' + delay);
    timers.delete(found[0]);
    found[1].callback();
  };
  return { context, changes, timers, run, fire, advance: ms => { now += ms; } };
}

test('ambient motion uses one quiet timer and stops when hidden, disabled, napping or reduced motion applies', () => {
  for (const condition of ['motion.matches = true', "document.visibilityState = 'hidden'",
    'preferences.ambientEnabled = false', 'preferences.resting = true', 'preferences.enabled = false',
    'preferences.animationsEnabled = false', 'preferences.pauseWhileGaming = true; ownGameActive = true', "preferences.animation = 'walking'"]) {
    const { run, timers, changes } = fixture();
    run('scheduleAmbient(); scheduleAmbient()');
    assert.equal(timers.size, 1);
    run(condition + '; scheduleAmbient()');
    assert.equal(timers.size, 0);
    assert.deepEqual(changes, []);
  }
  const { run, fire, changes, timers } = fixture({ overlayMode: true });
  run('scheduleAmbient()');
  fire(18000);
  assert.deepEqual(changes, ['stretch']);
  fire(1550);
  assert.deepEqual(changes, ['stretch','idle']);
  assert.equal(timers.size, 1);
});

test('nap preference persists, quiets reactions, and an explicit play/wake uses fixed local text', () => {
  const { run, changes } = fixture();
  run('setResting(true); react("ringing"); announce("ringing")');
  assert.deepEqual(changes, ['save','sleeping','bubble:Zzz…']);
  run('play()'); // Pet art, not the disabled Play button, wakes it.
  assert.deepEqual(changes.splice(3), ['save','happy','bubble:I’m awake!']);
  run('preferences.overlayEnabled = true; play()');
  assert.deepEqual(changes.splice(3), ['playful','bubble:Boop!','channel:companion-play']);
  run('dragged = true; play()');
  assert.equal(changes.length, 3);
});

test('activity reacts only to an allowlisted kind, when visible, with a cooldown', () => {
  const { run, changes, advance } = fixture();
  run('react("private message"); react("ringing"); react("ringing")');
  assert.deepEqual(changes, ['excited','bubble:Incoming call!']);
  advance(7000);
  run("document.visibilityState = 'hidden'; react('ringing')");
  assert.equal(changes.length, 2);
  run("document.visibilityState = 'visible'; react('ringing')");
  assert.equal(changes.length, 4);
});
