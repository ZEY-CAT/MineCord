'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { inspectQuestDefinitions } = require('../scripts/inspect-quest-json');

test('quest audit suggests only narrow known titles and never emits old approval records', () => {
  const result = inspectQuestDefinitions({
    approvedClaims: [{ accountId: 'secret-approval-id' }],
    quests: [
      { id:'java', title:'Link Minecraft Java', description:'Link Java.', rewardCredits:25 },
      { id:'levels', title:'Link Java and build a castle', description:'Do both.', rewardCredits:45 },
      { id:'friend', title:'Make a friend', description:'Use friends.', rewardCredits:10,
        completion:{type:'friend-accepted', startsAt:'2026-12-08T00:00:00Z'} },
      { id:'draft', published:false, ownerNote:'private draft' }
    ]
  });
  assert.equal(result[0].suggestedDetector, 'minecraft-java-linked');
  assert.equal(result[0].state, 'published-unverified');
  assert.equal(result[1].suggestedDetector, undefined);
  assert.equal(result[2].state, 'tracked');
  assert.equal(result[3].state, 'draft');
  assert.doesNotMatch(JSON.stringify(result), /secret-approval-id|private draft/);
});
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

test('official greetings award once from saved unedited messages in the verified community', async t => {
  const { mountQuestRoutes, OFFICIAL_GREETING_SCOPE } = require('../server/quests');
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-greeting-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const filename = path.join(fixture, 'private.json');
  const now = Date.now();
  const welcome = {
    id: 'welcome-fixture', title: 'Say Hi in the official MineCord server', description: 'Say hi in general.',
    rewardCredits: 50, completion: { type: 'official-server-greeting', startsAt: new Date(now - 1000).toISOString() }
  };
  assert.equal(inspectQuestDefinitions({ quests: [{ ...welcome, completion: undefined }] })[0].suggestedDetector, 'official-server-greeting');
  await fs.writeFile(filename, JSON.stringify({ quests: [welcome] }));
  const player = { id: 'player-fixture', username: 'Player' };
  const original = { from: player.username, text: 'Hello everyone!', at: now };
  const data = { users: { Player: player }, shop: { balances: {}, transactions: [] }, messages: {
    'other:general': [original],
    'minecord-official:feedback': [original],
    'dm:buddy::Player': [original],
    [OFFICIAL_GREETING_SCOPE]: [
      { ...original, from: 'Buddy' }, { ...original, text: 'this is nearby' },
      { ...original, at: now - 5000 }, { ...original, at: now + 60000 },
      { ...original, editedAt: now }
    ]
  } };
  let verified = true, saves = 0;
  const { evaluateForUser } = mountQuestRoutes({ get() {}, post() {} }, {
    filename, logger, data, canClaim: u => u === player,
    canVerifyOfficialGreeting: () => verified, save() { saves++; }, createId: () => 'greeting-receipt'
  });
  assert.deepEqual((await evaluateForUser(player)).newRewards, []);
  data.messages[OFFICIAL_GREETING_SCOPE].push(original);
  verified = false;
  assert.deepEqual((await evaluateForUser(player)).newRewards, []);
  verified = true;
  const results = await Promise.all([evaluateForUser(player), evaluateForUser(player)]);
  assert.deepEqual(results.flatMap(r => r.newRewards), [{ questId: welcome.id, claimedReward: 50 }]);
  assert.equal(data.shop.balances[player.id], 50);
  assert.equal(saves, 1);
  assert.equal(results.every(r => r.hasNewRewards), true);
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
  assert.deepEqual(await response(handler), { code: 200, headers: { 'Cache-Control': 'no-store' }, body: { quests: [{ ...quest, completionStatus: 'unsupported' }], autoClaims: true, hasNewRewards: false } });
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
  assert.deepEqual((await response(createQuestsHandler({ filename: '' }))).body, { quests: [], autoClaims: true, hasNewRewards: false });
});

