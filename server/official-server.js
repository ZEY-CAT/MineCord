const SERVER_ID = 'minecord-official';
const NITRO_SERVER_ID = 'minecord-nitro';
const NAME = 'MineCord';
const DESCRIPTION = 'The official MineCord community. Meet other players, share feedback, and hang out.';

function officialServerRoutes(app, { data, save, requireAuth, originAllowed, ownerUserId, needsGuidelines, toUser, notifyServerMembers, hasNitro }, nitro = false) {
  const reservedId = nitro ? NITRO_SERVER_ID : SERVER_ID;
  const storeKey = nitro ? 'nitroServer' : 'officialServer';
  const route = nitro ? '/api/nitro-server' : '/api/official-server';
  const name = nitro ? 'MineCord Nitro' : NAME;
  const description = nitro ? 'A separate community for MineCord Nitro members.' : DESCRIPTION;
  const isOwner = user => Boolean(ownerUserId && user?.id === ownerUserId);
  const findById = () => data.servers.find(server => server.id === reservedId);
  const verified = () => {
    const server = findById();
    const owner = server && Object.hasOwn(data.users, server.owner) ? data.users[server.owner] : null;
    return server && isOwner(owner) && data[storeKey]?.ownerId === owner.id &&
      server.owner === owner.username && server.members?.includes(owner.username) ? server : null;
  };
  const blocked = user => Boolean(user?.id && data[storeKey]?.blockedUserIds?.includes(user.id));
  const isOfficial = server => server?.id === reservedId;
  const hasPerk = user => !nitro || isOwner(user) || (typeof hasNitro === 'function' && hasNitro(user?.id) === true);
  const isMember = (server, user) => Boolean(server?.members?.includes(user?.username) && (!nitro ||
    (verified() === server && hasPerk(user) && !blocked(user) && !needsGuidelines(user) &&
      data[storeKey].memberUserIds?.includes(user.id))));
  const memberView = server => {
    if (!nitro) return server;
    const members = server.members.filter(username => isMember(server, data.users[username]));
    return { ...server, members, memberRoles: Object.fromEntries(Object.entries(server.memberRoles || {}).filter(([username]) => members.includes(username))) };
  };
  const summary = (server, user) => server ? {
    id: server.id,
    name: server.name,
    description,
    joined: isMember(server, user),
    canJoin: hasPerk(user) && !blocked(user) && !needsGuidelines(user)
  } : null;
  const ignoredOrigin = (req, res) => {
    if (originAllowed(req)) return false;
    res.status(403).json({ error: 'Request origin is not allowed.' });
    return true;
  };
  const stableId = user => Object.hasOwn(data.users, user?.username || '') && data.users[user.username].id === user.id;

  app.get(route, requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ server: summary(hasPerk(req.minecordUser) ? verified() : null, req.minecordUser), canCreate: isOwner(req.minecordUser) && !findById() && !data[storeKey] });
  });

  app.post(route + '/create', requireAuth, (req, res) => {
    if (ignoredOrigin(req, res)) return;
    const user = req.minecordUser;
    if (!isOwner(user) || !stableId(user)) return res.status(403).json({ error: 'Only the MineCord owner can create the official server.' });
    const existing = verified();
    if (existing) return res.json({ server: summary(existing, user) });
    if (findById() || data[storeKey]) return res.status(409).json({ error: 'The official server ID is already reserved. It was not changed.' });

    const server = {
      id: reservedId, name, description, icon: '',
      owner: user.username, members: [user.username], roles: [], memberRoles: {},
      channels: [
        { id: 'general', name: 'general', type: 'text' },
        { id: 'feedback', name: 'feedback', type: 'text' },
        { id: 'voice', name: 'Voice', type: 'voice' }
      ]
    };
    data.servers.push(server);
    data[storeKey] = { ownerId: user.id, blockedUserIds: [], ...(nitro ? { memberUserIds: [user.id] } : {}) };
    try { save(); } catch (error) {
      data.servers.pop();
      delete data[storeKey];
      throw error;
    }
    toUser(user.username, { type: 'server_joined', server: memberView(server) });
    return res.status(201).json({ server: summary(server, user) });
  });

  app.post(route + '/join', requireAuth, (req, res) => {
    if (ignoredOrigin(req, res)) return;
    const user = req.minecordUser, server = verified();
    if (!server || !hasPerk(user)) return res.status(404).json({ error: 'The requested community is not available to this account.' });
    if (!stableId(user) || needsGuidelines(user)) return res.status(403).json({ error: 'Complete onboarding before joining.' });
    if (blocked(user)) return res.status(403).json({ error: 'This account cannot join the official server.' });
    if (isMember(server, user)) return res.json({ server: summary(server, user) });

    const hadUsername = server.members.includes(user.username);
    const ids = nitro ? (data[storeKey].memberUserIds ||= []) : null;
    const hadId = ids?.includes(user.id);
    const inheritedRoles = nitro && !hadId ? server.memberRoles?.[user.username] : undefined;
    if (inheritedRoles !== undefined) delete server.memberRoles[user.username];
    if (!hadUsername) server.members.push(user.username);
    if (ids && !hadId) ids.push(user.id);
    try { save(); } catch (error) {
      if (!hadUsername) server.members.pop();
      if (ids && !hadId) ids.pop();
      if (inheritedRoles !== undefined) server.memberRoles[user.username] = inheritedRoles;
      throw error;
    }
    toUser(user.username, { type: 'server_joined', server: memberView(server) });
    notifyServerMembers(server, { type: 'server_updated', server });
    return res.json({ server: summary(server, user) });
  });

  // Gate the existing server invite paths as well as the new discover/join action.
  // Allow the tracked owner to create invites, but never allow an invite to
  // bypass onboarding or the official server's moderation decisions.
  return {
    canInvite: (server, actor) => !isOfficial(server) || Boolean(!nitro && verified() === server && isOwner(actor)),
    canAccept: (server, actor) => !isOfficial(server) || Boolean(!nitro && verified() === server && !blocked(actor) && !needsGuidelines(actor)),
    trackKick(server, target) {
      if (verified() !== server || !target?.id) return;
      const blockedUserIds = data[storeKey].blockedUserIds ||= [];
      if (!blockedUserIds.includes(target.id)) blockedUserIds.push(target.id);
    },
    removeMembership(server, actor) {
      if (nitro && verified() === server && actor?.id) {
        data[storeKey].memberUserIds = (data[storeKey].memberUserIds || []).filter(id => id !== actor.id);
      }
    },
    memberView,
    isConfigured:()=>Boolean(verified()),
    isMember,
    isOfficial
  };
}

module.exports = { officialServerRoutes, SERVER_ID, NITRO_SERVER_ID };
