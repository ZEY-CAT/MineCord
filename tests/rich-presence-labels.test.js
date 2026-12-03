const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

test('friend labels use opted-in known games, preserve DND and offline, and expose only the visibility flag', () => {
  const source = readFileSync(path.resolve(__dirname, '../public/features.js'), 'utf8');
  const events = [], activity = {};
  const context = {
    activities: activity, presenceLabel: status => status === 'dnd' ? 'Do Not Disturb' : status,
    send: item => events.push(item), document: { visibilityState: 'hidden', addEventListener() {} }
  };
  const code = source.slice(source.indexOf('  const gameNames'), source.indexOf('  function renderOwnPresence'));
  const { richPresenceLabel, reportAppVisibility } = vm.runInNewContext(code + '\n({richPresenceLabel,reportAppVisibility})', context);
  const foreground = { appPresence: 'foreground' };
  assert.equal(richPresenceLabel('friend', foreground, 'online'), 'Online in MineCord');
  assert.equal(richPresenceLabel('friend', { appPresence:'background' }, 'away'), 'Away from tab');
  assert.equal(richPresenceLabel('friend', { appPresence:'off_app' }, 'offline'), 'Not on MineCord');
  activity.friend = { active:true, game:'java' };
  assert.equal(richPresenceLabel('friend', foreground, 'online'), 'Playing Minecraft Java');
  assert.equal(richPresenceLabel('friend', { ...foreground, manualPresence:'dnd' }, 'online'), 'Do Not Disturb');
  assert.equal(richPresenceLabel('friend', { ...foreground, manualPresence:'offline' }, 'online'), 'Not on MineCord');
  for (const game of ['https://private.example/game','constructor']) {
    activity.friend = { active:true, game };
    assert.equal(richPresenceLabel('friend', foreground, 'online'), 'Online in MineCord');
  }
  reportAppVisibility();
  assert.deepEqual({ ...events[0] }, { type:'app_visibility', visible:false });
});
