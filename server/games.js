const crypto = require('crypto');
const https = require('https');
const dns = require('dns').promises;
const net = require('net');
const { listMineCordGameAccounts } = require('./minecraft-accounts');

function validateEaglercraftUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return { valid: false, error: 'Eaglercraft links must use HTTPS.' };
    if (parsed.username || parsed.password) return { valid: false, error: 'Links with embedded credentials are not allowed.' };
    return { valid: true, hostname: parsed.hostname.replace(/^\[|\]$/g, '') };
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }
}

function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const parts = address.split('.').map(Number);
    if (parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    return parts[0] === 10
      || parts[0] === 127
      || parts[0] === 0
      || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
      || (parts[0] === 169 && parts[1] === 254)
      || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168)
      || (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19))
      || parts[0] >= 224;
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (/^2001:db8:/.test(normalized)) return true;
    // Only global-unicast IPv6 (2000::/3) is allowed; this rejects loopback,
    // link-local, unique-local, mapped, and other special-purpose ranges.
    return !/^[23]/.test(normalized);
  }
  return true;
}

async function resolvePublicAddress(hostname) {
  if (!hostname || /(^|\.)localhost$/i.test(hostname) || /(^|\.)local$/i.test(hostname) || /(^|\.)internal$/i.test(hostname)) {
    return { valid: false, error: 'Local and private hosts are not allowed.' };
  }
  if (net.isIP(hostname)) {
    return isPrivateAddress(hostname)
      ? { valid: false, error: 'Local and private hosts are not allowed.' }
      : { valid: true, address: hostname, family: net.isIP(hostname) };
  }
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    return { valid: false, error: 'The hostname could not be resolved.' };
  }
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    return { valid: false, error: 'Local and private hosts are not allowed.' };
  }
  return { valid: true, address: addresses[0].address, family: addresses[0].family };
}

async function checkEaglercraftUrl(url, timeoutMs = 5000) {
  const { valid, error: validateError, hostname } = validateEaglercraftUrl(url);
  if (!valid) return { reachable: false, error: validateError };
  const resolved = await resolvePublicAddress(hostname);
  if (!resolved.valid) return { reachable: false, error: resolved.error };

  return new Promise((resolve) => {
    const req = https.get(url, {
      timeout: timeoutMs,
      lookup: (_hostname, _options, callback) => callback(null, resolved.address, resolved.family)
    }, (res) => {
      const result = { reachable: res.statusCode < 400, statusCode: res.statusCode, hostname };
      res.resume();
      resolve(result);
    });
    req.on('error', (err) => {
      resolve({ reachable: false, error: err.message });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, error: 'Connection timed out.' });
    });
    req.setTimeout(timeoutMs);
  });
}

