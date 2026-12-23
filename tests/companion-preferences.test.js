'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { companionPreferenceRoutes } = require('../server/companion-preferences');
const shop = require('../server/shop');

function setup() {
  const routes = new Map();
  const app = Object.fromEntries(['get', 'patch', 'post'].map(method => [
    method, (route, auth, handle) => { routes.set(method + ':' + route, [auth, handle]); }
  ]));
  const alice = { id: 'a1', username: 'alice' };
  const bob = { id: 'b1', username: 'bob' };
  const data = { users: { alice, bob } };
  let snapshot, fail = false, count = 0, publicUpdates = 0;
  let report = 0;
  const context = {
    data, save() { if (fail) throw Error('write failed'); count++; snapshot = JSON.parse(JSON.stringify(data)); },
    requireAuth(req, res, next) {
      if (!req.minecordUser) return res.status(401).json({ error: 'login needed' });
      next();
    },
    originAllowed: req => req.allowed, companionCosmetics: shop.companionCosmetics,
    onError: () => { report++; },
    createId: prefix => prefix + (data.shop.transactions.length + 1), canUseShop: () => true,
    onCosmeticsChanged: () => { publicUpdates++; }
  };
  companionPreferenceRoutes(app, context);
  shop.shopRoutes(app, context);
  function send(method, route, user, body, details = {}) {
    let status = 200, value;
    const headers = {};
    const req = { minecordUser: user, body, allowed: details.allowed ?? true, get: header => details[header] };
    const res = {
      set(k, v) { headers[k] = v; return this; },
      status(code) { status = code; return this; },
      json(payload) { value = payload; return this; }
    };
    const [auth, handle] = routes.get(method + ':' + route);
    auth(req, res, () => handle(req, res));
    return { status, body: value, headers };
  }
  const pref = '/api/companion/preferences';
  return { data, alice, bob, send, read: user => send('get', pref, user),
    patch: (user, fields, details) => send('patch', pref, user, fields, details),
    snapshot: () => snapshot, count: () => count, reported: () => report, fail: () => { fail = true; },
    publicUpdates: () => publicUpdates };
}

test('preferences are private, authenticated, sync only by stable account and survive JSON snapshot', () => {
  const x = setup();
  assert.equal(x.read().status, 401);
  assert.equal(x.read({ id: x.alice.id, username: x.bob.username }).status, 401);
  assert.equal(x.read(x.alice).headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(x.read(x.bob).body, { preferences: null, cosmetics: { accessory: null, ownedAccessories: [] } });
  assert.equal(x.patch(x.alice, { name: 'Miney' }, { allowed: false }).status, 403);
  const first = x.patch(x.alice, { enabled: true, name: ' Misty 🐈 ', skin: 'misty', toy: 'feather', soundsEnabled: true, styleAccessory: 'flower' });
  assert.equal(first.status, 200);
  assert.equal(first.body.preferences.name, 'Misty 🐈');
  assert.equal(first.body.preferences.animationsEnabled, true);
  assert.equal(first.body.preferences.friendWavesEnabled, false);
  const next = x.patch(x.alice, { resting: true, soundsEnabled: false, friendWavesEnabled: true });
  assert.equal(next.body.preferences.toy, 'feather');
  assert.equal(next.body.preferences.resting, true);
  assert.equal(next.body.preferences.soundsEnabled, false);
  assert.equal(next.body.preferences.friendWavesEnabled, true);
  assert.deepEqual(x.snapshot().users.alice.companionPreferences, next.body.preferences);
  assert.equal(x.read(x.bob).body.preferences, null);
  x.patch(x.alice, { resting: true });
  assert.equal(x.count(), 2);
});

test('local-only fields, grant spoofing, control characters and unknown options are rejected', () => {
  const x = setup();
  for (const body of [{}, null, [], JSON.parse('{"__proto__":{"polluted":true}}'),
    { name: 'a\u202eb' }, { name: ' ' }, { name: 'a'.repeat(25) }, { overlayEnabled: true },
    { x: 200 }, { y: 200 }, { skin: 'premium-cat' }, { enabled: 1 }, { toy: 'x' },
    { userId: x.bob.id, name: 'stolen' }, { styleAccessory: 'pet-accessory-crown' }, { accessory: 'pet-accessory-bow' }]) {
    assert.equal(x.patch(x.alice, body).status, 400);
  }
  assert.equal(x.count(), 0);
});

test('conditional bootstrap and failed persistence do not overwrite another device', () => {
  const x = setup();
  const condition = { 'If-None-Match': '*' };
  assert.equal(x.patch(x.alice, { name: 'First' }, condition).status, 200);
  const rejected = x.patch(x.alice, { name: 'Second' }, condition);
  assert.equal(rejected.status, 412);
  assert.equal(rejected.body.preferences.name, 'First');
  x.fail();
  assert.equal(x.patch(x.alice, { name: 'Failed' }).status, 503);
  assert.equal(x.read(x.alice).body.preferences.name, 'First');
  assert.equal(x.patch(x.bob, { name: 'Failed' }).status, 503);
  assert.equal(x.read(x.bob).body.preferences, null);
  assert.equal(x.reported(), 2);
});

test('the Shop owns pet entitlements, enforces one active accessory and keeps it private', () => {
  const x = setup();
  const crown = 'pet-accessory-crown', bow = 'pet-accessory-bow';
  const buy = (user, itemId, idempotencyKey) => x.send('post', '/api/shop/purchase', user, { itemId, idempotencyKey });
  const equip = (user, itemId, equipped = true) => x.send('post', '/api/shop/equip', user, { itemId, equipped });
  assert.equal(equip(x.alice, crown).status, 403);
  assert.equal(buy(x.alice, crown, 'companion-crown-1').status, 201);
  assert.equal(buy(x.alice, bow, 'companion-bow-001').status, 201);
  assert.equal(equip(x.bob, crown).status, 403);
  assert.equal(equip(x.alice, crown).status, 200);
  assert.equal(x.read(x.alice).body.cosmetics.accessory, crown);
  assert.equal(equip(x.alice, bow).status, 200);
  assert.deepEqual(x.read(x.alice).body.cosmetics, { accessory: bow, ownedAccessories: [crown, bow] });
  assert.deepEqual(shop.equippedCosmetics(x.data, x.alice.id), {});
  assert.deepEqual(x.read(x.bob).body.cosmetics, { accessory: null, ownedAccessories: [] });
  assert.equal(equip(x.alice, bow, false).status, 200);
  assert.equal(x.read(x.alice).body.cosmetics.accessory, null);
  assert.equal(x.publicUpdates(), 0);
});


test('winter accessories are free private style choices, not Shop grants', () => {
  const x = setup();
  for (const accessory of ['winter-scarf', 'snowflake-charm']) {
    const result = x.patch(x.alice, { styleAccessory: accessory });
    assert.equal(result.status, 200);
    assert.equal(x.read(x.alice).body.preferences.styleAccessory, accessory);
    assert.equal(x.read(x.bob).body.preferences, null);
    assert.deepEqual(result.body.cosmetics, { accessory: null, ownedAccessories: [] });
    assert.equal(x.publicUpdates(), 0);
  }
  assert.equal(x.patch(x.alice, { styleAccessory: 'winter-scarf-premium' }).status, 400);
  assert.equal(x.patch(x.alice, { styleAccessory: 'none' }).status, 200);
  assert.equal(x.read(x.alice).body.preferences.styleAccessory, 'none');
});
