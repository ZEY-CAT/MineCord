const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRegisteredActivity,validRegisteredGame}=require('../server/registered-activity');

test('only known IDs and null are accepted; sessions are private',()=>{
 assert.equal(validRegisteredGame('roblox'),true);
 assert.equal(validRegisteredGame(null),true);
 for(const game of ['PowerShell.exe','C:/test',{},'__proto__',undefined])assert.equal(validRegisteredGame(game),false);
 const state=createRegisteredActivity(()=>1000);
 assert.equal(state.set('alice','cookie-fingerprint-one','roblox'),true);
 assert.equal(state.set('bob','do-not-expose-me','among-us'),true);
 assert.equal(state.set('alice','cookie-fingerprint-two',null),false);
 assert.deepEqual(state.read('alice'),{game:'roblox',startedAt:1000,lastSeenAt:1000,active:true,source:'registered'});
 assert.equal(state.read('bob').game,'among-us');
});

test('heartbeats preserve start time; logout, timeout and reappearance work independently',()=>{
 let now=1000;
 const state=createRegisteredActivity(()=>now);
 state.set('alice','one','roblox');
 now+=20000;
 assert.equal(state.set('alice','one','roblox'),false);
 assert.equal(state.read('alice').startedAt,1000);
 state.set('alice','two','fortnite');
 assert.equal(state.read('alice').game,'fortnite');
 assert.equal(state.set('alice','two',null),true);
 assert.equal(state.read('alice').game,'roblox');
 now+=35000;
 assert.equal(state.read('alice'),null);
 assert.deepEqual(state.expire(),['alice']);
 assert.equal(state.set('alice','one','roblox'),true);
 assert.equal(state.read('alice').startedAt,now);
 state.clear('alice');assert.equal(state.read('alice'),null);
});

test('standalone Windows sends only an edition and clears its own session', () => {
 assert.equal(validRegisteredGame('java'), true);
 assert.equal(validRegisteredGame('bedrock'), true);
 let now = 1000;
 const activity = createRegisteredActivity(() => now);
 activity.set('alice', 'other-device', 'roblox');
 now++;
 activity.set('alice', 'one-pc', 'bedrock');
 assert.equal(activity.read('alice').game, 'bedrock');
 assert.doesNotMatch(JSON.stringify(activity.read('alice')), /one-pc|other-device/);
 activity.set('alice', 'one-pc', null);
 assert.equal(activity.read('alice').game, 'roblox');
 now += 35_001;
 assert.equal(activity.read('alice'), null);
});
