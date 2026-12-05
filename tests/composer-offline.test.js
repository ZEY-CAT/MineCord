const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { createComposer } = require('../public/chat-composer');

function setup() {
  const input = {value:'  draft  '}, status = {}, sent = [];
  const button = {textContent: 'Send', setAttribute(name,value){ this[name] = value; }};
  let connected = false, timer, key = 'dm:friend';
  const composer = createComposer({
    input,status,button,
    target: () => ({key, packet:{type:'dm',to:'friend'}}),
    send: packet => connected && !!sent.push(packet),
    clock: {setTimeout(callback) { timer = callback; return 1; }, clearTimeout() {timer = null;}}
  });
  composer.syncTarget();
  const form = {onsubmit: composer.submit};
  return {input,status,button,sent,composer, click: () => form.onsubmit({preventDefault(){}}),
    connect: () => {connected = true;}, timeout:()=>timer?.(), switchTo:newKey=>{key = newKey; composer.syncTarget();},
    result: (ok,id=sent.at(-1).clientMessageId) => composer.result({type:'message_send_result',clientMessageId:id,ok,error:'Permission denied'})};
}
test('send button only clears the same draft after matching confirmation, not offline or at socket enqueue', () => {
  const html = readFileSync('public/index.html','utf8');
  assert.match(html, /id="composerStatus"[^>]+role="status"/);
  assert.match(html, /\$\('composer'\)\.onsubmit = chatComposer\.submit/);
  const f = setup();
  f.click();
  assert.equal(f.sent.length,0);
  assert.equal(f.input.value, '  draft  ');
  assert.match(f.status.textContent, /reconnect/);
  f.connect(); assert.equal(f.sent.length,0);
  f.click(); f.click(); assert.equal(f.sent.length,1);
  assert.equal(f.input.value,'  draft  ');
  f.result(true,'999');
  assert.equal(f.input.value,'  draft  ');
  f.result(true);
  assert.equal(f.input.value,'');
});
test('permission rejection, socket disconnect, and timeout preserve the draft without retrying', () => {
  const f = setup(); f.connect();
  f.click(); f.result(false);
  assert.equal(f.input.value,'  draft  ');
  assert.equal(f.status.textContent, 'Permission denied');
  f.click(); f.composer.disconnected();
  assert.equal(f.input.value,'  draft  ');
  assert.match(f.status.textContent, /Delivery not confirmed/);
  f.click(); f.timeout();
  assert.equal(f.input.value,'  draft  ');
  assert.equal(f.sent.length,3);
});
test('a successful send does not clear a newer composition', () => {
  const f=setup();f.connect();f.click();
  f.input.value='new draft';f.result(true);
  assert.equal(f.input.value,'new draft');
});
test('switching conversations never carries a private draft or an error into a different chat', () => {
  const f=setup();f.connect();
  f.switchTo('server:elsewhere');
  assert.equal(f.input.value, '');
  f.click();
  assert.equal(f.sent.length, 0);
  f.input.value='public draft';
  f.switchTo('dm:friend');
  assert.equal(f.input.value, '  draft  ');
  f.click();
  f.switchTo('server:elsewhere');
  f.result(false);
  assert.equal(f.input.value, 'public draft');
  assert.equal(f.status.textContent, '');
  f.switchTo('dm:friend');
  assert.equal(f.input.value, '  draft  ');
  assert.equal(f.status.textContent, 'Permission denied');
});
test('late success removes only the sent draft while a different chat is open', () => {
  const f=setup();f.connect();f.click();
  f.switchTo('server:elsewhere');
  f.input.value='public draft';
  f.result(true);
  assert.equal(f.input.value, 'public draft');
  f.switchTo('dm:friend');
  assert.equal(f.input.value, '');
});

test('the button immediately marks a connected send as pending until its matching ack', () => {
  const f = setup();
  f.click();
  assert.equal(f.button.textContent, 'Send');
  f.connect();
  f.click();
  assert.equal(f.button.textContent, 'Sending…');
  assert.equal(f.button['aria-disabled'], 'true');
  assert.equal(f.input.value, '  draft  ');
  f.click();
  assert.equal(f.sent.length, 1);
  f.result(true, '999');
  assert.equal(f.button.textContent, 'Sending…');
  f.result(true);
  assert.equal(f.button.textContent, 'Send');
  assert.equal(f.button['aria-disabled'], 'false');
  f.input.value = 'second draft';
  f.click();
  f.timeout();
  assert.equal(f.button.textContent, 'Send');
  assert.equal(f.input.value, 'second draft');
});
