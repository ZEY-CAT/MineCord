const {test} = require('node:test');
const assert = require('node:assert/strict');
const {catalog, windowsDesktop, load, save} = require('../public/registered-games');
const storage = () => {
  const m = new Map();
  return () => ({ getItem: key => m.get(key), setItem: (key, value) => m.set(key, value) });
};
test('all registered games are local, off by default, allowlisted, and account scoped', () => {
  const local = storage();
  assert.equal(Object.keys(catalog).length, 7);
  assert.deepEqual(load(local, 'accountA'), []);
  assert(save(local, 'accountA', ['roblox','among-us','roblox','C:\\Windows\\game.exe','anything']));
  assert.deepEqual(load(local, 'accountA'), ['roblox','among-us']);
  assert.deepEqual(load(local, 'accountB'), []);
  assert.deepEqual(load(storage(), 'accountA'), []);
  assert(!save(local, 'bad id', ['roblox']));
  assert.deepEqual(load(local, 'bad id'), []);
});
test('invalid or unavailable local storage does not enable detection', () => {
  const blocked = () => { throw Error('Blocked'); };
  assert.deepEqual(load(blocked, 'accountA'), []);
  assert(!save(blocked, 'accountA', ['roblox']));
  assert.deepEqual(load(() => ({getItem:()=>'{"roblox":true}'}), 'accountA'), []);
});
test('only a Windows Tauri desktop exposes local detection options', () => {
  const tauri = {core:{invoke:()=>{}}};
  assert(windowsDesktop({__TAURI__:tauri,navigator:{platform:'Win32'}}));
  assert(!windowsDesktop({navigator:{platform:'Win32'}}));
  assert(!windowsDesktop({__TAURI__:tauri,navigator:{platform:'iPhone'}}));
  assert(!windowsDesktop({__TAURI__:tauri,navigator:{platform:'MacIntel'}}));
});
