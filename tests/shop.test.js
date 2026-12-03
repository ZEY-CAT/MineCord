const assert = require('node:assert/strict');
const { test } = require('node:test');
const { equippedCosmetics, hasNitro, shopRoutes } = require('../server/shop');

function fixture({ data = {}, persist = () => {} } = {}) {
  const routes = new Map();
  let writes = 0;
  const published = [];
  const app = {
    get(url, _auth, handle) { routes.set('GET ' + url, handle); },
    post(url, _auth, handle) { routes.set('POST ' + url, handle); }
  };
  shopRoutes(app, {
    data,
    save() { persist(data); writes++; },
    requireAuth() {},
    originAllowed: () => true,
    createId: () => 'transaction-' + data.shop.transactions.length,
    canUseShop: user => user.role !== 'new_member',
    hasUnlimitedCredits: user => user.role === "app_owner",
    onCosmeticsChanged: user => published.push(user.id)
  });
  return {
    data,
    writes: () => writes,
    published,
    run(method, path, minecordUser, body) {
      const res = {
        statusCode: 200,
        headers: {},
        status(code) { this.statusCode = code; return this; },
        set(key, value) { this.headers[key] = value; return this; },
        json(payload) { this.payload = payload; return this; }
      };
      routes.get(method + ' /api/shop' + path)({ minecordUser, body }, res);
      return res;
    }
  };
}

test('pending onboarding can browse without granting credits or mutating the shop', () => {
  const f = fixture();
  const newMember = { id: 'member1', role: 'new_member' };
  const response = f.run('GET', '', newMember);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.payload.canPurchase, false);
  assert.equal(response.payload.balance, 0);
  assert.equal(f.writes(), 0);
  assert.equal(f.run('POST', '/purchase', newMember, { itemId: 'demo-decoration-aurora', idempotencyKey: 'test-key-12345678' }).statusCode, 403);
  assert.equal(f.run('POST', '/equip', newMember, { itemId: 'demo-decoration-aurora', equipped: true }).statusCode, 403);
});

test('first direct purchase grants once and replay returns authoritative inventory and balance', () => {
  const f = fixture();
  const member = { id: 'member1', role: 'member' };
  const selection = { itemId: 'demo-decoration-aurora', idempotencyKey: 'test-key-12345678' };
  const first = f.run('POST', '/purchase', member, selection);
  assert.equal(first.statusCode, 201);
  assert.equal(first.payload.balance, 820);
  assert.equal(first.payload.inventory[0].item.name, 'Aurora Frame');
  assert.equal(f.writes(), 1);
  const equipped = f.run('POST', '/equip', member, { itemId: selection.itemId, equipped: true });
  assert.equal(equipped.statusCode, 200);
  assert.equal(equipped.payload.inventory[0].equipped, true);
  assert.equal(equipped.payload.inventory[0].item.name, 'Aurora Frame');
  const retry = f.run('POST', '/purchase', member, selection);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.payload.replayed, true);
  assert.equal(retry.payload.balance, 820);
  assert.equal(retry.payload.inventory[0].equipped, true);
  assert.equal(f.run('GET', '', member).payload.canPurchase, true);
  assert.deepEqual(f.data.shop.transactions.map(row => row.kind), ['demo_grant', 'purchase']);
  assert.equal(f.writes(), 2);
});

test('MineCreds retains the existing wallet and only shared equipped cosmetic slots are exposed', () => {
  const f = fixture();
  const member = { id: 'member1', role: 'member' };
  const initial = f.run('GET', '', member).payload;
  assert.equal(initial.currency.name, 'MineCreds');
  assert.equal(initial.currency.id, 'demo_credits');
  assert.equal(initial.balance, 1000);
  const load = f.run('GET', '', member).payload;
  assert.equal(load.balance, 1000);
  for (const [suffix, id] of [
    ['aurora', 'demo-decoration-aurora'],
    ['ember', 'demo-decoration-ember'],
    ['badge', 'demo-badge-stargazer'],
    ['theme', 'demo-theme-forest']
  ]) {
    assert.equal(f.run('POST', '/purchase', member, { itemId: id, idempotencyKey: 'test-effect-key-' + suffix }).statusCode, 201);
  }
  for (const itemId of [
    'demo-decoration-aurora', 'demo-decoration-ember', 'demo-badge-stargazer', 'demo-theme-forest'
  ]) assert.equal(f.run('POST', '/equip', member, { itemId, equipped: true }).statusCode, 200);
  const themeResult = f.run('POST', '/equip', member, { itemId: 'demo-theme-forest', equipped: false }).payload;
  assert.deepEqual(themeResult.cosmetics, {
    decoration: 'demo-decoration-ember', badge: 'demo-badge-stargazer'
  });
  assert.equal(themeResult.inventory.find(item => item.itemId === 'demo-decoration-aurora').equipped, false);
  assert.equal(themeResult.inventory.find(item => item.itemId === 'demo-decoration-ember').equipped, true);
  assert.equal(themeResult.inventory.find(item => item.itemId === 'demo-theme-forest').equipped, false);
  assert.ok(themeResult.inventory.every(item => item.item && item.ownedAt));
  assert.equal(f.published.length, 5);
  assert.equal(f.data.shop.transactions.filter(row => row.kind === 'demo_grant').length, 1);
  assert.equal(f.data.shop.balances[member.id], 300);
});

