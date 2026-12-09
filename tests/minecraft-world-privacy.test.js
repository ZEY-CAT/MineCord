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
