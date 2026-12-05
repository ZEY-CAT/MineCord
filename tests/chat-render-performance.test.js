'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('history attaches all built rows together and scrolls once, while a live message still appends', () => {
  const html = readFileSync(require.resolve('../public/index.html'), 'utf8');
  const definitions = html.slice(html.indexOf('function renderMessages('), html.indexOf('function createMessageRow('));
  const children = ['stale message'];
  let replacements = 0, scrollReads = 0, scrollWrites = 0;
  const list = {
    replaceChildren(batch) { replacements++; children.splice(0, children.length, ...batch.children); },
    appendChild(row) { children.push(row); },
    get scrollHeight() { scrollReads++; return children.length * 20; },
    set scrollTop(value) { scrollWrites++; assert.equal(value, children.length * 20); },
  };
  const context = vm.createContext({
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
  assert.equal(scrollReads, 2);
  assert.equal(scrollWrites, 2);
});