test('trusted dated actions are credited automatically once, atomically, without approval keys', async t => {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-auto-quest-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const filename = path.join(fixture, 'private.json');
  const player = { id: 'usr-player-20000000', username: 'Player' };
  const buddy = { id: 'usr-buddy-30000000', username: 'Buddy' };
  const data = { users: { Player: player, Buddy: buddy }, friends: {}, shop: { balances: {}, transactions: [] } };
  const routes = new Map();
  const app = {
    get(path, _auth, route) { routes.set('get:' + path, route); },
    post(path, _auth, route) { routes.set('post:' + path, route); }
  };
  let failSave = false;
  let persisted;
  let serial = 0;
  const { evaluateForUser } = require('../server/quests').mountQuestRoutes(app, {
    filename, logger, data, save() { if (failSave) throw new Error('fixture private error'); persisted = JSON.parse(JSON.stringify(data.shop)); },
    canClaim: u => !!u && Object.values(data.users).includes(u),
    requireAuth() {}, originAllowed: req => req.trusted,
    createId: () => 'receipt-' + (++serial)
  });
  const call = (route, user, args = {}) => response((_req, res) => routes.get(route)({ minecordUser: user, trusted: true, ...args }, res));
  const get = user => call('get:/api/quests', user);
  const claim = (user, questId) => call('post:/api/quests/claim', user, { body: { questId, amount: 10000 } });
  const markSeen = (user, questIds, trusted = true) => call('post:/api/quests/rewards/seen', user, { body: { questIds }, trusted });
  const evaluate = (user, trusted = true) => call('post:/api/quests/evaluate', user, { body: { amount: 10000, verified: true }, trusted });
  const now = Date.now();
  const startsAt = new Date(now - 5000).toISOString();
  const start = type => ({ type, startsAt });
  const minecraft = { ...quest, id: 'java', completion: start('minecraft-java-linked') };
  const xbox = { ...quest, id: 'bedrock', completion: start('minecraft-bedrock-linked') };
  const friendship = { ...quest, id: 'friend', completion: start('friend-accepted') };
  const zero = { ...quest, id: 'zero', rewardCredits: 0, completion: start('friend-accepted') };
  const draft = { ...quest, id: 'draft', published: false, completion: start('friend-accepted') };
  const arbitrary = { ...quest, id: 'bad', completion: { ...start('friend-accepted'), eval: 'return true;' } };
  const invalidDate = { ...quest, id: 'date', completion: { type: 'friend-accepted', startsAt: '2026-02-31T12:00:00Z' } };
  const plain = { ...quest, id: 'freeform' };
  const config = { quests: [minecraft, xbox, friendship, zero, draft, arbitrary, invalidDate, plain],
    approvedClaims: [{ questId: 'freeform', accountId: player.id }, { broken: 'obsolete keys never parsed' }] };
  await fs.writeFile(filename, JSON.stringify(config));
  const row = (view, id) => view.body.quests.find(entry => entry.id === id);
  const initial = await get(player);
  assert.equal(initial.body.autoClaims, true);
  assert.equal(initial.body.hasNewRewards, false);
  assert.equal(row(initial, 'java').completionStatus, 'pending');
  assert.equal(row(initial, 'draft'), undefined);
  assert.equal(row(initial, 'bad').completionStatus, 'unsupported');
  assert.equal(row(initial, 'date').completionStatus, 'unsupported');
  assert.equal(row(initial, 'freeform').completionStatus, 'unsupported');
  assert.equal(row(initial, 'java').completion, undefined);
  assert.equal(initial.body.canFindApprovalAccount, undefined);
  assert.equal((await claim(player, 'freeform')).code, 403);
  assert.equal((await evaluate(player, false)).code, 403);
  assert.deepEqual((await evaluate(player)).body.newRewards, []);

  // Undated, old, future, fake, or other-account evidence cannot pay.
  data.friends['pair'] = { a: player.username, b: buddy.username, status: 'accepted' };
  player.minecraft = { source: 'minecraft-services', username: 'Real', uuid: 'a'.repeat(32), linkedAt: now - 8000 };
  buddy.minecraft = { source: 'minecraft-services', username: 'Other', uuid: 'b'.repeat(32), linkedAt: now };
  data.gameAccounts = [{ owner: player.username, edition: 'bedrock', username: 'Fake', xuid: '1'.repeat(16), linkedAt: now, rawData: '{"verified":true}' }];
  assert.deepEqual((await evaluateForUser(player)).newRewards, []);
  player.minecraft.linkedAt = now + 1e6;
  assert.deepEqual((await evaluateForUser(player)).newRewards, []);
  player.minecraft.linkedAt = now;
  data.friends.pair.acceptedAt = now;
  assert.equal(row(await get(player), 'java').completionStatus, 'completed');
  assert.equal(data.shop.transactions.length, 0, 'GET is read-only');

  failSave = true;
  assert.equal((await evaluate(player)).code, 503);
  assert.deepEqual(data.shop, { balances: {}, transactions: [] });
  failSave = false;
  const results = await Promise.all([evaluateForUser(player), evaluate(player)]);
  assert.equal(results[0].newRewards.length + results[1].body.newRewards.length, 2);
  assert.equal(data.shop.balances[player.id], 300);
  assert.equal(data.shop.transactions.length, 3, 'zero-credit completion still has a durable receipt');
  const rewarded = await get(player);
  assert.equal(row(rewarded, 'java').claimedReward, 150);
  assert.equal(row(rewarded, 'java').completionStatus, 'rewarded');
  assert.equal(row(rewarded, 'java').autoCredited, true);
  assert.equal(row(rewarded, 'zero').autoCredited, undefined);
  assert.equal(row(rewarded, 'java').newReward, true);
  assert.equal(rewarded.body.hasNewRewards, true);
  assert.equal((await get(buddy)).body.hasNewRewards, false);
  assert.equal((await markSeen(buddy, ['java'])).code, 200);
  assert.equal((await markSeen(player, ['java'], false)).code, 403);
  assert.equal((await markSeen(player, ['INVALID'])).code, 400);
  failSave = true;
  assert.equal((await markSeen(player, ['java', 'friend'])).code, 503);
  assert.equal((await get(player)).body.hasNewRewards, true);
  failSave = false;
  assert.deepEqual((await markSeen(player, ['java'])).body, { ok: true, hasNewRewards: true });
  assert.equal(row(await get(player), 'friend').newReward, true);
  assert.deepEqual((await markSeen(player, ['friend'])).body, { ok: true, hasNewRewards: false });
  assert.equal((await get(player)).body.hasNewRewards, false);

  data.shop = persisted;
  delete data.users.Player;
  player.username = 'Renamed';
  data.users.Renamed = player;
  delete data.friends.pair;
  data.gameAccounts.push({ owner: player.username, edition: 'bedrock', username: 'Fixture', xuid: '2'.repeat(16), linkedAt: now, rawData: '{"verified":true,"source":"xbox-profile"}' });
  await fs.writeFile(filename, JSON.stringify({ quests: [friendship, xbox, { ...minecraft, rewardCredits: 300 }] }));
  assert.deepEqual((await evaluateForUser(player)).newRewards, [{ questId: 'bedrock', claimedReward: 150 }]);
  assert.deepEqual((await claim(player, 'java')).body,
    { questId: 'java', claimedReward: 150, balance: 450, replayed: true });
  assert.equal(row(await get(player), 'friend').newReward, undefined);
  assert.equal(row(await get(player), 'bedrock').newReward, true);
  assert.equal((await claim({ ...player, id: 'usr-different-40000000' }, 'java')).code, 403);

  // Historic manual receipts still replay, but are not marked as automatic/new.
  data.shop.transactions.push({ kind: 'quest_reward', itemId: 'quest:freeform', userId: player.id, amount: 20 });
  await fs.writeFile(filename, JSON.stringify(config));
  assert.equal((await claim(player, 'freeform')).body.replayed, true);
  assert.equal(row(await get(player), 'freeform').completionStatus, 'rewarded');
  assert.equal(row(await get(player), 'freeform').autoCredited, undefined);
});

