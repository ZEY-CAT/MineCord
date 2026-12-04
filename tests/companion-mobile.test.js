const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('both pet drawer entries close navigation and focus the panel without opening a phone keyboard', () => {
  const script = read('public/companion.js');
  const source = script.slice(script.indexOf('  let lastToggle = toggle;'), script.indexOf('  for (const button of toggles) button.addEventListener'));
  const actions = [];
  const menu = { hidden: true };
  const toggle = name => ({
    closest: selector => ['#sideDrawer.open', '#sideDrawer'].includes(selector) && name !== 'desktop' ? {} : null,
    setAttribute() {},
    focus: () => actions.push('focus:' + name)
  });
  const footer = toggle('footer');
  const shortcut = toggle('shortcut');
  const desktop = toggle('desktop');
  const context = {
    toggle: desktop,
    overlayMode: false,
    menu,
    toggles: [footer, shortcut, desktop],
    render() {},
    closeDrawer: side => actions.push('close:' + side),
    openDrawer: side => actions.push('open:' + side),
    document: { getElementById: id => ({ focus: () => actions.push('focus:' + id) }) }
  };
  const { openSettings, closeSettings } = vm.runInNewContext(source + '\n({ openSettings, closeSettings })', context);
  for (const [button, returnTarget] of [[footer, 'footer'], [shortcut, 'shortcut']]) {
    openSettings(button);
    assert.equal(menu.hidden, false);
    closeSettings();
    assert.equal(menu.hidden, true);
    assert.deepEqual(actions.splice(0), ['close:side', 'focus:minecordPetSettingsTitle', 'open:side', 'focus:' + returnTarget]);
  }
  openSettings(desktop);
  closeSettings();
  assert.deepEqual(actions, ['focus:minecordPetSettingsTitle', 'focus:desktop']);
  assert.match(read('public/companion.css'), /#minecordCompanionMenu select\{min-height:44px;font-size:16px\}/);
});
