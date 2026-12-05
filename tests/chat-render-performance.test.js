'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('history attaches all built rows together and scrolls once, while a live message still appends', () => {
  const html = readFileSync(require.resolve('../public/index.html'), 'utf8');
  const definitions = html.slice(html.indexOf('function renderMessages('), html.indexOf('function createMessageRow('));
  const children = ['stale message'];
  let replacements = 0, scrollReads = 0, scrollWrites = 0, position = 0;
  const list = {
    replaceChildren(batch) { replacements++; children.splice(0, children.length, ...batch.children); },
    appendChild(row) { children.push(row); },
    get scrollHeight() { scrollReads++; return children.length * 20; },
    get clientHeight() { return 200; },
    get scrollTop() { return position; },
    set scrollTop(value) { scrollWrites++; position = value; assert.equal(value, children.length * 20); },
  };
  const context = vm.createContext({
    me: { username: 'self' },
    $(id) { assert.equal(id, 'messages'); return list; },
    document: { createDocumentFragment() {
      return { children: [], appendChild(row) {
        assert.equal(replacements, 0);
        assert.deepEqual(children, ['stale message']);
        this.children.push(row);
      } };
    } },
    createMessageRow(message) { return { id: message.id }; },
  });
  vm.runInContext(definitions, context);
  const fixture = Array.from({ length: 500 }, (_, id) => ({ id }));
  context.renderMessages(fixture);
  assert.deepEqual(children, fixture);
  assert.equal(replacements, 1);
  assert.equal(scrollReads, 1);
  assert.equal(scrollWrites, 1);
  context.addMessage({ id: 500 });
  assert.deepEqual(children.at(-1), { id: 500 });
  assert.equal(replacements, 1);
  assert.equal(scrollReads, 3);
  assert.equal(scrollWrites, 2);
  position = 300;
  context.addMessage({ id: 501, from: 'friend' });
  assert.equal(children.at(-1).id, 501);
  assert.equal(scrollWrites, 2);
  assert.equal(position, 300);
  context.addMessage({ id: 502, from: 'self' });
  assert.equal(scrollWrites, 3);
  assert.equal(position, children.length * 20);
});
