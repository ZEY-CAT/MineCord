'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createClientAdapters, pending } = require('../server/minecraft-client-adapters');

test('pending partners have no runtime adapter and cannot be injected', async () => {
  assert.equal(pending.fastclient, 'awaiting-response');
  for (const id of Object.keys(pending)) {
    assert.equal(await createClientAdapters().readActivity(id, { consent: true }), null);
    assert.throws(() => createClientAdapters([{ id, edition: 'java', readActivity() {} }]), TypeError);
  }
});

test('adapters remain independently scoped and require explicit consent', async () => {
  const calls = [];
  const registry = createClientAdapters(['java', 'bedrock'].map(edition => ({
    id: 'fixture-' + edition, edition,
    readActivity: () => { calls.push(edition); return { active: true, token: 'private', address: 'private' }; }
  })));
  assert.equal(await registry.readActivity('fixture-java'), null);
  assert.equal(await registry.readActivity('fixture-java', { consent: 'true' }), null);
  assert.equal(await registry.readActivity('unknown', { consent: true }), null);
  assert.deepEqual(await registry.readActivity('fixture-bedrock', { consent: true }), { edition: 'bedrock', active: true });
  assert.deepEqual(calls, ['bedrock']);
});

test('invalid and duplicate adapter descriptors are rejected', () => {
  const fixture = { id: 'fixture', edition: 'java', readActivity() {} };
  assert.throws(() => createClientAdapters([fixture, fixture]), TypeError);
  assert.throws(() => createClientAdapters([{ ...fixture, edition: 'unknown' }]), TypeError);
  assert.throws(() => createClientAdapters([{ ...fixture, id: 'https://example.com' }]), TypeError);
});

test('adapter failures, inactive results and late results after abort are suppressed', async () => {
  const abort = new AbortController();
  const registry = createClientAdapters([
    { id: 'failure', edition: 'java', readActivity() { throw new Error('private'); } },
    { id: 'inactive', edition: 'bedrock', readActivity() { return { active: 'yes' }; } },
    { id: 'late', edition: 'bedrock', async readActivity() { await Promise.resolve(); abort.abort(); return { active: true }; } }
  ]);
  for (const id of ['failure', 'inactive', 'late']) {
    assert.equal(await registry.readActivity(id, { consent: true, signal: abort.signal }), null);
  }
});
