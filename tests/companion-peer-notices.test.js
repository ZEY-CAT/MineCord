'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const body = fs.readFileSync(path.join(__dirname, '../public/companion.js'), 'utf8');
const source = body.slice(body.indexOf('  function safeCueId('), body.indexOf('  function currentOnlineUsers('));
function fixture() {
  const shows = [], posted = [], timers = new Map();
  let serial = 0;
  const context = vm.createContext({
    preferences: {reactionsEnabled:true,resting:false,overlayEnabled:true,overlayShowNames:false},
    accountId:'fixture-account',overlayMode:false,
    activePet:()=>true,pausedByGame:()=>false,desktopOverlayAvailable:()=>true,
    channel:{postMessage:message=>posted.push(JSON.parse(JSON.stringify(message)))},
    action:()=>{},bubble:(text,priority)=>shows.push([text,priority]),
    setTimeout:(fn,ms)=>{assert.equal(ms,2400);timers.set(++serial,fn);return serial;},
    clearTimeout:timer=>timers.delete(timer)
  });
  const helpers = vm.runInContext(`
    let peerNoticeTimer=0,pendingPeerNotices=[],overflowPeerNotices=0;
    const seenPeerNotices=new Set();
    ${source}
    ({incomingPeerCue,sendPeerNotice,dismissQueuedPeerCall,clearPeerNotices})
  `, context);
  const tick=()=>{const [id,fn]=[...timers.entries()][0];timers.delete(id);fn();};
  return { ...helpers, context, shows, posted, tick };
}
test('sender comes from the actual authenticated packet, not its message body, history or inactive channel', () => {
  const {incomingPeerCue} = fixture();
  const json = inputs => JSON.parse(JSON.stringify(incomingPeerCue(...inputs)));
  const dm = {type:'dm',message:{id:'dm_1',from:'Misty',to:'Zayn',text:'private'}};
  assert.deepEqual(json([dm,'Zayn','']),{kind:'message',id:'dm_1',sender:'Misty'});
  assert.equal(incomingPeerCue(dm,'Other',''),null);
  assert.equal(incomingPeerCue({...dm,message:{...dm.message,from:'zayn'}},'Zayn'),null);
  assert.equal(incomingPeerCue({...dm,message:{...dm.message,from:'<svg>'}},'Zayn'),null);
  assert.equal(incomingPeerCue({type:'dm_history',messages:[dm.message]},'Zayn'),null);
  const channel = {type:'message',scope:'server:visible',item:{id:'msg42',from:'Misty',text:'private'}};
  assert.equal(incomingPeerCue(channel,'Zayn','server:other'),null);
  assert.equal(incomingPeerCue(channel,'Zayn','server:visible').sender,'Misty');
  assert.equal(incomingPeerCue({type:'group_dm_message',message:{id:'gdm1',from:'Teammate'}},'Zayn').sender,'Teammate');
  assert.equal(incomingPeerCue({type:'incoming_call',from:'Misty',callId:'call12'},'Zayn').kind,'call');
});
test('real cues dedupe, calls jump queued messages without interrupting the current cue, expired calls are removed', () => {
  const fx = fixture();
  const first={kind:'message',id:'dm1',sender:'Misty',body:'private'};
  fx.sendPeerNotice(first);
  fx.sendPeerNotice(first);
  fx.sendPeerNotice({kind:'message',id:'dm2',sender:'Fox'});
  fx.sendPeerNotice({kind:'call',id:'c0',sender:'Misty'});
  fx.sendPeerNotice({kind:'call',id:'c1',sender:'Misty'});
  fx.dismissQueuedPeerCall('c0');
  assert.deepEqual(fx.shows,[['You got a new message from Misty',true]]);
  fx.tick(); fx.tick();
  assert.deepEqual(fx.shows,[
    ['You got a new message from Misty',true],['Misty is calling',true],['You got a new message from Fox',true]
  ]);
  assert.ok(fx.posted.every(item=>!JSON.stringify(item).includes('private')));
  assert.ok(fx.posted.every(item=>item.notice.sender===''));
});
test('desktop sender disclosure is opt-in, account-scoped and bounded to cue fields', () => {
  const fx=fixture();
  fx.context.preferences.overlayShowNames=true;
  fx.sendPeerNotice({kind:'call',id:'c2',sender:'Misty',text:'secret'});
  assert.deepEqual(fx.posted,[{type:'companion-notice',accountId:'fixture-account',notice:{kind:'call',id:'c2',sender:'Misty'}}]);
  fx.context.preferences.reactionsEnabled=false;
  fx.sendPeerNotice({kind:'call',id:'c3',sender:'Misty'});
  assert.equal(fx.posted.length,1);
  assert.match(body,/id="minecordPetVisibilityHelp"[^>]*>The in-app pet stays inside MineCord/);
  assert.match(body,/message.accountId === accountId && message.notice/);
});

test('native string errors map to actionable status without leaking arbitrary payloads or paths', () => {
  const source = body.slice(body.indexOf('  function desktopPetError('), body.indexOf('  function desktopPetStatus('));
  const desktopPetError = vm.runInNewContext(source + '\ndesktopPetError');
  assert.match(desktopPetError('The desktop pet could not be made click-through.', 'enable'), /click-through safely/);
  assert.match(desktopPetError('Command set_companion_overlay not allowed by ACL','enable'), /Update the MineCord desktop app/);
  assert.match(desktopPetError('The desktop pet could not be closed.', 'disable'), /still on/);
  assert.doesNotMatch(desktopPetError('Failure in C:\\Users\\example\\secret.txt', 'enable'), /example|secret|Users/);
  assert.match(body, /preferences\.overlayEnabled = previous;\s*publishOverlayState\(previous\);/);
});
