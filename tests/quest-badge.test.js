'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../public/quests.js'), 'utf8');

test('quest badge reflects verified unread rewards without stale account data or writes', async () => {
  const badges = [true, true].map(hidden => ({ hidden }));
  const labels = [];
  const pending = [];
  const window = {};
  const document = {
    readyState: 'loading',
    addEventListener() {},
    getElementById() { return null; },
    querySelectorAll() {
      return badges.map((badge, i) => ({
        querySelector() { return badge; },
        setAttribute(key, value) { if (key === 'aria-label') labels[i] = value; },
      }));
    },
  };
  const fetch = (url, options) => new Promise(resolve => pending.push({ url, options, resolve }));
  const answer = async (index, data) => {
    assert.equal(pending[index].url, '/api/quests');
    assert.equal(pending[index].options.method, undefined);
    pending[index].resolve({ ok: true, json: async () => data });
    await new Promise(resolve => setImmediate(resolve));
  };
  vm.runInNewContext(script, { window, document, fetch });
  window.minecordQuestSession('first');
  window.minecordQuestSession('current');
  await answer(0, { autoClaims: true, hasNewRewards: true });
  assert.deepEqual(badges.map(x => x.hidden), [true, true]);
  await answer(1, { canFindApprovalAccount: true });
  assert.deepEqual(badges.map(x => x.hidden), [true, true]);
  window.minecordQuestReward('first');
  assert.equal(pending.length, 2);
  window.minecordQuestReward('current');
  await answer(2, { autoClaims: true, hasNewRewards: true });
  assert.deepEqual(badges.map(x => x.hidden), [false, false]);
  assert.deepEqual(labels, ['Quests, new rewards', 'Quests, new rewards']);
  window.minecordQuestSession(null);
  assert.deepEqual(badges.map(x => x.hidden), [true, true]);
});
