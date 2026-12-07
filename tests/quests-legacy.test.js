'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createQuestsHandler, publicQuests } = require('../server/quests-legacy');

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

test('an owner approves by stable account ID and a reward is credited at most once', async t => {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-quest-claim-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const filename = path.join(fixture, 'private.json');
  const owner = { id: 'usr-owner-10000000', username: 'Owner' };
  const approved = { id: 'usr-eligible-20000000', username: 'Eligible' };
  const other = { id: 'usr-other-30000000', username: 'Other' };
  const data = { users: { Owner: owner, Eligible: approved, Other: other }, shop: { balances: {}, transactions: [] } };
  const routes = new Map();
  const app = {
    get(path, _auth, route) { routes.set('get:' + path, route); },
    post(path, _auth, route) { routes.set('post:' + path, route); }
  };
  let failSave = false;
  let persisted;
  require('../server/quests-legacy').mountQuestRoutes(app, {
    filename, logger, data, save() { if (failSave) throw new Error('fixture private error'); persisted = structuredClone(data.shop); },
    isOwner: u => u?.id === owner.id,
    canClaim: u => !!u && Object.values(data.users).includes(u),
    requireAuth() {}, originAllowed: req => req.trusted,
    createId: () => 'receipt-' + (data.shop.transactions.length + 1)
  });
  const call = (route, user, args = {}) => response((_req, res) => routes.get(route)({ minecordUser: user, trusted: true, ...args }, res));
  const claim = (user, args = {}) => call('post:/api/quests/claim', user, { body: { questId: quest.id, amount: 10000 }, ...args });

  await fs.writeFile(filename, JSON.stringify({ quests: [quest] }));
  assert.deepEqual((await call('get:/api/quests', approved)).body, { quests: [quest] });
  assert.equal((await claim(approved)).code, 403);
  assert.equal((await call('get:/api/quests', owner)).body.canFindApprovalAccount, true);
  assert.equal((await call('get:/api/quests/approval-account', other, { query: { username: 'eligible' } })).code, 403);
  assert.deepEqual((await call('get:/api/quests/approval-account', owner, { query: { username: 'eligible' } })).body,
    { username: 'Eligible', accountId: approved.id });

  const approvedClaims = [{ questId: quest.id, accountId: approved.id }];
  await fs.writeFile(filename, JSON.stringify({ quests: [quest], approvedClaims }));
  assert.equal((await call('get:/api/quests', approved)).body.quests[0].canClaim, true);
  assert.deepEqual((await call('get:/api/quests', other)).body, { quests: [quest] });
  assert.equal((await claim(other)).code, 403);
  assert.equal((await claim(approved, { trusted: false })).code, 403);
  failSave = true;
  assert.equal((await claim(approved)).code, 503);
  assert.deepEqual(data.shop, { balances: {}, transactions: [] });
  failSave = false;
  const claims = await Promise.all([claim(approved), claim(approved)]);
  assert.deepEqual(claims.map(r => r.code).sort(), [200, 201]);
  assert.equal(data.shop.balances[approved.id], quest.rewardCredits);
  assert.equal(data.shop.transactions.length, 1);
  assert.equal(data.shop.transactions[0].kind, 'quest_reward');
  assert.equal(data.shop.transactions[0].userId, approved.id);
  assert.equal(data.shop.transactions[0].itemId, 'quest:' + quest.id);
  assert.equal(data.shop.transactions[0].amount, quest.rewardCredits);

  // A restart, rename, config change, and retry do not award the difference.
  data.shop = persisted;
  delete data.users.Eligible;
  approved.username = 'Renamed';
  data.users.Renamed = approved;
  await fs.writeFile(filename, JSON.stringify({ quests: [{ ...quest, rewardCredits: 200 }] }));
  assert.deepEqual((await claim(approved)).body,
    { questId: quest.id, claimedReward: 150, balance: 150, replayed: true });
  assert.equal((await call('get:/api/quests', approved)).body.quests[0].claimedReward, 150);
  assert.equal((await claim({ ...approved, id: 'usr-newid-40000000' })).code, 403);
  assert.equal(data.shop.transactions.length, 1);

  await fs.writeFile(filename, JSON.stringify({ quests: [quest], approvedClaims: [{ questId: quest.id, accountId: 'Eligible' }] }));
  assert.deepEqual((await call('get:/api/quests', other)).body, { error: 'Quests are temporarily unavailable.' });
});
