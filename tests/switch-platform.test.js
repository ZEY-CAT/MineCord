'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const api = import('../public/switch/platform.mjs');

function events() {
  const listeners = new Map();
  return {
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    dispatch(name, event = {}) { for (const fn of [...(listeners.get(name) || [])]) fn(event); },
    count(name) { return listeners.get(name)?.size ?? 0; }
  };
}

function testDom() {
  const doc = Object.assign(events(), { visibilityState:'visible', body:{} });
  doc.activeElement = doc.body;
  const view = Object.assign(events(), { document:doc, getComputedStyle:element => element.style || {} });
  const children = [];
  const root = { ownerDocument:doc, contains:element => children.includes(element), querySelectorAll:() => children };
  const make = (name, left, top, options={}) => {
    const attrs = new Map(Object.entries(options.attrs || {}));
    const element = {
      name,
      tagName:options.tagName || 'BUTTON',
      tabIndex:Number(attrs.get('tabindex') ?? 0),
      style:options.style,
      isContentEditable:options.contentEditable,
      disabled:options.disabled || false,
      clicks:0,
      closest:() => options.hidden ? {} : null,
      hasAttribute:key => attrs.has(key),
      getAttribute:key => attrs.get(key),
      setAttribute(key,value) { attrs.set(key,value); if(key==='tabindex') this.tabIndex=Number(value); },
      focus() { doc.activeElement = this; },
      click() { this.clicks += 1; },
      getBoundingClientRect:() => ({ left, top, width:options.width ?? 64, height:options.height ?? 44 })
    };
    children.push(element);
    return element;
  };
  const emitKey = (key, init={}) => {
    const event = {key, target:doc.activeElement, timeStamp:0, preventDefault() { this.defaultPrevented=true; }, ...init};
    view.dispatch('keydown',event);
    return event;
  };
  let id = 0;
  const scheduled = new Map();
  let gamepads = [];
  const frame = (time) => {
    const pair = [...scheduled.entries()][0];
    assert.ok(pair, 'expected controller frame');
    scheduled.delete(pair[0]);
    pair[1](time);
  };
  const adapters = {
    window:view,
    root,
    navigator:{ getGamepads:() => gamepads },
    requestFrame:fn => { scheduled.set(++id,fn); return id; },
    cancelFrame:task => scheduled.delete(task)
  };
  return {doc,view,root,make,emitKey,frame,scheduled,adapters,setGamepads:next=>{gamepads=next;}};
}

