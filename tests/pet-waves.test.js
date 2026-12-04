const test = require('node:test');
const assert = require('node:assert/strict');
const {createPetWaves} = require('../server/pet-waves');

test('pet waves are silent unless the recipient opted in and is an accepted friend; sender identity is server-supplied', () => {
  let time = 0;
  const users = {alice:{id:'a'}, bob:{id:'b'}, charlie:{id:'c',companionPreferences:{friendWavesEnabled:true}}};
  const sent = [];
  const wave = createPetWaves({getUser:name=>users[name],canonicalUsername:name=>name.toLowerCase(),
    isAcceptedFriend:(a,b)=>a==='alice'&&b==='bob',notify:(...args)=>sent.push(args),now:()=>time});
  wave('alice','charlie');
  wave('alice','alice');
  wave('alice',{username:'bob'});
  assert.equal(wave('alice','bob'), undefined);
  assert.deepEqual(sent, []);
  users.bob.companionPreferences = {friendWavesEnabled:true};
  wave('alice','bob');
  assert.deepEqual(sent, []);
  time += 30_000;
  wave('alice','BoB');
  assert.deepEqual(sent, [['bob',{type:'pet_wave',from:'alice'}]]);
});
test('wave limits follow both sender and recipient across different friendships', () => {
  let time = 0;
  const sent = [];
  const wave = createPetWaves({getUser:id=>({id,companionPreferences:{friendWavesEnabled:true}}),canonicalUsername:name=>name,
    isAcceptedFriend:()=>true,notify:(...args)=>sent.push(args),now:()=>time});
  wave('alice','bob');
  wave('alice','charlie');
  wave('charlie','bob');
  assert.equal(sent.length, 1);
  time += 30_000;
  wave('charlie','bob');
  assert.equal(sent.length, 2);
});
