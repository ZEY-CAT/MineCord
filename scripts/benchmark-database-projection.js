#!/usr/bin/env node
'use strict';

// Synthetic SQLite only. Always opens a new disposable path and never reads
// a deployed app, .env file, or user's database.
const { mkdtempSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');

const root = resolve(process.argv[2] || join(__dirname, '..'));
const users = Number(process.argv[3] || 1000);
const samples = Number(process.argv[4] || 12);
assert.ok(Number.isInteger(users) && users >= 10 && users <= 10000);
assert.ok(Number.isInteger(samples) && samples >= 5 && samples <= 50);
const directory = mkdtempSync(join(tmpdir(), 'minecord-projection-bench-'));
const timestamp = 1700000000000;
const state = { users: {}, shop: { balances: {}, inventory: {}, transactions: [] } };
for (let i = 0; i < users; i++) {
  const username = 'fixture-' + i;
  const id = 'u-' + i;
  state.users[username] = { id, username, createdAt: timestamp };
  state.shop.balances[id] = 50;
  state.shop.inventory[id] = [{ itemId: 'cosmetic-1', equipped: false, ownedAt: timestamp }];
  for (let j = 0; j < 8; j++) {
    state.shop.transactions.push({ id: 'tx-' + i + '-' + j, userId: id, itemId: 'item-' + j,
      amount: 1, kind: 'purchase', createdAt: timestamp, idempotencyKey: null });
  }
}
process.env.DATABASE_URL = join(directory, 'local.sqlite');
delete process.env.RENDER_EXTERNAL_URL;
try {
  const database = require(join(root, 'server/database'));
  for (let i = 0; i < 3; i++) database.writeState(state);
  const times = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    database.writeState(state);
    times.push(performance.now() - start);
  }
  const sql = new (require('node:sqlite').DatabaseSync)(process.env.DATABASE_URL);
  for (const [table, expected] of [['shop_wallets', users], ['shop_inventory', users], ['shop_transactions', users * 8]]) {
    assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM ' + table).get().count, expected);
  }
  sql.close();
  times.sort((a, b) => a - b);
  const ms = n => Number(n.toFixed(2));
  const center = Math.floor(samples / 2);
  console.log(JSON.stringify({ mode: 'synthetic SQLite full state write', users, commerceRows: users * 10,
    samples, medianMs: ms(samples % 2 ? times[center] : (times[center - 1] + times[center]) / 2),
    p95Ms: ms(times[Math.ceil(samples * 0.95) - 1]), minMs: ms(times[0]) }));
} finally {
  rmSync(directory, { recursive: true, force: true });
}
