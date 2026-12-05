const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '../public/app-profile-actions.js'), 'utf8');

function fixture() {
  class Element {
    constructor() { this.children = []; this.events = {}; this.style = {}; this.dataset = {}; this.classList = {add() {}}; this.isConnected = true; }
    append(...nodes) { this.children.push(...nodes); for (const child of nodes) child.parent = this; }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    replaceWith(node) { this.parent.children[this.parent.children.indexOf(this)] = node; node.parent = this.parent; }
    querySelector(selector) {
      for (const child of this.children) {
        if (selector.split(', ').some(part => child.className?.split(' ').includes(part.split('.').at(-1)))) return child;
        const nested = child.querySelector(selector);
        if (nested) return nested;
      }
      return null;
    }
    querySelectorAll() { return []; }
    setAttribute() {}
    addEventListener(name, handler) { this.events[name] = handler; }
    focus() {}
    click() { this.events.click?.({stopPropagation() {}}); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    getBoundingClientRect() { return {left: 10, top: 10, bottom: 30}; }
  }
  const copied = [], navigated = [], messages = {};
  const body = new Element();
  const context = {
    document: {body, createElement: () => new Element(), getElementById: id => id === 'messages' ? messages : null},
    window: {innerWidth: 320, innerHeight: 480},
    navigator: {clipboard: {writeText: async text => copied.push(text)}},
    me: {username: 'MineCordTester'}, friendsList: [], handle() {},
    openDM: name => navigated.push(name),
    addMessage(message) { messages.lastElementChild = context.createMessageRow(message); },
    createMessageRow(message) {
      const row = new Element();
      const meta = new Element(); meta.className = 'meta'; row.append(meta);
      const name = new Element(); name.className = 'name'; name.textContent = message.from; meta.append(name);
      if (message.edit) { const edit = new Element(); edit.className = 'msgEdit'; edit.addEventListener('click', message.edit); row.append(edit); }
      return row;
    }
  };
  vm.runInNewContext(script, context);
  return { context, copied, navigated, messages, overlay: body.children[0] };
}
const labels = dialog => dialog.children[0].children.slice(1).filter(child => child.className === 'mc-actions-item').map(child => child.textContent);
const action = (dialog, label) => dialog.children[0].children.find(child => child.textContent === label);

test('visible message actions reuse the existing edit control and copy only visible text', () => {
  const {context, messages, overlay, copied} = fixture();
  let edits = 0;
  context.addMessage({from: 'MineCordTester', text: 'Visible content', edit: () => edits++});
  const row = messages.lastElementChild;
  const trigger = row.querySelector('.mc-actions-trigger');
  trigger.click();
  assert.deepEqual(labels(overlay), ['View profile', 'Copy text', 'Edit message']);
  action(overlay, 'Copy text').click();
  assert.deepEqual(copied, ['Visible content']);
  trigger.click();
  action(overlay, 'Edit message').click();
  assert.equal(edits, 1);
  assert.equal(row.querySelector('.msgEdit').hidden, true);
});

test('another member profile can open its DM; bot messages never expose a human profile action', () => {
  const {context, messages, overlay, navigated} = fixture();
  context.addMessage({from: 'VisibleFriend', text: 'hello'});
  messages.lastElementChild.querySelector('.mc-message-profile').click();
  assert.deepEqual(labels(overlay), ['Message']);
  action(overlay, 'Message').click();
  assert.deepEqual(navigated, ['VisibleFriend']);
  context.addMessage({from: 'BotOperator', botName: 'Bot', text: 'hello'});
  const row = messages.lastElementChild;
  assert.equal(row.querySelector('.mc-message-profile'), null);
  row.querySelector('.mc-actions-trigger').click();
  assert.deepEqual(labels(overlay), ['Copy text']);
});
