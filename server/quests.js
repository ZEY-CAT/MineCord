'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isIP } = require('node:net');
const { isVerifiedJavaProfile, isVerifiedBedrockAccount } = require('./minecraft-accounts');
const { SERVER_ID } = require('./official-server');

const MAX_BYTES = 64 * 1024;
const MAX_QUESTS = 50;
const QUEST_REWARD = 'quest_reward';
const MAX_REWARD_CREDITS = 10_000;
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error('Invalid quest text.');
  return value.trim();
}

function image(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048 || value !== value.trim()) throw new Error('Invalid quest image URL.');
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !host.includes('.') ||
      isIP(host) || /\.(?:localhost|local|internal|test)$/.test(host)) throw new Error('Invalid quest image URL.');
  return url.href;
}

function publicQuests(config) {
  if (!Array.isArray(config?.quests) || config.quests.length > MAX_QUESTS) throw new Error('Invalid quest list.');
  const seen = new Set();
  const result = [];
  for (const q of config.quests) {
    if (!q || typeof q !== 'object' || typeof q.id !== 'string' || !ID.test(q.id) || seen.has(q.id)) throw new Error('Invalid or duplicate quest ID.');
    seen.add(q.id);
    if (q.published !== undefined && typeof q.published !== 'boolean') throw new Error('Invalid quest publication state.');
    if (q.published === false) continue;
    if (!Number.isSafeInteger(q.rewardCredits) || q.rewardCredits < 0 || q.rewardCredits > MAX_REWARD_CREDITS) {
      throw new Error('Invalid quest reward.');
    }
    result.push({
      id: q.id,
      title: text(q.title, 80),
      description: text(q.description, 500),
      imageUrl: image(q.imageUrl),
      rewardCredits: q.rewardCredits
    });
  }
  return result;
}

function inside(file, directory) {
  const rel = path.relative(directory, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

const OFFICIAL_GREETING_SCOPE = SERVER_ID + ':general';
const RULE_TYPES = new Set(['minecraft-java-linked', 'minecraft-bedrock-linked', 'friend-accepted', 'official-server-greeting']);

function isOfficialGreeting(scope, message) {
  return scope === OFFICIAL_GREETING_SCOPE && !Object.hasOwn(message, 'editedAt') &&
    typeof message.text === 'string' &&
    /^(?:hi|hello|hey)(?:\s+(?:everyone|all|there|minecord))?[!.?]*$/i.test(message.text.trim());
}

function utcQuestDate(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0 ||
      new Date(timestamp).toISOString() !== (value.length === 20 ? value.slice(0, -1) + '.000Z' : value)) return null;
  return timestamp;
}

function completionRule(value) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
      !RULE_TYPES.has(value.type) || !Object.hasOwn(value, 'type') || !Object.hasOwn(value, 'startsAt') ||
      Object.keys(value).some(key => !['type','startsAt','endsAt'].includes(key))) return null;
  const startsAt = utcQuestDate(value.startsAt);
  if (startsAt === null) return null;
  if (!Object.hasOwn(value, 'endsAt')) return { type: value.type, startsAt };
  const endsAt = utcQuestDate(value.endsAt);
  if (endsAt === null || endsAt <= startsAt) return null;
  return { type: value.type, startsAt, endsAt };
}

function completedFromMineCord(data, user, rule, now, canVerifyOfficialGreeting) {
  const withinWindow = timestamp => Number.isSafeInteger(timestamp) && timestamp >= rule.startsAt && timestamp <= now &&
    (rule.endsAt === undefined || timestamp < rule.endsAt);
  if (rule.type === 'minecraft-java-linked') {
    return isVerifiedJavaProfile(user.minecraft) && withinWindow(user.minecraft.linkedAt);
  }
  if (rule.type === 'minecraft-bedrock-linked') {
    return (data.gameAccounts || []).some(account => {
      if (account?.owner !== user.username || !withinWindow(account.linkedAt)) return false;
      try { return isVerifiedBedrockAccount(account); } catch { return false; }
    });
  }
  if (rule.type === 'friend-accepted') {
    return Object.values(data.friends || {}).some(friendship => {
      if (friendship?.status !== 'accepted' || !withinWindow(friendship.acceptedAt)) return false;
      const other = friendship.a === user.username ? friendship.b : friendship.b === user.username ? friendship.a : null;
      return other !== null && other !== user.username && Object.hasOwn(data.users, other) && !data.users[other].isBot;
    });
  }
  if (rule.type === 'official-server-greeting' && canVerifyOfficialGreeting(user)) {
    return (data.messages?.[OFFICIAL_GREETING_SCOPE] || []).findLast(message =>
      message?.from === user.username && withinWindow(message.at) &&
      isOfficialGreeting(OFFICIAL_GREETING_SCOPE, message)) !== undefined;
  }
  return false;
}

