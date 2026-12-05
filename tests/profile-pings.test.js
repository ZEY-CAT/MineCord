'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {createProfilePings} = require('../server/profile-pings');

function fixture() {
  const notices = [];
  const users = new Map(['alice','bob','carol','dan','owner','bot'].map(username =>
    [username,{id:username,username,isBot:username==='bot',available:true}]));
  const pairs = new Set(['alice:bob','alice:carol','alice:owner','alice:bot','bob:dan']);
  let now = 0, permitOwner = false, blocked = false;
  const ping = createProfilePings({
    getUser:username=>users.get(username),
    canonicalUsername:value=>users.has(value.toLowerCase())?value.toLowerCase():null,
    isAcceptedFriend:(a,b)=>pairs.has([a,b].sort().join(':')),
    isAvailable:recipient=>recipient.available,
    canPingOwner:(sender,recipient)=>recipient.username!=='owner'||permitOwner,
    isBlocked:()=>blocked,
    notify:(to,event)=>notices.push({to,event}),
    now:()=>now
  });
  return {ping,notices,users,advance:ms=>now+=ms,allowOwner:()=>permitOwner=true,block:()=>blocked=true};
}

test('profile ping is a nudge only, delivered to accepted available friends', () => {
  const f = fixture();
  for (const [from,to] of [['alice','alice'],['dan','alice'],['alice','unknown'],['alice','bot'],['bot','alice'],['alice','owner']]) {
    assert.equal(f.ping(from,to),false);
  }
  f.users.get('bob').available=false;
  assert.equal(f.ping('alice','bob'),false);
  f.users.get('bob').available=true;
  assert.equal(f.ping('alice','BOB'),true);
  assert.deepEqual(f.notices,[{to:'bob',event:{type:'profile_ping',from:'alice'}}]);
  f.advance(30_000);
  f.block();
  assert.equal(f.ping('alice','bob'),false);
});

test('ping limits both sender and recipient across different friends; duplicates do not deliver twice', () => {
  const f = fixture();
  assert.equal(f.ping('alice','bob'),true);
  assert.equal(f.ping('alice','bob'),false);
  assert.equal(f.ping('alice','carol'),false);
  assert.equal(f.ping('dan','bob'),false);
  assert.equal(f.notices.length,1);
  f.advance(30_000);
  assert.equal(f.ping('dan','bob'),true);
  f.allowOwner();
  assert.equal(f.ping('alice','owner'),true);
  assert.equal(f.notices.length,3);
});

test('profile Ping uses a separate authenticated endpoint from message and wave actions', () => {
  const server=readFileSync(require.resolve('../server/server.js'),'utf8');
  const ui=readFileSync(require.resolve('../public/app-profile-actions.js'),'utf8');
  const endpoint=server.split("app.post('/api/profile/ping',requireAuth,")[1]?.split('const CHAT_SEND_TYPES')[0];
  assert.ok(endpoint);
  assert.match(endpoint,/originAllowed\(req\)/);
  assert.match(endpoint,/needsGuidelines\(sender/);
  assert.doesNotMatch(endpoint,/persistChatSend|data\.messages|appendChatMessage/);
  assert.match(ui,/label: 'Ping'/);
  assert.match(ui,/fetch\('\/api\/profile\/ping'/);
  assert.match(ui,/message\.type === 'profile_ping'/);
});
