const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renameOnboardingUser } = require('../server/onboarding-username');

test('onboarding handle claims preserve account identity and existing relationships', () => {
  const initial = {
    users: { Temporary: { id: 'stable-id', username: 'Temporary', oauth: { provider: 'google', id: 'provider-id' } } },
    friends: { 'Peer::Temporary': { a: 'Peer', b: 'Temporary', by: 'Peer', status: 'pending' } },
    servers: [{ owner: 'Temporary', members: ['Temporary', 'Peer'], memberRoles: { Temporary: ['role'] } }],
    groupDms: { group: { owner: 'Peer', members: ['Peer', 'Temporary'] } },
    messages: { 'dm:Peer::Temporary': [{ id: 'msg', from: 'Temporary', to: 'Peer', text: 'Temporary stays in the message body', editedAt: 30 }] },
    dmRead: { Peer: { 'dm:Peer::Temporary': 'msg' }, Temporary: { 'dm:Peer::Temporary': 'msg' } },
    mergedUsernames: { old: 'Temporary' }
  };
  const renamed = renameOnboardingUser(initial, 'Temporary', 'Block_Friend');
  assert.equal(renamed.users.Block_Friend.id, 'stable-id');
  assert.equal(renamed.users.Block_Friend.oauth.id, 'provider-id');
  assert.ok(initial.users.Temporary);
  assert.deepEqual(renamed.friends['Block_Friend::Peer'], { a: 'Block_Friend', b: 'Peer', by: 'Peer', status: 'pending' });
  assert.deepEqual(renamed.servers[0], { owner: 'Block_Friend', members: ['Block_Friend', 'Peer'], memberRoles: { Block_Friend: ['role'] } });
  assert.deepEqual(renamed.groupDms.group.members, ['Peer', 'Block_Friend']);
  const scope = 'dm:Block_Friend::Peer';
  assert.deepEqual(renamed.messages[scope], [{ id: 'msg', from: 'Block_Friend', to: 'Peer', text: 'Temporary stays in the message body', editedAt: 30 }]);
  assert.equal(renamed.dmRead.Peer[scope], 'msg');
  assert.equal(renamed.dmRead.Block_Friend[scope], 'msg');
  assert.equal(renamed.mergedUsernames.old, 'Block_Friend');
  assert.equal(renamed.mergedUsernames.temporary, 'Block_Friend');
});
