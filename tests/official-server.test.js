const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { officialServerRoutes, provisionOfficialServers, SERVER_ID, NITRO_SERVER_ID } = require('../server/official-server');

const owner = { id: 'usr-owner', username: 'ZEY-CAT', role: 'app_owner' };
const admin = { id: 'usr-admin', username: 'admin', role: 'administrator' };
const member = { id: 'usr-member', username: 'member', role: 'member' };
const newcomer = { id: 'usr-new', username: 'newcomer', role: 'new_member' };

function setup(initial = {}, hasNitro) {
  const routes = new Map();
  const app = Object.fromEntries(['get', 'post'].map(method => [
    method, (url, auth, handler) => routes.set(method + ':' + url, [auth, handler])
  ]));
  const data = { servers: [], users: Object.fromEntries([owner, admin, member, newcomer].map(user => [user.username, user])), ...initial };
  const notices = [];
  let writes = 0, fail = false;
  const context = {
    data, save: () => { if (fail) throw new Error('write failed'); writes++; },
    requireAuth(req, res, next) {
      if (!req.minecordUser) return res.status(401).json({ error: 'Auth required.' });
      return next();
    },
    originAllowed: req => req.sameOrigin, ownerUserId: owner.id,
    needsGuidelines: user => user.role === 'new_member',
    toUser: (...value) => notices.push(value), notifyServerMembers: (...value) => notices.push(value),
    hasNitro
  };
  const guards = officialServerRoutes(app, context);
  const nitro = officialServerRoutes(app, context, true);
  const send = (suffix, user, sameOrigin = true, route = 'official') => {
    let status = 200, body;
    const req = { minecordUser: user, sameOrigin };
    const res = { set: () => res, status: code => { status = code; return res; }, json: data => { body = data; return res; } };
    const [auth, handle] = routes.get((suffix ? 'post' : 'get') + ':/api/' + route + '-server' + suffix);
    auth(req, res, () => handle(req, res));
    return { status, body };
  };
  return { data, send, nitro, sendNitro: (suffix, user, sameOrigin = true) => send(suffix, user, sameOrigin, 'nitro'), notices, guards, writes: () => writes, fail: () => { fail = true; } };
}

test('only the tracked owner can create, without adopting a namesake or automatically joining anybody', () => {
  const namesake = { id: 'srv-local', name: 'MineCord', owner: member.username, members: [member.username] };
  const x = setup({ servers: [namesake] });
  assert.equal(x.send('', null).status, 401);
  assert.deepEqual(x.send('', member).body, { server: null, canCreate: false });
  assert.equal(x.send('/create', admin).status, 403);
  assert.equal(x.send('/create', owner, false).status, 403);
  assert.equal(x.send('/create', owner).status, 201);
  assert.equal(x.send('/create', owner).status, 200);
  assert.equal(x.writes(), 1);
  assert.equal(x.data.servers[0], namesake);
  assert.equal(x.data.servers[1].id, SERVER_ID);
  assert.deepEqual(x.data.servers[1].members, [owner.username]);
  assert.deepEqual(x.data.servers[1].memberRoles, {});
  assert.equal(x.send('', member).body.server.joined, false);
  assert.equal(Object.hasOwn(x.send('', member).body.server, 'members'), false);
  assert.equal(Object.hasOwn(x.send('', member).body.server, 'ownerId'), false);
});

test('opt-in join checks onboarding and origin, and a removed user cannot rejoin by invitation', () => {
  const x = setup();
  assert.equal(x.send('/join', member).status, 404);
  x.send('/create', owner);
  const server = x.data.servers[0];
  assert.equal(x.send('/join', newcomer).status, 403);
  assert.equal(x.send('/join', member, false).status, 403);
  assert.equal(x.send('/join', member).status, 200);
  assert.equal(x.send('/join', member).status, 200);
  assert.equal(x.writes(), 2);
  assert.deepEqual(server.members, [owner.username, member.username]);
  assert.deepEqual(server.memberRoles, {});
  assert.equal(x.guards.canInvite(server, owner), true);
  assert.equal(x.guards.canInvite(server, member), false);
  assert.equal(x.guards.canInvite({ id: 'ordinary' }, member), true);
  assert.equal(x.guards.canAccept(server, newcomer), false);
  x.guards.trackKick(server, member);
  server.members.pop();
  assert.equal(x.send('/join', member).status, 403);
  assert.equal(x.guards.canAccept(server, member), false);
  assert.equal(x.send('', member).body.server.canJoin, false);
});

test('a collision on the reserved server ID fails closed and does not change existing data', () => {
  const fake = { id: SERVER_ID, name: 'MineCord', owner: member.username, members: [member.username] };
  const x = setup({ servers: [fake] });
  assert.equal(x.send('/create', owner).status, 409);
  assert.equal(x.send('/join', admin).status, 404);
  assert.equal(x.guards.canInvite(fake, owner), false);
  assert.equal(x.data.servers.length, 1);
  assert.equal(x.data.servers[0], fake);
  assert.equal(x.writes(), 0);
});