function pad(index=0,mapping='standard') {
  return {index,mapping,connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
}

test('directional navigation stays in its half-plane and favors aligned targets', async () => {
  const {directionalNeighbor} = await api;
  const {make} = testDom();
  const current = make('current',100,100);
  const aligned = make('aligned',260,104);
  const diagonal = make('diagonal',160,265);
  const directlyBelow = make('below',103,200);
  assert.equal(directionalNeighbor(current,[current,aligned,diagonal,directlyBelow],'right'),aligned);
  assert.equal(directionalNeighbor(current,[current,aligned,diagonal,directlyBelow],'down'),directlyBelow);
  assert.equal(directionalNeighbor(current,[current,aligned,diagonal,directlyBelow],'left'),null);
  assert.equal(directionalNeighbor(current,[aligned],'bogus'),null);
});

test('keyboard wraps control handling, skips hidden/disabled controls, and preserves typing', async () => {
  const {createControllerNavigation} = await api;
  const fx = testDom();
  const start = fx.make('start',0,0);
  fx.make('hidden',90,0,{hidden:true});
  fx.make('disabled',110,0,{disabled:true});
  fx.make('aria-disabled',150,0,{attrs:{'aria-disabled':'true'}});
  fx.make('not-tabular',175,0,{attrs:{tabindex:'-1'}});
  const next = fx.make('next',200,0);
  const last = fx.make('last',300,0);
  const input = fx.make('input',200,100,{tagName:'INPUT'});
  const back = [];
  const nav = createControllerNavigation({...fx.adapters,onBack:event=>back.push(event)});
  assert.equal(nav.start(),true);
  assert.equal(nav.start(),false);
  assert.equal(fx.emitKey('ArrowRight').defaultPrevented,true);
  assert.equal(fx.doc.activeElement,start);
  fx.emitKey('ArrowRight',{timeStamp:10});
  assert.equal(fx.doc.activeElement,next);
  fx.emitKey('ArrowRight',{timeStamp:50,repeat:true});
  assert.equal(fx.doc.activeElement,next);
  fx.emitKey('ArrowRight',{timeStamp:410,repeat:true});
  assert.equal(fx.doc.activeElement,last);
  fx.emitKey('Enter');
  fx.emitKey('Enter',{repeat:true});
  assert.equal(last.clicks,1);
  input.focus();
  assert.notEqual(fx.emitKey('ArrowLeft').defaultPrevented,true);
  assert.notEqual(fx.emitKey('Enter').defaultPrevented,true);
  assert.equal(fx.doc.activeElement,input);
  fx.emitKey('Escape');
  assert.equal(back[0].source,'keyboard');
  assert.equal(back[0].activeElement,input);
  const elsewhere = {};
  assert.notEqual(fx.emitKey('ArrowDown',{target:elsewhere}).defaultPrevented,true);
  assert.equal(nav.stop(),true);
  assert.equal(fx.view.count('keydown'),0);
  assert.equal(fx.doc.count('visibilitychange'),0);
  assert.equal(fx.scheduled.size,0);
});

test('standard gamepad uses deadzone, held repeat, activation edges and first-discovery safety', async () => {
  const {createControllerNavigation} = await api;
  const fx = testDom();
  const row = Array.from({length:5},(_,i)=>fx.make('item'+i,i*100,0));
  row[0].focus();
  const gamepad = pad();
  fx.setGamepads([gamepad]);
  const back = [];
  const nav = createControllerNavigation({...fx.adapters,onBack:action=>back.push(action)});
  nav.start();
  gamepad.buttons[0].pressed = true;
  fx.frame(0);
  assert.equal(row[0].clicks,0);
  gamepad.buttons[0].pressed = false;
  gamepad.axes[0] = 0.50;
  fx.frame(40);
  assert.equal(fx.doc.activeElement,row[0]);
  gamepad.axes[0] = 0.73;
  fx.frame(100);
  assert.equal(fx.doc.activeElement,row[1]);
  gamepad.axes[0] = 0.43;
  fx.frame(470);
  assert.equal(fx.doc.activeElement,row[1]);
  fx.frame(490);
  assert.equal(fx.doc.activeElement,row[2]);
  fx.frame(610);
  assert.equal(fx.doc.activeElement,row[3]);
  gamepad.axes[0] = 0.2;
  fx.frame(730);
  assert.equal(fx.doc.activeElement,row[3]);
  gamepad.buttons[0].pressed = true;
  fx.frame(740);
  fx.frame(780);
  assert.equal(row[3].clicks,1);
  gamepad.buttons[0].pressed = false;
  gamepad.buttons[1].value = 0.8;
  fx.frame(790);
  fx.frame(825);
  assert.equal(back.length,1);
  assert.equal(back[0].source,'gamepad');
  gamepad.buttons[1].value = 0;
  gamepad.buttons[14].pressed = true;
  fx.frame(900);
  assert.equal(fx.doc.activeElement,row[2]);
  nav.stop();
});

test('navigation sleeps when disconnected or hidden and resumes through browser events', async () => {
  const {createControllerNavigation} = await api;
  const fx = testDom();
  const item = fx.make('first',0,0);
  item.focus();
  const nav = createControllerNavigation(fx.adapters);
  nav.start();
  fx.setGamepads([pad(1,'')]); // Unknown mapping has no safe activate/back assumptions.
  fx.frame(0);
  assert.equal(fx.scheduled.size,0);
  fx.setGamepads([pad(2)]);
  fx.view.dispatch('gamepadconnected');
  assert.equal(fx.scheduled.size,1);
  fx.frame(15);
  assert.equal(fx.scheduled.size,1);
  fx.doc.visibilityState='hidden';
  fx.doc.dispatch('visibilitychange');
  assert.equal(fx.scheduled.size,0);
  fx.doc.visibilityState='visible';
  fx.doc.dispatch('visibilitychange');
  assert.equal(fx.scheduled.size,1);
  fx.setGamepads([]);
  fx.frame(30);
  assert.equal(fx.scheduled.size,0);
  nav.stop();
});

test('injected controller values are allowlisted, and an unavailable adapter falls back to standard gamepads', async () => {
  const {createControllerNavigation} = await api;
  const fx = testDom();
  const a = fx.make('a',0,0);
  const b = fx.make('b',100,0);
  a.focus();
  let state = { direction:'script',activate:'true' };
  const native = {readController:()=>state};
  const nav = createControllerNavigation({...fx.adapters,platform:native});
  nav.start();
  fx.frame(0);
  assert.equal(a.clicks,0);
  state={direction:'right'};
  fx.frame(25);
  assert.equal(fx.doc.activeElement,b);
  state=undefined;
  const browser = pad();
  browser.buttons[14].pressed=true;
  fx.setGamepads([browser]);
  fx.frame(50);
  assert.equal(fx.doc.activeElement,a);
  nav.stop();
});

test('onscreen text accepts only named non-secret purposes, clamps Unicode input and handles cancellations', async () => {
  const {createTextInput} = await api;
  const requests = [];
  const native = {
    requestText: async request => {
      requests.push(['native',request]);
      if (request.purpose === 'search') return undefined;
      if (request.purpose === 'message') return '😀\nA\u0000B';
      return null;
    }
  };
  const {request} = createTextInput({
    platform:native,
    browserPrompt:request => {requests.push(['browser',request]); return 'H\ri\n😀too much';}
  });
  await assert.rejects(request({purpose:'password',initialValue:'not forwarded'}),RangeError);
  assert.equal(requests.length,0);
  assert.equal(await request({purpose:'search',initialValue:'wel\ncome',maxLength:3}),'Hi😀');
  assert.deepEqual(requests[0][1],{ purpose:'search',label:'Search MineCord',initialValue:'wel',maxLength:3 });
  assert.equal(requests[1][0],'browser');
  assert.equal(await request({purpose:'message',maxLength:3}),'😀\nA');
  assert.equal(await request({purpose:'username'}),null);
  assert.equal(requests.filter(([kind])=>kind==='browser').length,1);
  const withFallback = createTextInput({ platform:{ requestText:()=>Promise.reject(new Error('not supported')) },
    window:{prompt:()=> 'fallback'} });
  assert.equal(await withFallback.request({purpose:'message'}),'fallback');
});
