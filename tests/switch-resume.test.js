'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/switch/app.js'), 'utf8');

test('controller and authenticated chat resume only when the preview is visible and online', async () => {
  const { wireSwitchResume } = await import('../public/switch/resume.mjs');
  const view = new EventTarget();
  view.navigator = { onLine: true };
  const document = new EventTarget();
  document.hidden = false;
  let eligible = true;
  const actions = [];
  const detach = wireSwitchResume({
    view, document, canResume: () => eligible,
    controller: { start: () => actions.push('controller start'), stop: () => actions.push('controller stop') },
    resume: () => actions.push('resume chat'),
    suspend: () => actions.push('suspend chat')
  });
  const event = (target, type) => target.dispatchEvent(new Event(type));
  event(view, 'pagehide');
  event(view, 'online');
  assert.deepEqual(actions, ['controller stop', 'suspend chat']);
  document.hidden = true;
  event(view, 'pageshow');
  assert.equal(actions.at(-1), 'controller start');
  view.navigator.onLine = false;
  document.hidden = false;
  event(document, 'visibilitychange');
  assert.equal(actions.at(-1), 'controller start');
  event(view, 'offline');
  assert.equal(actions.at(-1), 'suspend chat');
  view.navigator.onLine = true;
  event(view, 'online');
  assert.equal(actions.at(-1), 'resume chat');
  eligible = false;
  event(document, 'visibilitychange');
  assert.equal(actions.filter(action => action === 'resume chat').length, 1);
  detach();
  event(view, 'pagehide');
  assert.equal(actions.at(-1), 'resume chat');
});

function harness({ identity = { id: 'alice' }, failHistory = false } = {}) {
  const start = source.indexOf('function discardSession()');
  const end = source.indexOf('function openConversation(', start);
  assert.ok(start >= 0 && end > start);
  const target = Object.freeze({ kind:'dm', username:'bob', title:'Bob' });
  const account = { id:'alice' };
  const draft = new Map([['dm:bob', 'unfinished build plan']]);
  const histories = new Map([['dm:bob', [{ id:'1', text:'Hi' }]]]);
  const calls = [];
  const document = { activeElement:{}, body:{} };
  const reconnect = {};
  const script = source.slice(start, end) +
    '\n({ startAccount, state:()=>({active,user,ready,connected}) })';
  const model = vm.runInNewContext(script,{
    user:account, connected:false, active:target, ready:{ me:account },
    generation:0, reconnecting:null, connectingGeneration:-1, signingOut:false,
    resumeQueued:false, pendingSend:null, drafts:draft, histories, document,
    reconnect, updateReconnect(){}, render:async()=>{calls.push('render');},
    announce(message){calls.push(message);},
    go(route){calls.push('route:'+route);},
    api:{
      me:async()=>{calls.push('verify cookie');return identity;},
      connect:async id=>{calls.push('connect:'+id);return { me:account };},
      disconnect(){calls.push('disconnect');},
      history(conversation){calls.push(['history',conversation]);if(failHistory)throw Error('no access');},
      sendMessage(){throw Error('a resume must not send a message');}
    }
  });
  return { ...model, calls, draft, target, histories };
}

test('reconnecting the same account refreshes the open conversation without replacing its focused composer or sending the draft',async()=>{
  const model = harness();
  const first = model.startAccount();
  assert.equal(model.startAccount(), first);
  await first;
  assert.equal(model.state().active, model.target);
  assert.equal(model.draft.get('dm:bob'),'unfinished build plan');
  assert.deepEqual(model.calls.filter(x=>typeof x==='string'),[
    'Connecting to MineCord…','verify cookie','connect:alice','Connected to MineCord.'
  ]);
  assert.deepEqual(model.calls.at(-1),['history',model.target]);
});

test('expired or switched sessions clear private in-memory chat state without opening a socket',async()=>{
  for(const identity of [null,{id:'other'}]){
    const model = harness({identity});
    await model.startAccount();
    assert.equal(model.state().user,null);
    assert.equal(model.state().active,null);
    assert.equal(model.histories.size,0);
    assert.equal(model.draft.size,0);
    assert.ok(model.calls.includes('route:home'));
    assert.ok(!model.calls.some(call=>typeof call==='string'&&call.startsWith('connect:')));
  }
});
