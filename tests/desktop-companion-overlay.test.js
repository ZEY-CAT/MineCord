'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCompanionOverlay, companionBounds } = require('../desktop/companion-overlay');

function fixture({ packaged = true, serverUrl = 'https://minecord-8vg2.onrender.com', load, makeTray, readSize, saveSize, ...roaming } = {}) {
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = handler => { this.openHandler = handler; };
      this.webContents.insertCSS = async css => { this.dragStyles = css; return 'drag-style'; };
      this.webContents.removeInsertedCSS = async key => {
        assert.equal(key, 'drag-style');
        this.dragStyles = null;
      };
      windows.push(this);
    }
    destroy() { this.destroyed = true; this.emit('closed'); }
    isDestroyed() { return !!this.destroyed; }
    loadURL(url) { this.url = url; return load ? load() : Promise.resolve(); }
    showInactive() { this.shownWithoutFocus = true; this.hidden = false; }
    hide() { this.hidden = true; }
    getBounds() { return this.bounds; }
    setBounds(next) { this.bounds = next; this.positionUpdates = (this.positionUpdates || 0) + 1; }
    setIgnoreMouseEvents(value) { this.clickThrough = value; }
  }
  const mainFrame = { url: new URL('/app?test=1', serverUrl).href };
  const main = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getBounds: () => ({ x: -1000, y: 250, width: 900, height: 760 }),
    webContents: { mainFrame, session: {} }
  });
  const screen = Object.assign(new EventEmitter(), {
    workArea: { x: -1200, y: 200, width: 1200, height: 920 },
    getDisplayMatching(bounds) {
      assert.ok(bounds.width > 0);
      return { id: this.displayId, workArea: this.workArea };
    },
    displayId: 1,
    getAllDisplays() { return [{ id: this.displayId, workArea: this.workArea }]; }
  });
  return {
    windows, main, screen, event: { sender: main.webContents, senderFrame: mainFrame },
    native: createCompanionOverlay({ BrowserWindow, screen, getMainWindow: () => main, serverUrl, packaged,
      makeTray, buildMenu: template => template, readSize, saveSize, ...roaming })
  };
}

test('Electron overlay opens one passive window inside the main display, then closes cleanly', async () => {
  const { windows, main, event, native } = fixture();
  await Promise.all([native.setVisible(event, true), native.setVisible(event, true)]);
  assert.equal(windows.length, 1);
  const [window] = windows;
  assert.equal(window.url, 'https://minecord-8vg2.onrender.com/companion.html?companionOverlay=1');
  assert.equal(window.options.x, -192);
  assert.equal(window.options.y, 216);
  assert.equal(window.options.focusable, false);
  assert.equal(window.options.show, false);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.backgroundThrottling, true);
  assert.equal(window.options.webPreferences.session, main.webContents.session);
  assert.equal(window.clickThrough, true);
  assert.equal(window.shownWithoutFocus, true);
  assert.deepEqual(window.openHandler(), { action: 'deny' });
  for (const type of ['will-navigate', 'will-redirect']) {
    const block = { url: 'https://example.com', preventDefault() { this.prevented = true; } };
    window.webContents.emit(type, block);
    assert.equal(block.prevented, true);
  }
  await native.setVisible(event, false);
  assert.equal(window.isDestroyed(), true);
  await native.setVisible(event, true);
  assert.equal(windows.length, 2);
  native.close();
  assert.equal(windows[1].isDestroyed(), true);
});

test('Electron overlay refuses missing, subframe, foreign origin, non-app and invalid boolean IPC', async () => {
  const { windows, event, native } = fixture();
  await assert.rejects(native.setVisible({ sender: event.sender }, true));
  await assert.rejects(native.setVisible({ ...event, senderFrame: { url: event.senderFrame.url } }, true));
  await assert.rejects(native.setVisible({ ...event, sender: {} }, true));
  await assert.rejects(native.setVisible(event, 'true'));
  for (const options of [null, [], 'large', { size: 'XXL' }, { size: 'constructor' }, { startup: true }, { size: { width: 999 } }]) {
    await assert.rejects(native.setVisible(event, true, options), /could not verify/);
  }
  for (const url of [
    'https://example.com/app',
    'https://minecord-8vg2.onrender.com/companion.html',
    'https://abc:xyz@minecord-8vg2.onrender.com/app',
    'file:///app',
    'http://localhost:3000/app'
  ]) {
    event.senderFrame.url = url;
    await assert.rejects(native.setVisible(event, true));
  }
  assert.equal(windows.length, 0);
});

