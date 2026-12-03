const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const html = readFileSync('public/index.html', 'utf8');
const transport = html.slice(html.indexOf('function send(o)'), html.indexOf('function scope()'));
const composer = html.slice(html.indexOf("$('composer').onsubmit="), html.indexOf("$('enter').onclick="));

test('offline composer retains exact input and only sends once on manual retry after reconnection', () => {
  assert.match(html, /id="composerStatus"[^>]+role="status"/);
  const elements = { composer: {}, messageInput: { value: '  not yet sent  ' }, composerStatus: { textContent: '' } };
  const sent = [];
  const socket = { readyState: 3, send(packet) { sent.push(JSON.parse(packet)); } };
  const context = {
    $: id => elements[id],
    ws: socket,
    hasChatTarget: () => true,
    currentGroupDm: null,
    currentDM: 'friend',
    currentChannel: null
  };
  vm.runInNewContext(transport + composer, context);
  const submit = () => elements.composer.onsubmit({ preventDefault() {} });
  submit();
  assert.deepEqual(sent, []);
  assert.equal(elements.messageInput.value, '  not yet sent  ');
  assert.match(elements.composerStatus.textContent, /Message not sent.*press Send again/);
  socket.readyState = 1;
  assert.deepEqual(sent, [], 'reconnect does not send automatically');
  submit();
  assert.deepEqual(sent, [{ type: 'dm', to: 'friend', text: 'not yet sent' }]);
  assert.equal(elements.messageInput.value, '');
  assert.equal(elements.composerStatus.textContent, '');
});
