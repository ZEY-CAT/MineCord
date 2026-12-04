'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createCompanionOverlay } = require('../desktop/companion-overlay');

function fixture({ packaged = true, serverUrl = 'https://minecord-8vg2.onrender.com', load } = {}) {
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = handler => { this.openHandler = handler; };
      windows.push(this);
    }
    destroy() { this.destroyed = true; this.emit('closed'); }
    isDestroyed() { return !!this.destroyed; }
    loadURL(url) { this.url = url; return load ? load() : Promise.resolve(); }
    showInactive() { this.shownWithoutFocus = true; }
    setIgnoreMouseEvents(value) { this.clickThrough = value; }
  }
  const mainFrame = { url: new URL('/app?test=1', serverUrl).href };
  const main = { isDestroyed: () => false, getBounds: () => ({ x: -1000, y: 250, width: 900, height: 760 }),
    webContents: { mainFrame, session: {} } };
  const screen = { getDisplayMatching(bounds) {
    assert.deepEqual(bounds, main.getBounds());
    return { workArea: { x: -1200, y: 200, width: 1200, height: 920 } };
  } };
  return { windows, main, event: { sender: main.webContents, senderFrame: mainFrame },
    native: createCompanionOverlay({ BrowserWindow, screen, getMainWindow: () => main, serverUrl, packaged }) };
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
