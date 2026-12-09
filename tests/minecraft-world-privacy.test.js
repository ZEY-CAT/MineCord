'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { gamesRoutes } = require('../server/games');
function directoryFor(data) {
  let route;
  const app = Object.fromEntries(['get','post','delete','patch'].map(method => [method, (path, _auth, handler) => {
    if (path === '/api/games/worlds/discover') route = handler;
  }]));
  gamesRoutes(app, { data, requireAuth() {}, originAllowed() { return true; } });
  return (username, edition) => {
    let body;
    route({ minecordUser: { username }, query: { edition } }, { json(value) { body = value; } });
    return body.worlds;
  };
}

test('world discovery returns only the account’s own bookmarks and received copies', () => {
  const make = (owner, id, extra) => ({
    owner, id, edition: 'java', name: id, address: 'play.example.com', ...extra
  });
  const mine = make('alice', 'mine');
  const received = make('alice', 'received', {
    sharedFrom: 'original', sharedBy: 'bob', edition: 'bedrock', port: 19133
  });
  const data = {
    friends: { 'alice::bob': { a: 'alice', b: 'bob', status: 'accepted' } },
    gameServers: [mine, received, received, make('bob', 'original'),
      make('bob', 'sent', { sharedFrom: 'mine', sharedBy: 'alice' }),
      make('other', 'unrelated')]
  };
  const read = directoryFor(data);
  assert.deepEqual(read('alice').map(s => s.id), ['mine', 'received']);
  assert.deepEqual(read('alice', 'bedrock').map(s => s.id), ['received']);
  assert.deepEqual(read('bob').map(s => s.id), ['original', 'sent']);
  assert.deepEqual(read('no_bookmarks'), []);
});

test('bookmark sharing is accepted-friend only, private by default, and retry safe', () => {
  const routes = new Map();
  const app = Object.fromEntries(['get', 'post', 'delete', 'patch'].map(method => [
    method, (path, _auth, handler) => routes.set(path, handler)
  ]));
  const original = {
    id: 'gs-abc-1234abcd', owner: 'alice', edition: 'java', name: 'Friends World',
    address: 'play.example.com', port: 25566, notes: 'owner-only notes'
  };
  const data = {
    users: { alice: {username:'alice'}, bob: {username:'bob'}, other: {username:'other'} },
    friends: { 'alice::bob': { a: 'alice', b: 'bob', status: 'accepted' } },
    gameServers: [original],
  };
  let failed = false;
  gamesRoutes(app, {
    data, requireAuth() {}, originAllowed: req => req.allowed,
    save() { if (failed) throw new Error('test save failed'); }
  });
  const route = routes.get('/api/games/servers/:serverId/share-bookmark');
  const call = (username, target, id = original.id, allowed = true) => {
    let code = 200, result;
    const res = {
      set(key, value) { assert.equal(key + '=' + value, 'Cache-Control=no-store'); },
      status(value) { code = value; return res; },
      json(value) { result = value; return res; }
    };
    route({ minecordUser: { username }, params: { serverId: id }, body: { username: target }, allowed }, res);
    return [code, result];
  };
  assert.equal(call('alice', 'other')[0], 403);
  assert.equal(call('alice', 'bob', original.id, false)[0], 403);
  assert.equal(call('other', 'bob')[0], 404);
  failed = true;
  assert.equal(call('alice', 'bob')[0], 503);
  assert.equal(data.gameServers.length, 1);
  failed = false;
  assert.deepEqual(call('alice', 'BOB'), [201, { shared: true, alreadyShared: false }]);
  assert.deepEqual(data.gameServers.map(s => s.notes), ['owner-only notes', '']);
  const received = data.gameServers[1];
  assert.equal(received.owner, 'bob');
  assert.equal(received.address, 'play.example.com');
  assert.equal(call('bob', 'alice', received.id)[0], 404);
  received.notes = 'recipient-only notes';
  assert.deepEqual(call('alice', 'bob'), [200, { shared: true, alreadyShared: true }]);
  assert.equal(data.gameServers.length, 2);
  assert.equal(received.notes, 'recipient-only notes');
});
