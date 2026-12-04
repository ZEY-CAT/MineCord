'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isIP } = require('node:net');

const MAX_BYTES = 64 * 1024;
const MAX_QUESTS = 50;
const MAX_APPROVALS = 500;
const ACCOUNT_ID = /^usr-[a-z0-9]+-[a-f0-9]{8}$/;
const USERNAME = /^[a-z0-9_-]{3,24}$/i;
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

function approvedClaims(config, quests) {
  const approvals = config.approvedClaims === undefined ? [] : config.approvedClaims;
  if (!Array.isArray(approvals) || approvals.length > MAX_APPROVALS) throw new Error('Invalid reward approvals.');
  const questIds = new Set(quests.map(quest => quest.id));
  const result = new Set();
  // An unpublished quest cannot pay. Its existing approval may remain in the file.
  for (const row of approvals) {
    if (!row || typeof row.questId !== 'string' || !ID.test(row.questId) ||
        typeof row.accountId !== 'string' || !ACCOUNT_ID.test(row.accountId)) throw new Error('Invalid reward approval.');
    const key = `${row.questId}:${row.accountId}`;
    if (questIds.has(row.questId)) result.add(key);
  }
  return result;
}

function questConfigReader({ filename = process.env.MINECORD_QUESTS_FILE, publicDir, repoRoot = path.resolve(__dirname, '..') }) {
  return async () => {
    if (!filename) return { quests: [], approvals: new Set() };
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
      return { quests, approvals: approvedClaims(config, quests) };
    } finally {
      await handle?.close().catch(() => {});
    }
  };
}

const itemIdFor = questId => `quest:${questId}`;
function rewardTransaction(data, accountId, questId) {
  return data?.shop?.transactions?.find(row => row.kind === QUEST_REWARD &&
    row.userId === accountId && row.itemId === itemIdFor(questId));
}

function createQuestsHandler({ logger = console, data, canClaim = () => false, isOwner = () => false, ...fileOptions } = {}) {
  const readConfig = questConfigReader(fileOptions);
  return async function questsHandler(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
      const { quests, approvals } = await readConfig();
      const user = req.minecordUser;
      const claimable = canClaim(user);
      const result = quests.map(quest => {
        const prior = rewardTransaction(data, user?.id, quest.id);
        if (prior) return { ...quest, claimedReward: prior.amount };
        if (claimable && quest.rewardCredits > 0 && approvals.has(`${quest.id}:${user.id}`)) return { ...quest, canClaim: true };
        return quest;
      });
      return res.json({ quests: result, ...(isOwner(user) ? { canFindApprovalAccount: true } : {}) });
    } catch {
      logger.warn('MineCord quests configuration could not be loaded.');
      return res.status(503).json({ error: 'Quests are temporarily unavailable.' });
    }
  };
}

function mountQuestRoutes(app, { requireAuth, originAllowed, data, save, createId,
  isOwner, canClaim, logger = console, ...fileOptions }) {
  const readConfig = questConfigReader(fileOptions);
  app.get('/api/quests', requireAuth, createQuestsHandler({ logger, data, canClaim, isOwner, ...fileOptions }));

  // Resolve only an explicitly requested exact username, never dump account IDs or approval lists.
  app.get('/api/quests/approval-account', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isOwner(req.minecordUser)) return res.status(403).json({ error: 'Only the MineCord owner can look up accounts for quest approvals.' });
    const username = typeof req.query?.username === 'string' ? req.query.username.trim() : '';
    if (!USERNAME.test(username)) return res.status(400).json({ error: 'Enter the player’s exact MineCord username.' });
    const accounts = Object.values(data.users).filter(user =>
      !user.isBot && user.username?.toLowerCase() === username.toLowerCase() && ACCOUNT_ID.test(user.id));
    if (accounts.length !== 1) return res.status(404).json({ error: 'MineCord account not found.' });
    return res.json({ accountId: accounts[0].id, username: accounts[0].username });
  });

  app.post('/api/quests/claim', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const user = req.minecordUser;
    if (!canClaim(user)) return res.status(403).json({ error: 'This account cannot claim quest rewards.' });
    const questId = typeof req.body?.questId === 'string' ? req.body.questId : '';
    if (!ID.test(questId)) return res.status(400).json({ error: 'Choose a valid quest.' });

    function replay() {
      const prior = rewardTransaction(data, user.id, questId);
      if (!prior) return false;
      res.json({ questId, claimedReward: prior.amount, balance: data.shop.balances[user.id] || 0, replayed: true });
      return true;
    }
    if (replay()) return;

    let config;
    try { config = await readConfig(); }
    catch {
      logger.warn('MineCord quests configuration could not be loaded.');
      return res.status(503).json({ error: 'Quests are temporarily unavailable.' });
    }
    if (!canClaim(user)) return res.status(403).json({ error: 'This account cannot claim quest rewards.' });
    if (replay()) return; // Other requests may have completed during the configuration read.
    const quest = config.quests.find(row => row.id === questId);
    if (!quest || !quest.rewardCredits || !config.approvals.has(`${questId}:${user.id}`)) {
      return res.status(403).json({ error: 'This quest reward is not available to your account.' });
    }
    const shop = data.shop;
    const hadBalance = Object.hasOwn(shop.balances, user.id);
    const before = hadBalance ? shop.balances[user.id] : 0;
    const balance = before + quest.rewardCredits;
    if (!Number.isSafeInteger(balance) || before < 0) return res.status(409).json({ error: 'This wallet cannot receive the reward.' });
    // One synchronous state transaction: the wallet and its durable receipt
    // either commit together or both roll back. No claim amount comes from the client.
    const transaction = { id: createId('txn'), userId: user.id, itemId: itemIdFor(questId),
      amount: quest.rewardCredits, kind: QUEST_REWARD, idempotencyKey: null, createdAt: Date.now() };
    shop.balances[user.id] = balance;
    shop.transactions.push(transaction);
    try { save(); }
    catch {
      shop.transactions.pop();
      if (hadBalance) shop.balances[user.id] = before;
      else delete shop.balances[user.id];
      logger.warn('MineCord quest claim could not be saved.');
      return res.status(503).json({ error: 'The claim could not be saved. Try again.' });
    }
    return res.status(201).json({ questId, claimedReward: quest.rewardCredits, balance, replayed: false });
  });
}

module.exports = { createQuestsHandler, mountQuestRoutes, publicQuests };
