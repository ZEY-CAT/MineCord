const crypto = require('node:crypto');

const MAX_BOTS = 12;
const SEND_INTERVAL_MS = 1500;
const HANDLE = /^mcbot_([a-f0-9]{16})\.[A-Za-z0-9_-]{43}$/;
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const issue = id => 'mcbot_' + id + '.' + crypto.randomBytes(32).toString('base64url');

function mountDeveloperBots(app, { data, requireAuth, originAllowed, needsOnboarding, canManage, createId, save, broadcast }) {
  const registry = () => data.developerBots ||= {};
  function allowedScope(owner, serverId, channelId) {
    const server = data.servers.find(row => row.id === serverId);
    return server && server.members.includes(owner.username) && canManage(owner, server) &&
      server.channels.some(channel => channel.id === channelId && channel.type === 'text');
  }
  function describe(bot) {
    return { id: bot.id, name: bot.name, serverId: bot.serverId, channelId: bot.channelId, revoked: Boolean(bot.revokedAt) };
  }
  function actor(req, res, next) {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    if (needsOnboarding(req.minecordUser)) return res.status(403).json({ error: 'Finish onboarding before managing bots.' });
    next();
  }
  app.get('/api/developer/bots', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store').json({
      bots: Object.values(registry()).filter(bot => bot.ownerId === req.minecordUser.id).map(describe),
      servers: data.servers.filter(server => server.members.includes(req.minecordUser.username) && canManage(req.minecordUser, server))
        .map(server => ({ id: server.id, name: server.name,
          channels: server.channels.filter(channel => channel.type === 'text').map(({ id, name }) => ({ id, name })) }))
    });
  });
  app.post('/api/developer/bots', requireAuth, actor, (req, res) => {
    const owner = req.minecordUser;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const { serverId, channelId } = req.body || {};
    if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(name)) {
      return res.status(400).json({ error: 'Bot names use 2–24 letters, numbers, spaces, underscores or dashes.' });
    }
    if (!allowedScope(owner, serverId, channelId)) return res.status(403).json({ error: 'Choose a text channel in a server you manage.' });
    if (Object.values(registry()).filter(bot => bot.ownerId === owner.id).length >= MAX_BOTS) {
      return res.status(409).json({ error: 'You have reached the bot limit. Rotate a token to reuse an existing bot.' });
    }
    let id, username;
    do {
      id = crypto.randomBytes(8).toString('hex');
      username = 'Bot_' + id;
    } while (Object.hasOwn(registry(), id) || Object.keys(data.users).some(key => key.toLowerCase() === username.toLowerCase()) ||
      Object.hasOwn(data.mergedUsernames || {}, username.toLowerCase()));
    const token = issue(id), now = Date.now();
    const bot = { id, name, username, ownerId: owner.id, serverId, channelId, tokenHash: digest(token), createdAt: now };
    data.users[username] = { id: createId('bot-actor'), username, displayName: name + ' (BOT)', isBot: true,
      role: 'member', onboardingCompletedAt: now, createdAt: now };
    registry()[id] = bot;
    try { save(); } catch (error) { delete data.users[username]; delete registry()[id]; throw error; }
    res.set('Cache-Control', 'no-store').status(201).json({ bot: describe(bot), token });
  });
  app.post('/api/developer/bots/:id/rotate', requireAuth, actor, (req, res) => {
    const bot = Object.hasOwn(registry(), req.params.id) && registry()[req.params.id];
    if (!bot || bot.ownerId !== req.minecordUser.id) return res.status(404).json({ error: 'Bot not found.' });
    if (!allowedScope(req.minecordUser, bot.serverId, bot.channelId)) return res.status(403).json({ error: 'The bot’s channel is unavailable.' });
    const prior = { ...bot }, token = issue(bot.id);
    bot.tokenHash = digest(token);
    delete bot.revokedAt;
    try { save(); } catch (error) { registry()[bot.id] = prior; throw error; }
    res.set('Cache-Control', 'no-store').json({ bot: describe(bot), token });
  });
  app.post('/api/developer/bots/:id/revoke', requireAuth, actor, (req, res) => {
    const bot = Object.hasOwn(registry(), req.params.id) && registry()[req.params.id];
    if (!bot || bot.ownerId !== req.minecordUser.id) return res.status(404).json({ error: 'Bot not found.' });
    const prior = { ...bot };
    bot.revokedAt = Date.now();
    delete bot.tokenHash;
    try { save(); } catch (error) { registry()[bot.id] = prior; throw error; }
    res.set('Cache-Control', 'no-store').json({ bot: describe(bot) });
  });
  app.post('/api/bot/messages', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = (req.get('authorization') || '').match(/^Bearer ([^\s]+)$/i)?.[1] || '';
    const id = token.match(HANDLE)?.[1];
    const bot = id && Object.hasOwn(registry(), id) && registry()[id];
    if (!bot || typeof bot.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(bot.tokenHash) || bot.revokedAt ||
        !crypto.timingSafeEqual(Buffer.from(digest(token), 'hex'), Buffer.from(bot.tokenHash, 'hex'))) {
      return res.status(401).json({ error: 'A valid bot token is required.' });
    }
    const owner = Object.values(data.users).find(user => user.id === bot.ownerId);
    if (!owner || needsOnboarding(owner) || !allowedScope(owner, bot.serverId, bot.channelId)) {
      return res.status(403).json({ error: 'The bot’s channel is unavailable.' });
    }
    if (req.body?.serverId !== bot.serverId || req.body?.channelId !== bot.channelId) {
      return res.status(403).json({ error: 'This token only works in its assigned channel.' });
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > 2000) return res.status(400).json({ error: 'Enter a message of 1–2,000 characters.' });
    const now = Date.now();
    if (now - (bot.lastSendAt || 0) < SEND_INTERVAL_MS) {
      res.set('Retry-After', '2');
      return res.status(429).json({ error: 'The bot is sending messages too quickly.' });
    }
    const scope = bot.serverId + ':' + bot.channelId, before = data.messages[scope], previous = bot.lastSendAt;
    const item = { id: createId('msg'), from: bot.username, text, at: now, role: 'member', botName: bot.name };
    data.messages[scope] = [...(before || []), item];
    bot.lastSendAt = now;
    try { save(); } catch (error) {
      if (before) data.messages[scope] = before; else delete data.messages[scope];
      bot.lastSendAt = previous;
      throw error;
    }
    broadcast(bot.serverId, { type: 'message', scope, item });
    res.status(201).json({ id: item.id });
  });
}

module.exports = { mountDeveloperBots };