function questConfigReader({ filename = process.env.MINECORD_QUESTS_FILE, publicDir, repoRoot = path.resolve(__dirname, '..') }) {
  async function load() {
    if (!filename) return { quests: [], rules: new Map() };
    let handle;
    try {
      if (!path.isAbsolute(filename)) throw new Error('Quest file must be absolute.');
      const realFile = await fs.realpath(filename);
      const roots = await Promise.all([repoRoot, publicDir].filter(Boolean).map(dir => fs.realpath(dir)));
      if (roots.some(root => inside(realFile, root))) throw new Error('Quest file must be private.');
      const stat = await fs.stat(realFile);
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Invalid quest file.');
      handle = await fs.open(realFile, 'r');
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      let total = 0;
      while (total < bytes.length) {
        const { bytesRead } = await handle.read(bytes, total, bytes.length - total, null);
        if (!bytesRead) break;
        total += bytesRead;
      }
      if (total > MAX_BYTES) throw new Error('Quest file exceeds configured size.');
      const config = JSON.parse(bytes.toString('utf8', 0, total).replace(/^\uFEFF/, ''));
      const quests = publicQuests(config);
      const published = new Set(quests.map(quest => quest.id));
      const rules = new Map();
      for (const entry of config.quests) {
        const rule = published.has(entry.id) && completionRule(entry.completion);
        if (rule) rules.set(entry.id, rule);
      }
      return { quests, rules };
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  // Share a read only while it is in flight. Do not cache a settled snapshot:
  // an owner's edit or an invalid replacement must take effect on the next read.
  let pending;
  return () => pending ??= load().finally(() => { pending = undefined; });
}

const itemIdFor = questId => `quest:${questId}`;
function rewardTransaction(data, accountId, questId) {
  return data?.shop?.transactions?.find(row => row?.kind === QUEST_REWARD &&
    row.userId === accountId && row.itemId === itemIdFor(questId));
}

function questReceipts(data, accountId, visit = () => {}) {
  const receipts = new Map();
  if (!accountId) return receipts;
  for (const row of data?.shop?.transactions || []) {
    if (row?.kind !== QUEST_REWARD || row.userId !== accountId ||
        typeof row.itemId !== 'string' || !row.itemId.startsWith('quest:')) continue;
    const id = row.itemId.slice('quest:'.length);
    visit(row, id);
    if (!receipts.has(id)) receipts.set(id, row);
  }
  return receipts;
}

function hasUnseenReward(receipt) {
  return receipt?.automatic === true && receipt.amount > 0 && !receipt.seenAt;
}

function visibleRewards(receipts, config) {
  return config.quests.some(quest => hasUnseenReward(receipts.get(quest.id)));
}

function createQuestsHandler({ logger = console, data, canClaim = () => false,
  canVerifyOfficialGreeting = () => false, readConfig, ...fileOptions } = {}) {
  readConfig ??= questConfigReader(fileOptions);
  return async function questsHandler(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
      const config = await readConfig();
      const user = req.minecordUser;
      const eligible = canClaim(user);
      const now = Date.now();
      const receipts = config.quests.length ? questReceipts(data, user?.id) : new Map();
      const quests = config.quests.map(quest => {
        const prior = receipts.get(quest.id);
        if (prior) {
          if (!prior.amount && prior.automatic === true) return { ...quest, completionStatus: 'completed' };
          return { ...quest, completionStatus: 'rewarded', claimedReward: prior.amount,
            ...(prior.automatic === true && { autoCredited: true }),
            ...(hasUnseenReward(prior) && { newReward: true }) };
        }
        const rule = config.rules.get(quest.id);
        const completionStatus = !rule ? 'unsupported'
          : eligible && completedFromMineCord(data, user, rule, now, canVerifyOfficialGreeting) ? 'completed' : 'pending';
        return { ...quest, completionStatus, ...(rule?.endsAt !== undefined && {
          seasonStartsAt: new Date(rule.startsAt).toISOString(),
          seasonStarted: now >= rule.startsAt,
          seasonEndsAt: new Date(rule.endsAt).toISOString(),
          seasonEnded: now >= rule.endsAt
        }) };
      });
      return res.json({ quests, autoClaims: true, hasNewRewards: visibleRewards(receipts, config) });
    } catch {
      logger.warn('MineCord quests configuration could not be loaded.');
      return res.status(503).json({ error: 'Quests are temporarily unavailable.' });
    }
  };
}

function mountQuestRoutes(app, { requireAuth, originAllowed, data, save, createId,
  canClaim, canVerifyOfficialGreeting = () => false, logger = console, ...fileOptions }) {
  const readConfig = questConfigReader(fileOptions);

  // Trust only the current server user and durable event timestamps and proofs.
  // All awards for this account commit together. The synchronous wallet check,
  // receipt insertion and save cannot interleave with a second request.
  async function evaluateForUser(account) {
    const empty = { ok: true, newRewards: [], hasNewRewards: false };
    if (!canClaim(account)) return empty;
    try {
      const config = await readConfig();
      const user = data.users[account.username];
      if (user?.id !== account.id || !canClaim(user)) return empty;
      if (!config.quests.length) return empty;
      const receipts = questReceipts(data, user.id);
      const now = Date.now();
      const awards = config.quests.filter(quest => {
        const rule = config.rules.get(quest.id);
        return rule && !receipts.has(quest.id) && completedFromMineCord(data, user, rule, now, canVerifyOfficialGreeting);
      });
      if (!awards.length) return { ...empty, hasNewRewards: visibleRewards(receipts, config) };
      const shop = data.shop;
      const hadBalance = Object.hasOwn(shop.balances, user.id);
      const before = hadBalance ? shop.balances[user.id] : 0;
      const balance = awards.reduce((total, quest) => total + quest.rewardCredits, before);
      if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(balance)) throw new Error('Invalid quest wallet.');
      const transactions = awards.map(quest => ({
        id: createId('txn'), userId: user.id, itemId: itemIdFor(quest.id),
        amount: quest.rewardCredits, kind: QUEST_REWARD, idempotencyKey: null, createdAt: now, automatic: true
      }));
      const initialLength = shop.transactions.length;
      if (balance !== before) shop.balances[user.id] = balance;
      shop.transactions.push(...transactions);
      try { save(); }
      catch (error) {
        shop.transactions.length = initialLength;
        if (hadBalance) shop.balances[user.id] = before;
        else delete shop.balances[user.id];
        throw error;
      }
      for (const row of transactions) receipts.set(row.itemId.slice('quest:'.length), row);
      return { ok: true, newRewards: awards.filter(quest => quest.rewardCredits > 0).map(quest => ({
        questId: quest.id, claimedReward: quest.rewardCredits
      })), hasNewRewards: visibleRewards(receipts, config) };
    } catch {
      logger.warn('MineCord automatic quests could not be evaluated or saved.');
      return { ...empty, ok: false };
    }
  }

  app.get('/api/quests', requireAuth, createQuestsHandler({ logger, data, canClaim, canVerifyOfficialGreeting, readConfig }));
  app.post('/api/quests/evaluate', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const user = req.minecordUser;
    if (!canClaim(user)) return res.status(403).json({ error: 'This account cannot receive quest rewards.' });
    const outcome = await evaluateForUser(user);
    if (!outcome.ok) return res.status(503).json({ error: 'Quest rewards could not be checked. Try again.' });
    return res.json(outcome);
  });

  app.post('/api/quests/rewards/seen', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const ids = req.body?.questIds;
    if (!Array.isArray(ids) || ids.length > MAX_QUESTS || ids.some(id => typeof id !== 'string' || !ID.test(id))) {
      return res.status(400).json({ error: 'Choose valid quest rewards.' });
    }
    let config;
    try { config = await readConfig(); }
    catch {
      logger.warn('MineCord quests configuration could not be loaded.');
      return res.status(503).json({ error: 'Quests are temporarily unavailable.' });
    }
    const user = req.minecordUser;
    const published = new Set(config.quests.map(quest => quest.id));
    const marked = new Set(ids.filter(id => published.has(id)));
    const receipts = [];
    const accountReceipts = questReceipts(data, user.id, (row, id) => {
      if (marked.has(id) && hasUnseenReward(row)) receipts.push(row);
    });
    const outcome = () => ({ ok: true, hasNewRewards: visibleRewards(accountReceipts, config) });
    if (!receipts.length) return res.json(outcome());
    const now = Date.now();
    for (const row of receipts) row.seenAt = now;
    try { save(); }
    catch {
      for (const row of receipts) delete row.seenAt;
      logger.warn('MineCord quest notification state could not be saved.');
      return res.status(503).json({ error: 'Quest notifications could not be updated. Try again.' });
    }
    return res.json(outcome());
  });

  // Old clients can replay a receipt, but approval keys are never read or used.
  app.post('/api/quests/claim', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const user = req.minecordUser;
    if (!canClaim(user)) return res.status(403).json({ error: 'This account cannot claim quest rewards.' });
    const questId = typeof req.body?.questId === 'string' ? req.body.questId : '';
    if (!ID.test(questId)) return res.status(400).json({ error: 'Choose a valid quest.' });
    const prior = rewardTransaction(data, user.id, questId);
    if (!prior || !prior.amount) return res.status(403).json({ error: 'Tracked quest rewards are credited when MineCord verifies completion.' });
    return res.json({ questId, claimedReward: prior.amount, balance: data.shop.balances[user.id] || 0, replayed: true });
  });
  return { evaluateForUser };
}

module.exports = { OFFICIAL_GREETING_SCOPE, completionRule, createQuestsHandler, isOfficialGreeting, mountQuestRoutes, publicQuests };