test('one transaction pass builds the quest list and account-scoped badge', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-quest-scan-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'quests.json');
  const quests = Array.from({ length: 50 }, (_, i) => ({ ...quest, id: 'quest-' + i }));
  await fs.writeFile(filename, JSON.stringify({ quests }));
  let transactionReads = 0;
  const transactions = Array.from({ length: 500 }, () => ({
    get kind() { transactionReads++; return 'purchase'; },
  }));
  transactions.push(
    { get kind() { transactionReads++; return 'quest_reward'; }, userId: 'another', itemId: 'quest:quest-0', automatic: true, amount: 75 },
    { get kind() { transactionReads++; return 'quest_reward'; }, userId: 'fixture', itemId: 'quest:quest-1', automatic: true, amount: 15 },
    { get kind() { transactionReads++; return 'quest_reward'; }, userId: 'fixture', itemId: 'quest:quest-1', automatic: true, amount: 99 },
  );
  const handler = createQuestsHandler({ filename, data: { shop: { transactions } }, logger });
  const body = await new Promise(resolve => handler({ minecordUser: { id: 'fixture' } }, {
    set() {}, status() { return this; }, json: resolve,
  }));
  assert.equal(transactionReads, transactions.length);
  assert.equal(body.hasNewRewards, true);
  assert.equal(body.quests[0].claimedReward, undefined);
  assert.equal(body.quests[1].claimedReward, 15);
});

