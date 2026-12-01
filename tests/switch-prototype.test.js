const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Switch prototype follows the visible navigation axis and returns focus to its tab', () => {
  const html = fs.readFileSync(path.join(__dirname, '../prototypes/switch/index.html'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '../prototypes/switch/prototype.js'), 'utf8');
  assert.doesNotMatch(html + source, /eaglercraft/i);

  const document = { activeElement: null };
  const node = () => ({ focus() { document.activeElement = this; } });
  const tabs = [node(), node(), node()];
  const items = { children: [node(), node()] };
  items.firstElementChild = items.children[0];
  items.contains = element => items.children.includes(element);
  const horizontalTabs = { matches: true };
  let opened;
  const start = source.indexOf('function move(input)');
  const end = source.indexOf('const keys', start);
  const move = vm.runInNewContext(source.slice(start, end) + 'move', {
    document, tabs, items, horizontalTabs, activeTab: tabs[1], openScreen(tab) { opened = tab; }
  });
  tabs[0].focus();
  move('right');
  assert.equal(document.activeElement, tabs[1]);
  move('down');
  assert.equal(opened, tabs[1]);
  items.firstElementChild.focus();
  move('up');
  assert.equal(document.activeElement, tabs[1]);
  horizontalTabs.matches = false;
  move('down');
  assert.equal(document.activeElement, tabs[2]);
  move('right');
  assert.equal(opened, tabs[2]);
});
