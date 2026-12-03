'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createQuestsHandler, publicQuests } = require('../server/quests');

const quest = { id: 'starter', title: 'Build a cabin', description: 'Bring a friend.', imageUrl: 'https://images.example.com/cabin.png', rewardCredits: 150 };
const logger = { warn() {} };

async function response(handler) {
  const result = { code: 200, headers: {} };
  const res = {
    set(name, value) { result.headers[name] = value; },
    status(code) { result.code = code; return this; },
    json(body) { result.body = body; }
  };
  await handler({}, res);
  return result;
}

test('quest responses expose no draft rows, private notes or arbitrary data', () => {
  const items = publicQuests({ quests: [{ ...quest, ownerNotes: 'not for players' }, { id: 'draft', title: 'draft title', published: false }] });
  assert.deepEqual(items, [quest]);
  assert.throws(() => publicQuests({ quests: [quest, { ...quest, published: false }] }), /duplicate/);
});

test('quest config rejects unsafe image schemes, local addresses, invalid text and excess rewards', () => {
  for (const imageUrl of ['http://images.example.com/x.png', 'https://user:password@images.example.com/x.png', 'https://127.0.0.1/a.png', 'https://test.local/a.png', 'javascript:void(0)']) {
    assert.throws(() => publicQuests({ quests: [{ ...quest, imageUrl }] }));
  }
  for (const rewardCredits of [-1, 10001, 2.5, '50']) assert.throws(() => publicQuests({ quests: [{ ...quest, rewardCredits }] }), /reward/);
  assert.throws(() => publicQuests({ quests: [{ ...quest, title: ' ' }] }), /text/);
  assert.throws(() => publicQuests({ quests: Array(51).fill(quest) }), /list/);
});

test('quest handler rereads owner edits, rejects repo/public paths, and redacts bad-file errors', async t => {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-quest-test-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const repoRoot = path.join(fixture, 'project');
  const publicDir = path.join(fixture, 'separate-public');
  await Promise.all([fs.mkdir(repoRoot), fs.mkdir(publicDir)]);
  const filename = path.join(fixture, 'private-quests.json');
  const handler = createQuestsHandler({ filename, repoRoot, publicDir, logger });
  await fs.writeFile(filename, JSON.stringify({ quests: [quest] }));
  assert.deepEqual(await response(handler), { code: 200, headers: { 'Cache-Control': 'no-store' }, body: { quests: [quest] } });
  await fs.writeFile(filename, JSON.stringify({ quests: [{ ...quest, rewardCredits: 200 }] }));
  assert.equal((await response(handler)).body.quests[0].rewardCredits, 200);

  for (const requested of [path.join(repoRoot, 'tracked.json'), path.join(publicDir, 'served.json')]) {
    await fs.writeFile(requested, JSON.stringify({ quests: [quest] }));
    assert.equal((await response(createQuestsHandler({ filename: requested, repoRoot, publicDir, logger }))).code, 503);
  }
  await fs.writeFile(filename, 'invalid secret JS');
  assert.deepEqual((await response(handler)).body, { error: 'Quests are temporarily unavailable.' });
  await fs.writeFile(filename, ' '.repeat(65 * 1024));
  assert.equal((await response(handler)).code, 503);
  assert.deepEqual((await response(createQuestsHandler({ filename: '' }))).body, { quests: [] });
});