test('Electron overlay allows only bundled test origin in development and handles failure or cancellation', async () => {
  const fail = fixture({ packaged: false, serverUrl: 'http://localhost:3000', load: async () => { throw new Error('load failed'); } });
  await assert.rejects(fail.native.setVisible(fail.event, true), /could not open/);
  assert.equal(fail.windows[0].isDestroyed(), true);
  fail.event.senderFrame.url = 'http://127.0.0.1:3000/app';
  await assert.rejects(fail.native.setVisible(fail.event, true), /could not verify/);
  let loaded;
  const cancelled = fixture({ load: () => new Promise(resolve => { loaded = resolve; }) });
  const pending = cancelled.native.setVisible(cancelled.event, true);
  cancelled.native.close();
  loaded();
  await pending;
  assert.equal(cancelled.windows[0].shownWithoutFocus, undefined);
});


test('desktop placement clamps against the work area of either display, including tiny or negative displays', () => {
  assert.deepEqual(companionBounds({ x: -1920, y: -40, width: 1920, height: 1040 }, 'large'),
    { x: -256, y: -24, width: 240, height: 220 });
  assert.deepEqual(companionBounds({ x: 20, y: 40, width: 100, height: 95 }, 'small'),
    { x: 20, y: 40, width: 100, height: 95 });
});

test('Electron tray hides, restores and resizes the opt-in pet without enabling startup', async () => {
  const tray = { setContextMenu(items) { this.items = items; }, destroy() { this.destroyed = true; } };
  const saved = [];
  const { windows, event, native, main, screen } = fixture({
    makeTray: () => tray, readSize: () => 'small', saveSize: value => saved.push(value)
  });
  await native.setVisible(event, true);
  const [window] = windows;
  assert.equal(window.getBounds().width, 128);
  assert.equal(tray.items[1].submenu.find(item => item.checked).label, 'Small');
  assert.equal(tray.items[0].label, 'Hide desktop pet');
  tray.items[0].click();
  assert.equal(window.hidden, true);
  assert.equal(tray.items[0].label, 'Show desktop pet');
  tray.items[1].submenu.find(item => item.label === 'Large').click();
  assert.equal(window.getBounds().width, 240);
  assert.equal(window.hidden, true);
  assert.deepEqual(saved, ['large']);
  await native.setVisible(event, true, { size: 'medium' });
  assert.equal(window.hidden, true);
  assert.deepEqual(saved, ['large', 'medium']);
  tray.items[0].click();
  assert.equal(window.hidden, false);
  assert.equal(main.listenerCount('move'), 1);
  assert.equal(screen.listenerCount('display-metrics-changed'), 1);
  await native.setVisible(event, false);
  assert.equal(tray.destroyed, true);
  assert.equal(main.listenerCount('move'), 0);
  assert.equal(screen.listenerCount('display-metrics-changed'), 0);
});

test('display changes follow the main window and repeated identical geometry does not move the pet again', async () => {
  const { windows, event, native, main, screen } = fixture();
  await native.setVisible(event, true, { size: 'large' });
  const [window] = windows;
  screen.workArea = { x: 0, y: 40, width: 1600, height: 860 };
  main.emit('move');
  screen.emit('display-removed');
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.deepEqual(window.getBounds(), { x: 1344, y: 56, width: 240, height: 220 });
  assert.equal(window.positionUpdates, 1);
  screen.emit('display-metrics-changed');
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.equal(window.positionUpdates, 1);
  native.close();
});

test('tray failure leaves the pet visible and cleanup still works', async () => {
  const { windows, event, native } = fixture({ makeTray: () => { throw new Error('unsupported tray'); } });
  await native.setVisible(event, true);
  assert.equal(windows[0].shownWithoutFocus, true);
  native.close();
  assert.equal(windows[0].destroyed, true);
});