const nitro = { itemId: 'minecord-nitro', idempotencyKey: 'nitro-fixture-0001' };
const nitroBuyer = { id: 'member1', username: 'buyer', role: 'member' };
function fundNitroBuyer(f, amount) {
  f.run('GET', '', nitroBuyer);
  f.data.shop.balances[nitroBuyer.id] = amount;
}

test('Nitro requires the full 10,000 MineCreds and cannot use the unlimited owner perk', () => {
  const f = fixture();
  fundNitroBuyer(f, 9_999);
  assert.equal(f.run('POST', '/purchase', nitroBuyer, nitro).statusCode, 400);
  assert.equal(f.run('POST', '/purchase', { ...nitroBuyer, role: 'app_owner' }, nitro).statusCode, 400);
  assert.equal(f.data.shop.balances[nitroBuyer.id], 9_999);
  assert.equal(hasNitro(f.data, nitroBuyer.id), false);
  assert.deepEqual(f.data.shop.transactions.map(row => row.kind), ['demo_grant']);
  assert.equal(f.writes(), 1);
});

test('Nitro atomically debits the posted price and rebates once, surviving account rename and reload', () => {
  let persisted;
  const f = fixture({ persist: data => { persisted = JSON.stringify(data); } });
  fundNitroBuyer(f, 10_000);
  const first = f.run('POST', '/purchase', { ...nitroBuyer, role: 'app_owner' }, nitro);
  assert.equal(first.statusCode, 201);
  assert.equal(first.payload.balance, 5_000);
  assert.equal(first.payload.transaction.amount, -10_000);
  assert.equal(first.payload.rebate.amount, 5_000);
  assert.equal(first.payload.rebate.purchaseId, first.payload.transaction.id);
  assert.equal(f.writes(), 2);
  assert.deepEqual(f.published, [nitroBuyer.id]);
  assert.deepEqual(equippedCosmetics(f.data, nitroBuyer.id), { nitro: true });
  const restored = fixture({ data: JSON.parse(persisted) });
  const renamed = { ...nitroBuyer, username: 'renamed' };
  assert.equal(hasNitro(restored.data, renamed.id), true);
  assert.equal(hasNitro(restored.data, renamed.username), false);
  assert.equal(hasNitro(restored.data, '__proto__'), false);
  assert.equal(restored.run('POST', '/equip', renamed, { itemId: nitro.itemId, equipped: false }).statusCode, 400);
  const retry = restored.run('POST', '/purchase', renamed, nitro);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.payload.replayed, true);
  assert.equal(retry.payload.balance, 5_000);
  assert.deepEqual(retry.payload.rebate, first.payload.rebate);
  assert.equal(restored.run('POST', '/purchase', renamed, { ...nitro, idempotencyKey: 'nitro-fixture-0002' }).statusCode, 409);
  assert.equal(restored.writes(), 0);
  assert.equal(restored.data.shop.transactions.filter(row => row.kind === 'nitro_rebate').length, 1);
});

test('Nitro save failure rolls back the entitlement, both transactions, and confirmation key', () => {
  let fail = false;
  const f = fixture({ persist: () => { if (fail) throw Error('fixture write failure'); } });
  fundNitroBuyer(f, 11_000);
  fail = true;
  assert.equal(f.run('POST', '/purchase', nitroBuyer, nitro).statusCode, 500);
  assert.equal(f.data.shop.balances[nitroBuyer.id], 11_000);
  assert.equal(hasNitro(f.data, nitroBuyer.id), false);
  assert.deepEqual(f.data.shop.transactions.map(row => row.kind), ['demo_grant']);
  assert.equal(f.published.length, 0);
  fail = false;
  assert.equal(f.run('POST', '/purchase', nitroBuyer, nitro).statusCode, 201);
  assert.equal(f.data.shop.balances[nitroBuyer.id], 6_000);
});
