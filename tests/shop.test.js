const assert = require('node:assert/strict');
const { test } = require('node:test');
const { shopRoutes } = require('../server/shop');

function fixture() {
  const routes = new Map();
  const data = {};
  let writes = 0;
  const app = {
    get(url, _auth, handle) { routes.set('GET ' + url, handle); },
    post(url, _auth, handle) { routes.set('POST ' + url, handle); }
  };
  shopRoutes(app, {
    data,
    save() { writes++; },
    requireAuth() {},
    originAllowed: () => true,
    createId: () => 'transaction-' + data.shop.transactions.length,
    canUseShop: user => user.role !== 'new_member'
  });
  return {
    data,
    writes: () => writes,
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
