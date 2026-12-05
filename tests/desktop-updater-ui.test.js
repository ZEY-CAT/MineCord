'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = readFileSync(path.resolve(__dirname, '../public/desktop-updater.js'), 'utf8');

function fixture(invoke) {
  const storage = new Map(), elements = new Map();
  function element(tag) {
    return {
      tag, events: new Map(), hidden: false, disabled: false, textContent: '',
      setAttribute() {},
      querySelector(id) {
        if (!elements.has(id)) elements.set(id, element(id));
        return elements.get(id);
      },
      addEventListener(name, handler) { this.events.set(name, handler); },
      removeAttribute(name) { delete this[name]; }
    };
  }
  let scheduled;
  const window = { __TAURI__: { core: { invoke } } };
  vm.runInNewContext(source, {
    window,
    document: { createElement: element, head: { appendChild() {} }, body: { appendChild(node) { elements.set('#' + node.id, node); } } },
    sessionStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    setTimeout(fn) { scheduled = fn; }, setInterval() {}, console
  });
  return { window, get: name => elements.get('#minecordUpdate' + name), check: scheduled };
}

test('desktop updater retries the same version after refreshing consumed native state', async () => {
  const calls = [];
  let attempts = 0;
  const ui = fixture(async command => {
    calls.push(command);
    if (command === 'updates_enabled') return true;
    if (command === 'check_update') return {version:'1.1.0'};
    if (command === 'install_update' && ++attempts === 1) throw 'Could not verify download';
  });
  await ui.check();
  const install = ui.get('Install');
  await install.events.get('click')();
  assert.equal(install.textContent, 'Retry update');
  assert.equal(install.disabled, false);
  assert.equal(ui.get('Text').textContent, 'Could not verify download');
  await ui.check(); // Scheduled checks must not visually erase the failure.
  await install.events.get('click')();
  assert.deepEqual(calls, ['updates_enabled', 'check_update', 'install_update', 'check_update', 'install_update']);
  assert.equal(install.disabled, true);
});

test('a different update requires a new approval and a missing release leaves the app installed', async () => {
  let offered = '1.1.0';
  let installs = 0;
  const ui = fixture(async command => {
    if (command === 'updates_enabled') return true;
    if (command === 'check_update') return offered ? {version:offered} : null;
    if (command === 'install_update' && ++installs === 1) throw 'Unavailable';
  });
  await ui.check();
  const install = ui.get('Install');
  await install.events.get('click')();
  offered = '';
  await install.events.get('click')();
  assert.equal(install.textContent, 'Check again');
  offered = '1.1.1';
  await install.events.get('click')();
  assert.equal(installs, 1);
  assert.equal(ui.get('Title').textContent, 'MINECORD 1.1.1 is ready');
  assert.equal(install.textContent, 'Install and restart');
  await install.events.get('click')();
  assert.equal(installs, 2);
});

test('updater renders cumulative progress safely, including unavailable sizes', () => {
  const ui = fixture(async () => null);
  ui.window.minecordUpdateProgress(200, 1000);
  assert.equal(ui.get('ProgressBar').value, 200);
  ui.window.minecordUpdateProgress(625, 1000);
  assert.equal(ui.get('ProgressBar').value, 625);
  assert.match(ui.get('Text').textContent, /62%/);
  ui.window.minecordUpdateProgress(1200, 1000);
  assert.match(ui.get('Text').textContent, /100%/);
  ui.window.minecordUpdateProgress(150, null);
  assert.equal(ui.get('ProgressBar').value, undefined);
  const rust = readFileSync(path.resolve(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  assert.match(rust, /let mut received = 0_u64;[\s\S]*received = received\.saturating_add\(chunk as u64\);[\s\S]*format!\("\{received\}, \{total\}"\)/);
});

test('the installer receives only the version that was offered when the user clicked', async () => {
  const approvals = [];
  let available = '1.1.0';
  const ui = fixture(async (command, args) => {
    if (command === 'updates_enabled') return true;
    if (command === 'check_update') return { version: available };
    if (command === 'install_update') {
      approvals.push(args.expectedVersion);
      if (args.expectedVersion !== available) throw 'The available update changed.';
    }
  });
  await ui.check();
  const install = ui.get('Install');
  available = '1.1.1'; // Model a different native pending version after the UI rendered.
  await install.events.get('click')();
  assert.deepEqual(approvals, ['1.1.0']);
  assert.equal(install.textContent, 'Retry update');
  await install.events.get('click')();
  assert.deepEqual(approvals, ['1.1.0']);
  assert.equal(ui.get('Title').textContent, 'MINECORD 1.1.1 is ready');
  await install.events.get('click')();
  assert.deepEqual(approvals, ['1.1.0', '1.1.1']);

  const rust = readFileSync(path.resolve(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  const installer = rust.slice(rust.indexOf('async fn install_update('), rust.indexOf('#[cfg_attr(mobile, tauri::mobile_entry_point)]'));
  assert.match(installer, /expected_version: Option<String>/);
  const mismatch = installer.indexOf('if current.version != version');
  assert.ok(mismatch >= 0 && mismatch < installer.indexOf('state.take()'));
  assert.match(installer.slice(mismatch, installer.indexOf('state.take()')), /return Err/);
});
