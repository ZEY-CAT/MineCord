'use strict';

const MAX_DURATION_MINUTES = 7 * 24 * 60;
const AUDIT_LIMIT = 2000;
const AUDIT_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;

function mountServerTimeouts(app, {
  enabled, data, requireAuth, originAllowed, eligibleAccount, hasMember,
  isPlatformOwner, isServerStaff, save, notify, now = Date.now,
}) {
  const base = '/api/moderation/server-timeouts/:serverId';
  const rate = new Map();
  const cleanRates = setInterval(() => {
    const at = now();
    for (const [id, row] of rate) if (row.until <= at) rate.delete(id);
  }, RATE_WINDOW_MS);
  cleanRates.unref();

  const key = (serverId, userId) => JSON.stringify([serverId, userId]);
  const member = (server, user) => Boolean(server && user?.id && hasMember(server, user.username));
  const owner = (server, user) => member(server, user) &&
    (server.owner === user.username || isPlatformOwner(user));
  const delegated = (server, user) => member(server,user) &&
    data.serverTimeoutDelegates?.[key(server.id,user.id)]?.ownerId === data.users[server.owner]?.id &&
    Boolean(data.users[server.owner]?.id);
  const isReviewer = (server,user) => owner(server,user) || delegated(server,user);
  const current = (serverId, userId, at=now()) => {
    const row = data.serverTimeouts?.[key(serverId,userId)];
    return Number.isSafeInteger(row?.until) && row.until > at ? row.until : null;
  };
  const timeoutUntil = (serverId,userId) => enabled ? current(serverId,userId) : null;

  function privateState(server, viewer, includeAudit = false) {
    const canGrant = owner(server,viewer);
    const canManage = canGrant || delegated(server,viewer);
    const result = { canGrant, canManage, timeoutUntil: current(server.id,viewer.id) };
    if (!canManage) return result;
    const at = now();
    const targets = (server.members || []).map(name => data.users[name])
      .filter(user => member(server,user) && !user.isBot &&
        viewer.id!==user.id && !owner(server,user) &&
        (canGrant || (!delegated(server,user) && !isServerStaff(server,user))));
    result.members = targets.map(user => ({
      username: user.username,
      timeoutUntil: current(server.id,user.id,at),
      ...(canGrant ? { delegate: delegated(server,user) } : {}),
    }));
    // Only owners may read the audit. Delegates never gain access to prior
    // moderation reasoning, other servers, or private messages.
    if (canGrant && includeAudit) {
      const names = new Map(Object.values(data.users).map(user => [user.id,user.username]));
      result.audit = (data.serverTimeoutAudit || []).filter(row => row.serverId===server.id && row.at > at-AUDIT_AGE_MS)
        .slice(-50).reverse().map(({action,subjectId,actorId,at,until,reason}) => ({
          action, username:names.get(subjectId) || 'Former member',
          actor:names.get(actorId) || 'Former member', at, until, reason,
        }));
    }
    return result;
  }

  function scopedServer(req,res) {
    res.set('Cache-Control','no-store');
    const server = enabled ? data.servers.find(row => row.id===req.params.serverId) : undefined;
    if (!member(server,req.minecordUser) || !eligibleAccount(req.minecordUser)) {
      res.status(404).json({error:'Server moderation is unavailable.'});
      return null;
    }
    return server;
  }

  app.get(base, requireAuth, (req,res) => {
    const server = scopedServer(req,res);
    if (server) return res.json(privateState(server,req.minecordUser,true));
  });
  app.post(base, requireAuth, (req,res) => {
    const server = scopedServer(req,res);
    if (!server) return;
    if (!originAllowed(req) || !isReviewer(server,req.minecordUser)) {
      return res.status(403).json({error:'Server moderation permission required.'});
    }
    const actor=req.minecordUser, body=req.body;
    if (!body || typeof body.username!=='string' || (body.username.length<1||body.username.length>32) ||
        !['timeout','clear','grant','revoke'].includes(body.action)) {
      return res.status(400).json({error:'Choose a member and a valid moderation action.'});
    }
    const appointing=body.action==='grant'||body.action==='revoke';
    const canGrant=owner(server,actor), target=data.users[body.username];
    if (appointing&&!canGrant) return res.status(403).json({error:'Only server owners may change timeout moderators.'});
    if (!Object.hasOwn(data.users,body.username)||!member(server,target)||target.isBot||target.id===actor.id||
        owner(server,target)||(!canGrant&&(delegated(server,target)||isServerStaff(server,target)))) {
      return res.status(404).json({error:'That member is not available for this action.'});
    }
    const at=now();
    let until=null;
    const reason=typeof body.reason==='string'?body.reason.trim():null;
    if (body.action==='timeout') {
      if (!Number.isInteger(body.durationMinutes)||body.durationMinutes<1||body.durationMinutes>MAX_DURATION_MINUTES) {
        return res.status(400).json({error:'Choose a duration of 1 minute to 7 days.'});
      }
      until=at+body.durationMinutes*60000;
    }
    if (!appointing && (!reason || reason.length>200 || /[\u0000-\u001f\u007f]/.test(reason))) {
      return res.status(400).json({error:'Enter a private reason of 1–200 characters.'});
    }
    // A timed-out delegate cannot use a moderation action to escape restrictions.
    if (!canGrant && current(server.id,actor.id,at)) {
      return res.status(403).json({error:'You cannot moderate while timed out.'});
    }
    const existingRate=rate.get(actor.id);
    if (!existingRate || existingRate.until<=at) rate.set(actor.id,{count:1,until:at+RATE_WINDOW_MS});
    else if (++existingRate.count>25) return res.status(429).json({error:'Too many actions. Please wait a minute.'});
    const id=key(server.id,target.id);
    const prior=[data.serverTimeouts,data.serverTimeoutDelegates,data.serverTimeoutAudit];
    const active=Object.fromEntries(Object.entries(prior[0]||{}).filter(([,row])=>row.until>at));
    const delegates={...(prior[1]||{})};
    if (body.action==='timeout') active[id]={serverId:server.id,userId:target.id,until};
    else if (body.action==='clear') delete active[id];
    else if (body.action==='grant') delegates[id]={serverId:server.id,userId:target.id,ownerId:data.users[server.owner]?.id};
    else delete delegates[id];
    data.serverTimeouts=active;
    data.serverTimeoutDelegates=delegates;
    data.serverTimeoutAudit=[...(prior[2]||[]).filter(row=>row.at>at-AUDIT_AGE_MS),
      {serverId:server.id,subjectId:target.id,actorId:actor.id,at,action:body.action,until,reason:appointing?null:reason}].slice(-AUDIT_LIMIT);
    try { save(); } catch {
      [data.serverTimeouts,data.serverTimeoutDelegates,data.serverTimeoutAudit]=prior;
      return res.status(503).json({error:'Could not save this action. Try again.'});
    }
    if (!appointing) {
      try { notify(server,target,{type:'server_timeout_updated',serverId:server.id,timeoutUntil:until}); }
      catch { console.warn('[moderation] Server timeout notice unavailable.'); }
    }
    return res.json(privateState(server,actor,true));
  });

  return {
    timeoutUntil,
    snapshot(user){
      if (!enabled) return {};
      const at=now();
      return {serverTimeouts:Object.fromEntries(data.servers.filter(server=>member(server,user)).flatMap(server=>{
        const until=current(server.id,user.id,at);
        return until ? [[server.id,until]] : [];
      }))};
    },
    clearDelegate(server,user) {
      if(!user?.id)return;
      const binding=key(server.id,user.id);
      if (Object.hasOwn(data.serverTimeoutDelegates||{},binding)) delete data.serverTimeoutDelegates[binding];
    },
  };
}

module.exports = { mountServerTimeouts };