test('optional roaming uses one infrequent timer and never moves a hidden or reduced-motion pet', async () => {
  const tray = { setContextMenu(items) { this.items = items; }, destroy() {} };
  const timers = new Map();
  let seq = 0;
  let allowMotion = true;
  const saved = [];
  const { windows, event, native } = fixture({
    makeTray: () => tray,
    saveRoaming: value => saved.push(value),
    allowsMotion: () => allowMotion,
    schedule: (fn, delay) => { timers.set(++seq, { fn, delay }); return seq; },
    cancel: timer => timers.delete(timer)
  });
  const fire = delay => {
    assert.equal(timers.size, 1);
    const [id, job] = [...timers.entries()][0];
    assert.equal(job.delay, delay);
    timers.delete(id);
    job.fn();
  };
  await native.setVisible(event, true);
  const [window] = windows;
  const anchor = window.getBounds();
  assert.equal(tray.items[2].checked, false);
  assert.equal(timers.size, 0);
  tray.items[2].click();
  assert.deepEqual(saved, [true]);
  fire(36000);
  fire(140);
  fire(140);
  assert.equal(window.getBounds().x, anchor.x - 34);
  assert.equal(window.getBounds().y, anchor.y);
  tray.items[0].click();
  assert.equal(timers.size, 0);
  tray.items[0].click();
  allowMotion = false;
  fire(36000);
  assert.equal(timers.size, 0);
  assert.equal(window.getBounds().x, anchor.x - 34);
  tray.items[2].click();
  assert.deepEqual(window.getBounds(), anchor);
  assert.deepEqual(saved, [true,false]);
  await native.setVisible(event, false);
  assert.equal(timers.size, 0);
});


test('tray repositioning is explicit, preserves a locked pin across resize, and always restores click-through', async () => {
  const tray = { setContextMenu(items) { this.items = items; }, destroy() {} };
  const { windows, event, native, screen } = fixture({ makeTray: () => tray });
  await native.setVisible(event, true, { size: 'small' });
  const [window] = windows;
  assert.equal(tray.items[3].label, 'Reposition pet');
  assert.equal(window.clickThrough, true);
  tray.items[3].click();
  await new Promise(setImmediate);
  assert.equal(window.clickThrough, false);
  assert.match(window.dragStyles, /-webkit-app-region: drag/);
  assert.equal(tray.items[3].label, 'Lock position');
  window.setBounds({ x: -1200, y: 300, width: 128, height: 120 });
  tray.items[3].click();
  assert.equal(window.clickThrough, true);
  assert.equal(window.dragStyles, null);
  assert.equal(tray.items[4].enabled, true);
  await native.setVisible(event, true, { size: 'large' });
  assert.deepEqual(window.getBounds(), { x: -1200, y: 300, width: 240, height: 220 });
  tray.items[3].click();
  await new Promise(setImmediate);
  tray.items[0].click(); // Hide while dragging.
  assert.equal(window.clickThrough, true);
  assert.equal(window.hidden, true);
  assert.equal(window.dragStyles, null);
  assert.equal(tray.items[3].enabled, false);
  tray.items[0].click();
  screen.workArea = { x: 0, y: 20, width: 190, height: 170 };
  screen.emit('display-metrics-changed');
  await new Promise(resolve => setTimeout(resolve, 130));
  assert.deepEqual(window.getBounds(), { x: 0, y: 20, width: 190, height: 170 });
  native.close();
});

test('closing before drag styles are ready never leaves the companion interactive', async () => {
  const tray = { setContextMenu(items) { this.items = items; }, destroy() {} };
  const { windows, event, native } = fixture({ makeTray: () => tray });
  await native.setVisible(event, true);
  const [window] = windows;
  let inserted;
  window.webContents.insertCSS = () => new Promise(resolve => { inserted = resolve; });
  tray.items[3].click();
  await native.setVisible(event, false);
  inserted('drag-style');
  await new Promise(setImmediate);
  assert.equal(window.clickThrough, true);
  assert.equal(window.destroyed, true);
});
