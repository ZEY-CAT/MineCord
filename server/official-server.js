const SERVER_ID = 'minecord-official';
const NITRO_SERVER_ID = 'minecord-nitro';
const NAME = 'MineCord';
const DESCRIPTION = 'The official MineCord community. Meet other players, share feedback, and hang out.';

const specs = [
  {
    id: SERVER_ID, key: 'officialServer', name: NAME, description: DESCRIPTION,
    icon: '/icons/minecord-icon.svg',
    channels: [['welcome', 'welcome'], ['general', 'general'], ['feedback', 'feedback'], ['help', 'help']]
  },
  {
    id: NITRO_SERVER_ID, key: 'nitroServer', name: 'MineCord Nitro',
    description: 'A separate community for MineCord Nitro members.',
    icon: '/icons/minecord-nitro.svg',
    channels: [['welcome', 'welcome'], ['general', 'general'], ['nitro-perks', 'nitro-perks'], ['feedback', 'feedback']]
  }
];
const normalizedName = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function interpretCommunity(data, spec, owner) {
  const entries = data.servers.filter(server => server.id === spec.id);
  const server = entries[0];
  const marker = data[spec.key];
  if (entries.length === 1 && marker?.ownerId === owner.id && server.owner === owner.username &&
      server.members?.includes(owner.username)) return { server };
  if (entries.length || Object.hasOwn(data, spec.key)) return { conflict: 'reserved-id' };
  if (data.servers.some(other => other.owner === owner.username &&
    normalizedName(other.name) === normalizedName(spec.name))) return { conflict: 'owner-namesake' };
  return {};
}

function newCommunity(spec, owner) {
  return {
    server: {
      id: spec.id, name: spec.name, description: spec.description, icon: spec.icon,
      owner: owner.username, members: [owner.username], roles: [], memberRoles: {},
      channels: [...spec.channels.map(([id, name]) => ({ id, name, type: 'text' })),
        { id: 'voice', name: 'Voice', type: 'voice' }]
    },
    marker: {
      ownerId: owner.id, blockedUserIds: [],
      ...(spec.id === NITRO_SERVER_ID ? { memberUserIds: [owner.id] } : {})
    }
  };
}

// Deliberate deploy-time opt-in. This can provision communities only for the
// already resolved account; it cannot resolve or promote a new app owner.
function provisionOfficialServers({ data, save, ownerUserId, expectedUsername }) {
  if (typeof expectedUsername !== 'string' || !expectedUsername.trim()) return { status: 'disabled' };
  const matches = Object.values(data.users).filter(user => user.id === ownerUserId);
  const owner = matches.length === 1 ? matches[0] : null;
  if (!ownerUserId || !owner || owner.isBot || typeof owner.username !== 'string' || !Object.hasOwn(data.users, owner.username) ||
      data.users[owner.username] !== owner || owner.username.toLowerCase() !== expectedUsername.trim().toLowerCase()) {
    return { status: 'owner-mismatch' };
  }
  const plans = specs.map(spec => ({ spec, ...interpretCommunity(data, spec, owner) }));
  const collision = plans.find(plan => plan.conflict);
  if (collision) return { status: 'conflict', community: collision.spec.id, reason: collision.conflict };
  const creations = plans.filter(plan => !plan.server);
  const icons = plans.filter(plan => plan.server && !plan.server.icon);
  if (!creations.length && !icons.length) return { status: 'ready', created: [], iconsAdded: [] };
  const previousLength = data.servers.length;
  const previousIcons = icons.map(({ server }) => ({ server, hadIcon: Object.hasOwn(server, 'icon'), icon: server.icon }));
  for (const { spec } of creations) {
    const { server, marker } = newCommunity(spec, owner);
    data.servers.push(server);
    data[spec.key] = marker;
  }
  for (const { spec, server } of icons) server.icon = spec.icon;
  try {
    save();
  } catch (error) {
    data.servers.length = previousLength;
    for (const { spec } of creations) delete data[spec.key];
    for (const { server, hadIcon, icon } of previousIcons) {
      if (hadIcon) server.icon = icon;
      else delete server.icon;
    }
    throw error;
  }
  return { status: 'ready', created: creations.map(({ spec }) => spec.id), iconsAdded: icons.map(({ spec }) => spec.id) };
}


function officialServerRoutes(app, { data, save, requireAuth, originAllowed, ownerUserId, needsGuidelines, toUser, notifyServerMembers, hasNitro }, nitro = false) {
  const spec = specs[nitro ? 1 : 0];
  const { id: reservedId, key: storeKey, description } = spec;
  const route = nitro ? '/api/nitro-server' : '/api/official-server';
  const isOwner = user => Boolean(ownerUserId && user?.id === ownerUserId);
  const findById = () => data.servers.filter(server => server.id === reservedId);
  const verified = () => {
    const candidates = findById();
    const server = candidates.length === 1 ? candidates[0] : null;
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
    icon: server.icon || spec.icon,
    joined: isMember(server, user),
    canJoin: hasPerk(user) && !blocked(user) && !needsGuidelines(user)
  } : null;
  const ignoredOrigin = (req, res) => {
    if (originAllowed(req)) return false;
    res.status(403).json({ error: 'Request origin is not allowed.' });
    return true;
  };
  const stableId = user => Object.hasOwn(data.users, user?.username || '') && data.users[user.username].id === user.id;

  function availability(user) {
    const server = hasPerk(user) ? verified() : null;
    return {
      server: summary(server, user),
      canCreate: isOwner(user) && stableId(user) && !server && !interpretCommunity(data, spec, user).conflict
    };
  }
  app.get(route, requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(availability(req.minecordUser));
  });

  app.post(route + '/create', requireAuth, (req, res) => {
    if (ignoredOrigin(req, res)) return;
    const user = req.minecordUser;
    if (!isOwner(user) || !stableId(user)) return res.status(403).json({ error: 'Only the MineCord owner can create the official server.' });
    const existing = verified();
    if (existing) return res.json({ server: summary(existing, user) });
    if (interpretCommunity(data, spec, user).conflict) return res.status(409).json({ error: 'An existing server or reservation already uses this community identity. Nothing changed.' });

    const { server, marker } = newCommunity(spec, user);
    data.servers.push(server);
    data[storeKey] = marker;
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
    memberView, availability,
    isConfigured:()=>Boolean(verified()),
    isMember,
    isOfficial
  };
}

module.exports = { officialServerRoutes, provisionOfficialServers, SERVER_ID, NITRO_SERVER_ID };
