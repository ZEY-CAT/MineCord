'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '../public/companion.js'), 'utf8');

test('the companion chooser wraps allowed appearances and saves only the existing skin preference', () => {
  const recorded = [];
  const preferences = {skin:'slime', enabled:false, overlayEnabled:false};
  const status = {textContent:'Boop!'};
  const source = script.slice(script.indexOf('  function choosePet('), script.indexOf('  function render()'));
  const {choosePet,selectRelativePet} = vm.runInNewContext(source + '\n({choosePet,selectRelativePet})', {
    skins:{slime:{},fox:{},misty:{}},
    preferences,
    resetMood:()=>recorded.push('reset'),
    save:field=>recorded.push(field),
    render:()=>recorded.push('render'),
    document:{getElementById:id=>{assert.equal(id,'minecordPetActionStatus');return status;}}
  });
  selectRelativePet(-1);
  assert.equal(preferences.skin,'misty');
  assert.equal(status.textContent,'');
  selectRelativePet(1);
  assert.equal(preferences.skin,'slime');
  choosePet('constructor');
  choosePet('slime');
  assert.equal(preferences.skin,'slime');
  assert.deepEqual(recorded,['reset','skin','render','reset','skin','render']);
  assert.equal(preferences.enabled,false);
  assert.equal(preferences.overlayEnabled,false);
});

test('preview feedback goes to the local live region instead of an opted-out floating pet', () => {
  const source = script.slice(script.indexOf('  function bubble('), script.indexOf('  function react('));
  const status = {};
  const calls = [];
  const bubble = {classList:{add:()=>calls.push('visible'),remove:()=>{}}};
  const menu = {hidden:false};
  const showBubble = vm.runInNewContext(source + '\nbubble', {
    menu, overlayMode:false, bubbleTimer:0, peerNoticeTimer:0,
    document:{getElementById:id=>id==='minecordPetActionStatus' ? status : bubble},
    clearTimeout:()=>{}, setTimeout:fn=>{calls.push('timer');return 1;}
  });
  showBubble('Zzz…');
  assert.equal(status.textContent,'Zzz…');
  assert.equal(bubble.textContent,undefined);
  assert.deepEqual(calls,[]);
  menu.hidden=true;
  showBubble('Boop!');
  assert.equal(bubble.textContent,'Boop!');
  assert.deepEqual(calls,['visible','timer']);
});
