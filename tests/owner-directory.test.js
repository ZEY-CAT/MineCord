const {test} = require('node:test');
const assert = require('node:assert/strict');
const {directoryRows, searchRows} = require('../public/owner-directory');
const source = {
  username: 'redstone', displayName: 'Oak Builder', roleLabel: 'Moderator', role: 'moderator', title: 'Founder', banned: true, avatar: 'https://example.test/tracking',
  passwordHash: 'secret', oauthAccounts: ['secret'], email: 'example@example.com', ip: '127.0.0.1',
  id: 'not-shown', messages: ['secret'], lastDevice: 'secret'
};
test('directory displays only safe profile summaries', () => {
  assert.deepEqual(directoryRows([source]), [{username:'redstone', displayName:'Oak Builder', role:'Moderator', title:'Founder', roleKey:'moderator', banned:true}]);
  assert.deepEqual(directoryRows([null, {}, {username:'sample'}]), [{ username:'sample', displayName:'sample', role:'Member',title:'',roleKey:'',banned:false }]);
});
test('owner search matches names and usernames loosely, never secret data', () => {
  const rows = directoryRows([source, {username:'alex', displayName:'Torch Builder'}]);
  assert.equal(searchRows(rows, '  OAK redSTONE  ').length, 1);
  assert.equal(searchRows(rows, 'builder').length, 2);
  assert.equal(searchRows(rows, 'secret').length, 0);
  assert.equal(searchRows(rows, 'example.com').length, 0);
});
