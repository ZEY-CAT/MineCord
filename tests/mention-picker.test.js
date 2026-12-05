'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mentionAt, matches } = require('../public/mention-picker');

test('mention suggestions use the token at the caret and replace the whole handle', () => {
  assert.deepEqual(mentionAt('hi @Alphonse bye', 6), { start: 3, end: 12, query: 'al' });
  assert.deepEqual(mentionAt('@', 1), { start: 0, end: 1, query: '' });
  for (const input of ['person@example', '@@buddy', '@name ', 'abc.@name', '漢@name', '@longlonglonglonglonglonglong']) {
    assert.equal(mentionAt(input, input.length), null);
  }
});

test('only current member handles appear, matched by username and visible display name', () => {
  const members = ['Alex_1', 'Buddy', 'Buddy', 'Self', 'everyone', 'Here', 'all', 'x!z', 'charlie'];
  const profiles = {
    Alex_1: { displayName: 'Alex' }, Buddy: { displayName: 'Alias' },
    Other: { displayName: 'Alias from another server' }
  };
  assert.deepEqual(matches(members, profiles, 'Self', 'al').map(item => item.username), ['Alex_1', 'Buddy']);
  assert.deepEqual(matches(members, profiles, 'Self', '').map(item => item.username), ['Alex_1', 'Buddy', 'charlie']);
});