test('concurrent quest routes share one config read but never reuse a settled snapshot', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-quest-read-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'quests.json');
  const { mountQuestRoutes } = require('../server/quests');
  const player = { id: 'fixture', username: 'Fixture' };
  let visits = 0;
  const transactions = Array.from({ length: 500 }, () => ({
    get kind() { visits++; return 'purchase'; },
    userId: player.id
  }));
  transactions.push({ kind: 'quest_reward', userId: player.id, itemId: 'quest:starter', automatic: true, amount: 150 });
  const routes = new Map();
  const { evaluateForUser } = mountQuestRoutes({
    get(path, _, handler) { routes.set(path, handler); }, post(path, _, handler) { routes.set(path, handler); }
  }, {
    filename, logger, canClaim: () => true, originAllowed: () => true, save() {},
    data: { users: { Fixture: player }, shop: { balances: {}, transactions } }
  });
  const get = () => response((_req, res) => routes.get('/api/quests')({ minecordUser: player }, res));
  const seen = () => response((_req, res) => routes.get('/api/quests/rewards/seen')({
    minecordUser: player, body: { questIds: ['starter'] }
  }, res));
  await fs.writeFile(filename, JSON.stringify({ quests: [quest] }));
  const open = t.mock.method(fs, 'open');
  await Promise.all([...Array.from({ length: 8 }, get), evaluateForUser(player), seen()]);
  assert.equal(open.mock.callCount(), 1);
  await fs.writeFile(filename, 'invalid replacement');
  assert.equal((await get()).code, 503);
  await fs.writeFile(filename, JSON.stringify({ quests: [{ ...quest, rewardCredits: 300 }] }));
  assert.equal((await get()).body.quests[0].rewardCredits, 300);
  assert.equal(open.mock.callCount(), 3);
  visits = 0;
  assert.deepEqual((await seen()).body, { ok: true, hasNewRewards: false });
  assert.equal(visits, 500);
});

test('seasonal quest awards only a server-confirmed action inside the UTC window, including late recovery once', async t => {
  const { mountQuestRoutes, completionRule, OFFICIAL_GREETING_SCOPE } = require('../server/quests');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'minecord-seasonal-quest-'));
  t.after(() => fs.rm(folder, {recursive:true,force:true}));
  const filename = path.join(folder,'season.json');
  const now=Date.now(), startsAt=now-120000, endsAt=now-60000;
  const utc = n => new Date(n).toISOString();
  const rule = {type:'official-server-greeting',startsAt:utc(startsAt),endsAt:utc(endsAt)};
  assert.deepEqual(completionRule(rule),{type:rule.type,startsAt,endsAt});
  for(const bad of [{...rule,endsAt:utc(startsAt)},{...rule,endsAt:'2026-02-30T00:00:00Z'},{...rule,endsAt:''},{...rule,extra:true}]) assert.equal(completionRule(bad),null);
  const seasonal={id:'winter-fixture',title:'Winter hello',description:'Synthetic greeting.',rewardCredits:25,completion:rule};
  await fs.writeFile(filename,JSON.stringify({quests:[seasonal]}));
  const people=Object.fromEntries(['inside','start','before','exact-end','after','none'].map(username=>[username,{username,id:'fixture-'+username}]));
  const data={users:people,shop:{balances:{},transactions:[]},messages:{[OFFICIAL_GREETING_SCOPE]:[
    {from:'inside',at:endsAt-1,text:'Hello everyone!'}, {from:'start',at:startsAt,text:'Hi'},
    {from:'before',at:startsAt-1,text:'Hi'}, {from:'exact-end',at:endsAt,text:'Hi'},
    {from:'after',at:endsAt+1,text:'Hi'}]}};
  const routes={};let saves=0,serial=0;
  const {evaluateForUser}=mountQuestRoutes({get(p,a,h){routes[p]=h;},post(){}},{
    filename,data,logger,canClaim:()=>true,canVerifyOfficialGreeting:()=>true,save(){saves++;},createId(){return 'receipt-'+ ++serial;}
  });
  const directory=async user=>{
    let output;
    await routes['/api/quests']({minecordUser:user},{set(){},status(){return this},json(value){output=value;}});
    return output;
  };
  const pending=(await directory(people['exact-end'])).quests[0];
  assert.equal(pending.completionStatus,'pending'); assert.equal(pending.seasonEnded,true); assert.equal(pending.seasonEndsAt,utc(endsAt)); assert.equal(Object.hasOwn(pending,'completion'),false);
  assert.equal((await directory(people.inside)).quests[0].completionStatus,'completed');
  for(const name of ['before','exact-end','after','none']) assert.deepEqual((await evaluateForUser(people[name])).newRewards,[]);
  for(const name of ['inside','start']) {
    const results=await Promise.all([evaluateForUser(people[name]),evaluateForUser(people[name])]);
    assert.deepEqual(results.flatMap(x=>x.newRewards),[{questId:'winter-fixture',claimedReward:25}]);
    assert.equal(data.shop.balances[people[name].id],25);
    assert.equal((await directory(people[name])).quests[0].completionStatus,'rewarded');
  }
  assert.equal(saves,2);
  assert.equal(data.shop.transactions.length,2);
});
