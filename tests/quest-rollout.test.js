'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mountQuestRollout } = require('../server/quest-rollout');

function mount(mode) {
  const get = new Set(), post = new Set();
  const app = { get: path => get.add(path), post: path => post.add(path) };
  const result = mountQuestRollout(app, {
    mode, filename: null, requireAuth() {}, originAllowed: () => true,
    canClaim: () => false, canClaimLegacy: () => false, isOwner: () => false,
  });
  return { get, post, result };
}

test('only explicit automatic mode replaces legacy reward routes', async () => {
  for (const mode of [null, '', 'legacy', 'AUTOMATIC', 'unknown']) {
    const legacy = mount(mode);
    assert.equal(legacy.result.automatic, false);
    assert.equal(legacy.get.has('/api/quests/approval-account'), true);
    assert.equal(legacy.post.has('/api/quests/claim'), true);
    assert.equal(legacy.post.has('/api/quests/evaluate'), false);
    assert.deepEqual(await legacy.result.evaluateForUser(), {
      ok: true, newRewards: [], hasNewRewards: false,
    });
  }
  const enabled = mount('automatic');
  assert.equal(enabled.result.automatic, true);
  assert.equal(enabled.get.has('/api/quests/approval-account'), false);
  assert.equal(enabled.post.has('/api/quests/evaluate'), true);
  assert.equal(enabled.post.has('/api/quests/rewards/seen'), true);
});
