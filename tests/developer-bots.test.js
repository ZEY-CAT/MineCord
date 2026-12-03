const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { mountDeveloperBots } = require('../server/developer-bots');

test('developer tokens only post to one permitted channel and can be rotated or revoked', async (t) => {
  const app = express();
  app.use(express.json());
  const owner = { id: 'owner', username: 'Owner' }, peer = { id: 'peer', username: 'Peer' };
  const data = { users: { Owner: owner, Peer: peer }, messages: {},
    servers: [{ id: 's', name: 'Official', owner: 'Owner', members: ['Owner','Peer'],
      channels: [{ id: 'general', name: 'general', type: 'text' }, { id: 'other', name: 'other', type: 'text' }] }] };
  const events = [];
  mountDeveloperBots(app, { data,
    requireAuth(req, res, next) {
      req.minecordUser = data.users[req.get('x-fixture-user')];
      if (!req.minecordUser) return res.status(401).end();
      next();
    },
    originAllowed: req => req.get('x-fixture-csrf') === 'okay',
    needsOnboarding: () => false,
    canManage: (user, server) => server.owner === user.username,
    save() {}, createId: prefix => prefix + (events.length + 1),
    broadcast: (server, message) => events.push({server, message})
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const api = (path, { user, token, body, csrf=true } = {}) => fetch(origin + path, {
    headers: { ...(user ? {'x-fixture-user':user} : {}), ...(token ? {Authorization:'Bearer '+token} : {}),
      ...(body === undefined ? {} : {'Content-Type':'application/json'}),
      ...(csrf ? {'x-fixture-csrf':'okay'} : {}) },
    ...(body === undefined ? {} : {method:'POST', body:JSON.stringify(body)})
  });
  const create = '/api/developer/bots', deliver = '/api/bot/messages';
  const body = {name:'Greeter',serverId:'s',channelId:'general'};
  assert.equal((await api(create,{user:'Peer',body})).status,403);
  assert.equal((await api(create,{user:'Owner',body,csrf:false})).status,403);
  const result = await api(create,{user:'Owner',body});
  assert.equal(result.status,201);
  const {bot,token} = await result.json();
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.equal(JSON.stringify(data).includes(token),false);
  assert.equal((await (await api(create,{user:'Peer'})).json()).bots.length,0);
  assert.equal((await (await api(create,{user:'Owner'})).text()).includes('mcbot_'),false);
  assert.equal((await api(deliver,{user:'Owner',body:{...body,text:'not a bot'}})).status,401);
  assert.equal((await api(deliver,{token,body:{serverId:'s',channelId:'other',text:'Wrong channel'}})).status,403);
  assert.equal((await api(deliver,{token,body:{...body,text:'Welcome!'}})).status,201);
  assert.equal(events[0].message.item.botName,'Greeter');
  assert.notEqual(events[0].message.item.from,'Owner');
  assert.equal((await api(deliver,{token,body:{...body,text:'Too quickly'}})).status,429);
  assert.equal((await api(create+'/'+bot.id+'/rotate',{user:'Peer',body:{}})).status,404);
  const rotated = await (await api(create+'/'+bot.id+'/rotate',{user:'Owner',body:{}})).json();
  assert.notEqual(rotated.token,token);
  assert.equal((await api(deliver,{token,body:{...body,text:'Old token'}})).status,401);
  data.servers[0].owner='Peer';
  assert.equal((await api(deliver,{token:rotated.token,body:{...body,text:'Lost permission'}})).status,403);
  assert.equal((await api(create+'/'+bot.id+'/revoke',{user:'Owner',body:{}})).status,200);
  assert.equal((await api(deliver,{token:rotated.token,body:{...body,text:'Revoked'}})).status,401);
});
