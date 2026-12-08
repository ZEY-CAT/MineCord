const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { search, inbox } = require('../public/app-inbox-search');
const model = {
  me: { username: 'Me' }, peers: ['Alex', 'Me'], friends: ['Alex', 'Casey'],
  people: { Alex: { displayName: 'Alexandra' }, Stranger: { displayName: 'Secret stranger' } },
  unread: { Alex: 3, Casey: 0, Stranger: 9 }, latest: { Alex: { text: 'Bring a lantern' }, Stranger: { text: 'private bait' } },
  groups: [{ id: 'g', name: 'The Builders' }], groupUnread: { g: 2, stale: 10 }, groupLatest: {},
  servers: [{ id: 's', name: 'Overworld', channels: [{ id: 'c', name: 'Block talk', type: 'text' }, { id:'v', name:'Meeting room', type:'voice' }] }]
};
test('quick search covers existing and friend DMs, group chats and joined text channels', () => {
  assert.deepEqual(search(model, ' aLeXa ').map(row => row.id), ['Alex']);
  assert.deepEqual(search(model, 'overworld block').map(row => row.id), ['c']);
  assert.deepEqual(search(model, 'builders').map(row => row.id), ['g']);
  assert.deepEqual(search(model, 'casey').map(row => row.id), ['Casey']);
  assert.deepEqual(search(model, 'overworld').map(row => row.id), ['s', 'c']);
  assert.equal(search(model, 'meeting').length, 0);
});
test('last message matching is limited to known chats; roster members and stale unread keys never enter search', () => {
  assert.equal(search(model, 'lantern')[0].detail, 'Bring a lantern');
  assert.equal(search(model, 'private bait').length, 0);
  assert.equal(search(model, 'stranger').length, 0);
  assert.equal(search(model, 'stale').length, 0);
  assert(!search(model, '').some(row => row.id === 'Me'));
});
test('inbox derives unread from authorized chats only and does not expose invalid counts', () => {
  assert.deepEqual(inbox(model).map(row => [row.kind,row.id,row.unread]), [['dm','Alex',3],['group','g',2]]);
  assert.deepEqual(inbox({ ...model, unread:{ Alex: '3' }, groupUnread:{ g: Infinity } }), []);
});
test('classic script ignores pages without the toolbar mount', () => {
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/app-inbox-search'), 'utf8'), {
    document: { getElementById: () => null }
  });
});

test('opening search never normalizes recent-message text; name matches skip it too', () => {
  let normalizations = 0;
  const measured = {
    peers: ['Alex', 'Casey'],
    latest: {
      Alex: { text: { toString() { normalizations++; return 'Bring a lantern'; } } },
      Casey: { text: { toString() { normalizations++; return 'Build a bridge'; } } }
    }
  };
  assert.equal(search(measured, '').length, 2);
  assert.equal(normalizations, 0);
  assert.deepEqual(search(measured, 'casey').map(row => row.id), ['Casey']);
  assert.equal(normalizations, 1); // Only Alex's fallback needs message text.
  assert.equal(search(measured, 'casey bridge')[0].detail, 'Build a bridge');
});

test('inbox sorts stably by latest timestamp and reads it once per unread row', () => {
  let timestampReads = 0;
  const peerNames = ['A', 'B', 'C', 'D', 'E'];
  const dated = {
    peers: peerNames,
    unread: Object.fromEntries(peerNames.map(name => [name, 1])),
    latest: Object.fromEntries([5, 2, 4, 3, 4].map((at, index) => [
      peerNames[index], { get at() { timestampReads++; return at; } }
    ]))
  };
  assert.deepEqual(inbox(dated).map(row => row.id), ['A', 'C', 'E', 'D', 'B']);
  assert.equal(timestampReads, peerNames.length);
});
