'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mentionedUsers } = require('../server/channel-mentions');

test('mention parsing deduplicates real usernames, skips self, blocked peers, and mass pings', () => {
  const resolve = handle => ({ alice: 'Alice', bob: 'Bob', carol: 'Carol', daniel: 'Daniel',
    everyone: 'Everyone', here: 'Here', 'bob-builds': 'Bob-builds' })[handle];
  const options = { sender: 'Alice', resolve, canNotify: user => user !== 'Carol' };
  assert.deepEqual([...mentionedUsers('Hi @BOB, @Bob, @Carol @Alice @everyone @HERE (@Bob-builds)', options)], ['Bob', 'Bob-builds']);
  assert.deepEqual([...mentionedUsers('X@Bob.example @@Daniel é@Carol @bob_' + 'x'.repeat(30), options)], []);
  assert.equal(mentionedUsers('@abc @def @ghi @jkl @mno @pqr', { sender: 'zz', resolve: String, canNotify: () => true }).size, 5);
});