function gamesRoutes(app, { data, save, requireAuth, createId, database, originAllowed }) {
  const EDITIONS = ['java', 'bedrock', 'eaglercraft'];

  function validateEdition(edition) {
    return EDITIONS.includes(edition);
  }

  function cleanServerEntry(entry, edition) {
    const name = String(entry?.name || '').trim().slice(0, 64);
    const address = String(entry?.address || '').trim().slice(0, 255);
    const port = entry?.port ? Number(entry.port) : null;
    const notes = String(entry?.notes || '').trim().slice(0, 500);
    const favorite = entry?.favorite === true || entry?.favorite === 1 || entry?.favorite === '1';

    if (!name || !address) return { valid: false, error: 'Name and address are required.' };

    if (edition === 'eaglercraft') {
      const { valid, error } = validateEaglercraftUrl(address);
      if (!valid) return { valid: false, error };
    } else {
      const hostPort = address.split(':');
      const host = hostPort[0];
      if (!/^[a-zA-Z0-9.-]+$/.test(host)) {
        return { valid: false, error: 'Invalid server address format.' };
      }
      if (port !== null && (port < 1 || port > 65535 || !Number.isInteger(port))) {
        return { valid: false, error: 'Port must be between 1 and 65535.' };
      }
    }

    return { valid: true, name, address, port, notes, favorite };
  }

  // Get all game servers for the current user (owned only)
  app.get('/api/games/servers', requireAuth, (req, res) => {
    const edition = req.query.edition;

    if (edition && !validateEdition(edition)) {
      return res.status(400).json({ error: 'Invalid edition.' });
    }

    let servers = data.gameServers || [];
    servers = servers.filter(s => s.owner === req.minecordUser.username);
    if (edition) servers = servers.filter(s => s.edition === edition);

    res.json({ servers: servers.map(s => ({
      id: s.id,
      edition: s.edition,
      name: s.name,
      address: s.address,
      port: s.port,
      notes: s.notes,
      favorite: Boolean(s.favorite),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt
    })) });
  });

  // Discover saved worlds and copies explicitly shared with this account.
  app.get('/api/games/worlds/discover', requireAuth, (req, res) => {
    const edition = req.query.edition;
    const username = req.minecordUser.username;

    if (edition && !validateEdition(edition)) {
      return res.status(400).json({ error: 'Invalid edition.' });
    }

    // Sharing already creates a recipient-owned copy. Other accounts' copies
    // can contain their own edits or notes; they never belong in this list.
    const seen = new Set();
    const discoverable = (data.gameServers || []).filter(s => {
      if (s.owner !== username || (edition && s.edition !== edition) ||
          seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });

    // Add join info to each
    const withJoinInfo = discoverable.map(s => {
      const base = {
        id: s.id,
        edition: s.edition,
        name: s.name,
        address: s.address,
        port: s.port,
        notes: s.notes,
        favorite: Boolean(s.favorite),
        owner: s.owner,
        sharedFrom: s.sharedFrom || null,
        sharedBy: s.sharedBy || null,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
      };

      // Add join info based on edition
      if (s.edition === 'eaglercraft') {
        base.joinInfo = {
          edition: s.edition,
          address: s.address,
          openUrl: s.address,
          instructions: 'This will open the Eaglercraft server in your browser.'
        };
      } else if (s.edition === 'java') {
        const connectString = s.port ? `${s.address}:${s.port}` : s.address;
        base.joinInfo = {
          edition: s.edition,
          address: s.address,
          port: s.port,
          connectString,
          instructions: 'Copy this address and use "Direct Connect" in Minecraft Java Edition multiplayer menu.'
        };
      } else if (s.edition === 'bedrock') {
        const connectString = s.port ? `${s.address}:${s.port}` : s.address;
        base.joinInfo = {
          edition: s.edition,
          address: s.address,
          port: s.port,
          connectString,
          instructions: 'Use this address and port in the Bedrock Edition "Add Server" screen. Works on Nintendo Switch by entering the address and port separately.'
        };
      }

      return base;
    });

    res.json({ worlds: withJoinInfo });
  });

  // Create a new game server entry
  app.post('/api/games/servers', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const edition = req.body?.edition;
    if (!validateEdition(edition)) {
      return res.status(400).json({ error: 'Invalid or missing edition. Must be java, bedrock, or eaglercraft.' });
    }

    const validation = cleanServerEntry(req.body, edition);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const server = {
      id: id('gs'),
      edition,
      name: validation.name,
      address: validation.address,
      port: validation.port,
      notes: validation.notes,
      favorite: validation.favorite,
      owner: req.minecordUser.username,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    data.gameServers = data.gameServers || [];
    data.gameServers.push(server);
    save();

    res.status(201).json({ server });
  });

  // Update a game server entry
  app.patch('/api/games/servers/:serverId', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const serverId = req.params.serverId;
    const server = (data.gameServers || []).find(s => s.id === serverId && s.owner === req.minecordUser.username);
    if (!server) return res.status(404).json({ error: 'Server not found.' });

    const edition = server.edition;
    const validation = cleanServerEntry(req.body, edition);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    server.name = validation.name;
    server.address = validation.address;
    server.port = validation.port;
    server.notes = validation.notes;
    server.favorite = validation.favorite;
    server.updatedAt = Date.now();

    save();
    res.json({ server });
  });

  // Toggle favorite status
  app.post('/api/games/servers/:serverId/favorite', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const serverId = req.params.serverId;
    const server = (data.gameServers || []).find(s => s.id === serverId && s.owner === req.minecordUser.username);
    if (!server) return res.status(404).json({ error: 'Server not found.' });

    server.favorite = !server.favorite;
    server.updatedAt = Date.now();
    save();

    res.json({ server });
  });

  // Delete a game server entry
  app.delete('/api/games/servers/:serverId', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const serverId = req.params.serverId;
    const index = (data.gameServers || []).findIndex(s => s.id === serverId && s.owner === req.minecordUser.username);
    if (index === -1) return res.status(404).json({ error: 'Server not found.' });

    data.gameServers.splice(index, 1);
    save();
    res.json({ ok: true });
  });

  // Share a server with a friend
  app.post('/api/games/servers/:serverId/share', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const serverId = req.params.serverId;
    const server = (data.gameServers || []).find(s => s.id === serverId && s.owner === req.minecordUser.username);
    if (!server) return res.status(404).json({ error: 'Server not found.' });

    const targetUsername = clean(req.body?.username, 32);
    if (!targetUsername) return res.status(400).json({ error: 'Username is required.' });

    const targetUser = Object.values(data.users).find(u => u.username.toLowerCase() === targetUsername.toLowerCase());
    if (!targetUser) return res.status(404).json({ error: 'User not found.' });
    if (targetUser.username === req.minecordUser.username) return res.status(400).json({ error: 'You cannot share with yourself.' });

    // Check if they are friends
    const friendship = data.friends[pair(req.minecordUser.username, targetUser.username)];
    if (!friendship || friendship.status !== 'accepted') {
      return res.status(403).json({ error: 'You can only share servers with accepted friends.' });
    }

    // Create a copy for the friend
    const newServer = {
      id: id('gs'),
      edition: server.edition,
      name: server.name,
      address: server.address,
      port: server.port,
      notes: server.notes,
      favorite: false,
      owner: targetUser.username,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sharedFrom: server.id,
      sharedBy: req.minecordUser.username
    };

    data.gameServers = data.gameServers || [];
    data.gameServers.push(newServer);
    save();

    res.json({ server: newServer });
  });

  // Native bookmarks deliberately share only connection information, not notes.
  app.post('/api/games/servers/:serverId/share-bookmark', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const sender = req.minecordUser.username;
    const servers = data.gameServers || [];
    const server = servers.find(s => s.id === req.params.serverId && s.owner === sender &&
      !s.sharedFrom && (s.edition === 'java' || s.edition === 'bedrock'));
    if (!server) return res.status(404).json({ error: 'Saved world not found.' });
    const name = req.body?.username;
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{3,24}$/.test(name)) {
      return res.status(400).json({ error: 'Choose an accepted friend.' });
    }
    const target = Object.values(data.users).find(u => u.username.toLowerCase() === name.toLowerCase());
    if (!target || target.isBot || target.username === sender ||
        data.friends[pair(sender, target.username)]?.status !== 'accepted') {
      return res.status(403).json({ error: 'Choose an accepted friend.' });
    }
    const matches = s => s.owner === target.username && s.sharedFrom === server.id && s.sharedBy === sender;
    // If a previous attempt succeeded, do not duplicate or overwrite a
    // friend's saved entry (including later private notes and favorites).
    if (servers.some(matches)) return res.json({ shared: true, alreadyShared: true });
    const now = Date.now();
    data.gameServers.push({
      id: id('gs'), edition: server.edition, name: server.name,
      address: server.address, port: server.port, notes: '', favorite: false,
      owner: target.username, sharedBy: sender, sharedFrom: server.id, createdAt: now, updatedAt: now
    });
    try {
      save();
    } catch {
      data.gameServers.pop();
      return res.status(503).json({ error: 'The world could not be shared.' });
    }
    return res.status(201).json({ shared: true, alreadyShared: false });
  });

  // Get user's game accounts
  app.get('/api/games/accounts', requireAuth, (req, res) => {
    res.json({ accounts: listMineCordGameAccounts(data, req.minecordUser) });
  });

  // Legacy client-supplied identities are not proof of Minecraft ownership.
  app.post('/api/games/accounts/java', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    return res.status(410).json({ error: 'Minecraft accounts must be linked through the verified Microsoft sign-in flow.' });
  });

  // Legacy client-supplied gamertags/XUIDs are not proof of Xbox ownership.
  app.post('/api/games/accounts/bedrock', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    return res.status(410).json({ error: 'Xbox accounts must be linked through the verified Microsoft sign-in flow.' });
  });

  // Link Eaglercraft URL
  app.post('/api/games/accounts/eaglercraft', requireAuth, async (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const url = clean(req.body?.url, 255);
    if (!url) return res.status(400).json({ error: 'Eaglercraft URL is required.' });

    const { valid, error } = validateEaglercraftUrl(url);
    if (!valid) return res.status(400).json({ error });

    const { reachable, error: reachError } = await checkEaglercraftUrl(url);
    if (!reachable) {
      return res.status(400).json({ error: `Could not verify Eaglercraft URL: ${reachError || 'Connection failed.'}` });
    }

    const existing = (data.gameAccounts || []).find(a => a.owner === req.minecordUser.username && a.edition === 'eaglercraft');
    if (existing) {
      existing.username = url;
      existing.linkedAt = Date.now();
      existing.rawData = JSON.stringify({ url, manuallyLinked: true });
    } else {
      (data.gameAccounts || []).push({
        owner: req.minecordUser.username,
        edition: 'eaglercraft',
        username: url,
        linkedAt: Date.now(),
        rawData: JSON.stringify({ url, manuallyLinked: true })
      });
    }
    save();
    res.json({ account: { edition: 'eaglercraft', username: url, linkedAt: Date.now() } });
  });

  // Remove a game account
  app.delete('/api/games/accounts/:edition', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const edition = req.params.edition;
    if (!validateEdition(edition)) return res.status(400).json({ error: 'Invalid edition.' });

    const index = (data.gameAccounts || []).findIndex(a => a.owner === req.minecordUser.username && a.edition === edition);
    if (index === -1) return res.status(404).json({ error: 'Account not found.' });

    data.gameAccounts.splice(index, 1);
    save();
    res.json({ ok: true });
  });

  // Eaglercraft links management
  app.get('/api/games/eaglercraft/links', requireAuth, (req, res) => {
    const links = (data.eaglercraftLinks || []).filter(l => l.owner === req.minecordUser.username);
    res.json({ links: links.map(l => ({
      url: l.url,
      validated: Boolean(l.validated),
      lastChecked: l.lastChecked,
      createdAt: l.createdAt
    })) });
  });

  app.post('/api/games/eaglercraft/links', requireAuth, async (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const url = clean(req.body?.url, 255);
    if (!url) return res.status(400).json({ error: 'URL is required.' });

    const { valid, error: validateError } = validateEaglercraftUrl(url);
    if (!valid) return res.status(400).json({ error: validateError });

    const { reachable, error: checkError } = await checkEaglercraftUrl(url);
    if (!reachable) {
      return res.status(400).json({ error: `Could not verify Eaglercraft URL: ${checkError || 'Connection failed.'}` });
    }

    const existing = (data.eaglercraftLinks || []).find(l => l.owner === req.minecordUser.username && l.url === url);
    if (existing) {
      existing.validated = 1;
      existing.lastChecked = Date.now();
    } else {
      (data.eaglercraftLinks || []).push({
        owner: req.minecordUser.username,
        url,
        validated: 1,
        lastChecked: Date.now(),
        createdAt: Date.now()
      });
    }
    save();
    res.json({ link: { url, validated: true, lastChecked: Date.now(), createdAt: Date.now() } });
  });

  app.delete('/api/games/eaglercraft/links', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });

    const url = clean(req.body?.url, 255);
    if (!url) return res.status(400).json({ error: 'URL is required.' });

    const index = (data.eaglercraftLinks || []).findIndex(l => l.owner === req.minecordUser.username && l.url === url);
    if (index === -1) return res.status(404).json({ error: 'Link not found.' });

    data.eaglercraftLinks.splice(index, 1);
    save();
    res.json({ ok: true });
  });

  // Get join info for a server (for the join/open buttons)
  app.get('/api/games/servers/:serverId/join', requireAuth, (req, res) => {
    const serverId = req.params.serverId;
    const username = req.minecordUser.username;
    const servers = data.gameServers || [];

    // Find server where user is owner OR has a shared copy
    const server = servers.find(s =>
      s.id === serverId &&
      (s.owner === username ||
        (s.sharedFrom && s.owner === username && s.sharedBy) || // shared copy owned by user
        (s.owner !== username && s.sharedFrom && s.sharedBy === username) // friend's original shared with user
      )
    );

    if (!server) return res.status(404).json({ error: 'Server not found.' });

    let joinInfo = { edition: server.edition, address: server.address, port: server.port };

    if (server.edition === 'eaglercraft') {
      joinInfo.openUrl = server.address;
      joinInfo.instructions = 'This will open the Eaglercraft server in your browser.';
    } else if (server.edition === 'java') {
      const hostPort = server.address.split(':');
      joinInfo.connectString = server.port ? `${hostPort[0]}:${server.port}` : hostPort[0];
      joinInfo.instructions = 'Copy this address and use "Direct Connect" in Minecraft Java Edition multiplayer menu.';
    } else if (server.edition === 'bedrock') {
      const hostPort = server.address.split(':');
      joinInfo.connectString = server.port ? `${hostPort[0]}:${server.port}` : hostPort[0];
      joinInfo.instructions = 'Use this address and port in the Bedrock Edition "Add Server" screen. Works on Nintendo Switch by entering the address and port separately.';
    }

    res.json({ server, joinInfo });
  });
}

module.exports = { gamesRoutes };

function id(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function clean(x, n = 100) {
  return String(x ?? '').trim().slice(0, n);
}

function pair(a, b) {
  return [a, b].sort().join('::');
}