test('a failed database write leaves no ghost server or membership', () => {
  const x = setup();
  x.fail();
  assert.throws(() => x.send('/create', owner), /write failed/);
  assert.deepEqual(x.data.servers, []);
  assert.equal(Object.hasOwn(x.data, 'officialServer'), false);
  const y = setup();
  y.send('/create', owner);
  y.fail();
  assert.throws(() => y.send('/join', member), /write failed/);
  assert.deepEqual(y.data.servers[0].members, [owner.username]);
});

test('all ordinary invite entry points guard official memberships', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../server/server.js'), 'utf8');
  assert.equal((source.match(/officialServer\.canInvite\(/g) || []).length, 4);
  assert.equal((source.match(/officialServer\.canAccept\(/g) || []).length, 3);
  assert.match(source, /officialServer\.trackKick\(s,data\.users\[target\]\)/);
});

test('Nitro opens separately and is opt-in only for an onboarded entitled account', () => {
  const entitled = new Set([member.id, newcomer.id]);
  const x = setup({}, id => entitled.has(id));
  assert.equal(x.sendNitro('', null).status, 401);
  assert.equal(x.sendNitro('/create', member).status, 403);
  assert.equal(x.sendNitro('/create', owner, false).status, 403);
  assert.equal(x.send('/create', owner).status, 201);
  assert.equal(x.sendNitro('/create', owner).status, 201);
  assert.equal(x.sendNitro('/create', owner).status, 200);
  assert.deepEqual(x.data.servers.map(server => server.id), [SERVER_ID, NITRO_SERVER_ID]);
  const server = x.data.servers[1];
  assert.deepEqual(server.members, [owner.username]);
  assert.deepEqual(x.sendNitro('', admin).body, { server: null, canCreate: false });
  assert.equal(x.sendNitro('/join', admin).status, 404);
  assert.equal(x.sendNitro('/join', newcomer).status, 403);
  assert.equal(x.sendNitro('/join', member, false).status, 403);
  assert.equal(x.sendNitro('/join', member).status, 200);
  assert.equal(x.sendNitro('/join', member).status, 200);
  assert.equal(x.writes(), 3);
  assert.equal(x.nitro.isMember(server, member), true);
  assert.equal(x.nitro.canInvite(server, owner), false);
  assert.equal(x.nitro.canAccept(server, member), false);
  entitled.delete(member.id);
  assert.equal(x.nitro.isMember(server, member), false);
  assert.deepEqual(x.nitro.memberView(server).members, [owner.username]);
  entitled.add(member.id);
  x.nitro.trackKick(server, member);
  x.nitro.removeMembership(server, member);
  assert.equal(x.nitro.isMember(server, member), false);
  assert.equal(x.sendNitro('/join', member).status, 403);
});

test('username synchronization does not grant Nitro membership or roles', () => {
  const x = setup({}, id => id === member.id);
  x.sendNitro('/create', owner);
  const server = x.data.servers[0];
  server.members.push(member.username);
  server.memberRoles[member.username] = ['old-moderator-role'];
  assert.equal(x.nitro.isMember(server, member), false);
  assert.deepEqual(x.nitro.memberView(server).memberRoles, {});
  assert.equal(x.sendNitro('/join', member).status, 200);
  assert.equal(x.nitro.isMember(server, member), true);
  assert.deepEqual(server.memberRoles, {});
});

test('Nitro authorization is fail-closed and existing invite routes cannot see Nitro codes', () => {
  const x = setup();
  x.sendNitro('/create', owner);
  assert.equal(x.sendNitro('/join', member).status, 404);
  assert.equal(x.sendNitro('', member).body.server, null);
  const source = fs.readFileSync(path.resolve(__dirname, '../server/server.js'), 'utf8');
  assert.match(source, /function inviteIsUsable\(inv\) {\s*if \(inv\?\.serverId === NITRO_SERVER_ID\) return false;/);
  assert.match(source, /officialServer\.isOfficial\(s\)\|\|nitroServer\.isOfficial\(s\)/);
  assert.match(source, /channelForUser[^\n]+serverHasMember\(server,username\)/);
  assert.match(source, /sendReady[^\n]+serverHasMember\(server,username\)\)\.map\(serverForMemberView\)/);
});

const provision = (x, expectedUsername, ownerUserId = owner.id, save = () => {}) =>
  provisionOfficialServers({ data: x.data, save, expectedUsername, ownerUserId });

test('both official communities bootstrap only for an explicitly matching tracked owner', () => {
  let writes = 0;
  const x = setup();
  const save = () => { writes++; };
  assert.deepEqual(provision(x, '', owner.id, save), { status: 'disabled' });
  assert.deepEqual(provision(x, member.username, owner.id, save), { status: 'owner-mismatch' });
  assert.deepEqual(provision(x, owner.username, 'wrong-id', save), { status: 'owner-mismatch' });
  assert.equal(writes, 0);
  assert.deepEqual(provision(x, owner.username.toLowerCase(), owner.id, save),
    { status: 'ready', created: [SERVER_ID, NITRO_SERVER_ID], iconsAdded: [] });
  assert.deepEqual(x.data.servers.map(s => [s.id, s.owner, s.members, s.icon]), [
    [SERVER_ID, owner.username, [owner.username], '/icons/minecord-icon.svg'],
    [NITRO_SERVER_ID, owner.username, [owner.username], '/icons/minecord-nitro.svg']
  ]);
  assert.equal(x.send('', member).body.server.joined, false);
  assert.equal(x.sendNitro('', member).body.server, null);
  assert.deepEqual(provision(x, owner.username, owner.id, save),
    { status: 'ready', created: [], iconsAdded: [] });
  assert.equal(writes, 1);
});

test('existing canonical server preserves customized channels, icon, roles and memberships', () => {
  const x = setup();
  x.send('/create', owner);
  x.send('/join', member);
  const existing = x.data.servers[0];
  existing.name = 'MineCord Community Renamed';
  existing.channels.push({ id: 'custom-channel', name: 'custom-channel', type: 'voice' });
  existing.roles.push({ id: 'custom-role' });
  existing.memberRoles[member.username] = ['custom-role'];
  existing.icon = '/custom-existing-icon.png';
  const snapshot = structuredClone(existing);
  assert.deepEqual(provision(x, owner.username), { status: 'ready', created: [NITRO_SERVER_ID], iconsAdded: [] });
  assert.deepEqual(existing, snapshot);
});

test('same-name owner server, stale marker, or duplicate reservation causes no write', () => {
  const namesake = { id: 'legacy', name: '  MINECORD   NITRO ', owner: owner.username, members: [owner.username] };
  const x = setup({ servers: [namesake] });
  assert.deepEqual(provision(x, owner.username), { status: 'conflict', community: NITRO_SERVER_ID, reason: 'owner-namesake' });
  assert.equal(x.sendNitro('/create', owner).status, 409);
  assert.deepEqual(x.data.servers, [namesake]);
  const y = setup({ officialServer: { ownerId: owner.id } });
  assert.deepEqual(provision(y, owner.username), { status: 'conflict', community: SERVER_ID, reason: 'reserved-id' });
  const z = setup();
  z.send('/create', owner);
  z.data.servers.push(structuredClone(z.data.servers[0]));
  assert.deepEqual(provision(z, owner.username), { status: 'conflict', community: SERVER_ID, reason: 'reserved-id' });
  assert.equal(z.send('', member).body.server, null);
});

test('failed atomic provisioning rolls back both marker creation and existing icon changes', () => {
  const x = setup();
  x.send('/create', owner);
  delete x.data.servers[0].icon;
  const original = structuredClone(x.data);
  assert.throws(() => provision(x, owner.username, owner.id, () => { throw Error('save failed'); }), /save failed/);
  assert.deepEqual(x.data, original);
});

test('authenticated ready summaries match HTTP and do not reveal Nitro to ineligible accounts', () => {
  const x = setup({}, userId => userId === member.id);
  x.send('/create', owner);
  x.sendNitro('/create', owner);
  for (const user of [member, admin, newcomer, owner]) {
    const official = x.guards.availability(user);
    const nitro = x.nitro.availability(user);
    assert.deepEqual(official, x.send('', user).body);
    assert.deepEqual(nitro, x.sendNitro('', user).body);
    assert.ok(!Object.hasOwn(official.server, 'members'));
    if (user === admin || user === newcomer) assert.equal(nitro.server, null);
  }
  const server = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /type:'ready',maxCallParticipants:MAX_CALL_PARTICIPANTS,communities:\{official:officialServer\.availability\(data\.users\[username\]\),nitro:nitroServer\.availability\(data\.users\[username\]\)\}/);
});

test('server shortcuts render from readiness without waiting on two HTTP calls', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'official-server.js'), 'utf8');
  const buttons = { '[data-official-server]': {}, '[data-nitro-server]': {} };
  for (const button of Object.values(buttons)) button.addEventListener = () => {};
  let requests = 0;
  const window = { handle() {}, addEventListener() {} };
  vm.runInNewContext(source, {
    window, me: { id: member.id }, document: { querySelectorAll: key => [buttons[key]] },
    async fetch() { requests++; return { ok: true, json: async () => ({ server: null }) }; },
    AbortSignal
  });
  window.handle({ type: 'ready', communities: {
    official: { server: { canJoin: true, joined: false } },
    nitro: { server: null, canCreate: false }
  }});
  assert.equal(requests, 0);
  assert.equal(buttons['[data-official-server]'].hidden, false);
  assert.equal(buttons['[data-nitro-server]'].hidden, true);
  window.handle({ type: 'ready' }); // old server during rollout
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
});
