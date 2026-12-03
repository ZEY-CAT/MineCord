'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { isIP } = require('node:net');

const MAX_BYTES = 64 * 1024;
const MAX_QUESTS = 50;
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

function createQuestsHandler({ filename = process.env.MINECORD_QUESTS_FILE, publicDir, repoRoot = path.resolve(__dirname, '..'), logger = console } = {}) {
  return async function questsHandler(_req, res) {
    res.set('Cache-Control', 'no-store');
    if (!filename) return res.json({ quests: [] });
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
      const source = bytes.toString('utf8', 0, total).replace(/^\uFEFF/, '');
      return res.json({ quests: publicQuests(JSON.parse(source)) });
    } catch {
      // The request never exposes filesystem paths, draft metadata, or malformed content.
      logger.warn('MineCord quests configuration could not be loaded.');
      return res.status(503).json({ error: 'Quests are temporarily unavailable.' });
    } finally {
      await handle?.close().catch(() => {});
    }
  };
}

module.exports = { createQuestsHandler, publicQuests };
