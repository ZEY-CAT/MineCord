const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { createComposer } = require('../public/chat-composer');

function setup() {
  const input = {value:'  draft  '}, status = {}, sent = [];
  let connected = false, timer, key = 'dm:friend';
  const composer = createComposer({
    input,status,
    target: () => ({key, packet:{type:'dm',to:'friend'}}),
    send: packet => connected && !!sent.push(packet),
    clock: {setTimeout(callback) { timer = callback; return 1; }, clearTimeout() {timer = null;}}
  });
  const form = {onsubmit: composer.submit};
  return {input,status,sent,composer, click: () => form.onsubmit({preventDefault(){}}),
    connect: () => {connected = true;}, timeout:()=>timer?.(), switchTo:newKey=>{key = newKey;},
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
test('a successful send never clears a newer composition or the input after switching conversations', () => {
  const f=setup();f.connect();f.click();
  f.input.value='new draft';f.result(true);
  assert.equal(f.input.value,'new draft');
  f.click();f.switchTo('server:elsewhere');f.result(true);
  assert.equal(f.input.value,'new draft');
});
