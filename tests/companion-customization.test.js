const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'public/companion.js'), 'utf8');
const segment = (from, to) => script.slice(script.indexOf(from), script.indexOf(to));
const catalog = segment('  const skins =', '  let preferences');
const art = segment('  function petSvg(', '  const toggle');

test('pet options render distinct original creatures, Misty tabby markings and both accessory slots', () => {
  const { petSvg, skins } = vm.runInNewContext(catalog + art + '\n({ petSvg, skins })');
  assert.equal(Object.keys(skins).length, 9);
  const values = Object.keys(skins).map(id => petSvg(id, false, 'none', null));
  assert.equal(new Set(values).size, 9);
  assert.match(petSvg('misty', false, 'bandana', 'pet-accessory-crown'), /aria-label="Misty Tabby".*data-pet-detail="tabby".*data-pet-accessory="bandana".*data-pet-accessory="crown"/);
  assert.match(petSvg('rabbit', true, 'flower', 'pet-accessory-bow'), /Clover Rabbit.*data-pet-accessory="flower".*data-pet-accessory="bow"/);
  for (const skin of Object.keys(skins)) {
    const scarf = petSvg(skin, false, 'winter-scarf', 'pet-accessory-crown');
    const charm = petSvg(skin, true, 'snowflake-charm', 'pet-accessory-bow');
    assert.match(scarf, /data-pet-accessory="winter-scarf".*data-pet-accessory="crown"/);
    assert.match(charm, /data-pet-accessory="snowflake-charm".*data-pet-accessory="bow"/);
    assert.notEqual(scarf, charm);
  }
  assert.match(petSvg('__proto__', false, '<script>', '<script>'), /Moss Slime/);
  assert.doesNotMatch(petSvg('cat', false, '<script>', '<script>'), /<script>/);
});

test('toys have distinct moves and optional sound stays behind an explicit trusted interaction', () => {
  const texts = [];
  const actions = [];
  const sounds = [];
  const document = { getElementById: () => ({set textContent(value) { texts.push(value); }}) };
  const play = vm.runInNewContext(catalog + segment('  function play(event,', '  function bubble(') + '\nplay', {
    dragged: false, preferences: { toy: 'feather', resting: false },
    overlayMode: false, document, action: (...args) => actions.push(args),
    interactionSound: notes => sounds.push(notes.length)
  });
  play(undefined); // broadcast
  play({ isTrusted: false }, true);
  play({ isTrusted: true }, true);
  assert.deepEqual(actions.map(args => args[2]), ['Boop!', 'Pounce!', 'Pounce!']);
  assert.deepEqual(texts, ['✦ Pounce!', '✦ Pounce!']);
  assert.deepEqual(sounds, [3]);
  assert.match(script, /if \(!preferences.soundsEnabled \|\| pausedByGame\(\) \|\| Date.now\(\) - lastSound < 400\) return/);
});

test('cloud hydration prefers account data and sends only changed fields; device positioning stays local', async () => {
  const calls = [];
  const context = {
    AbortController, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async (_url, options) => {
      calls.push(options);
      if (!options.method) return {ok: true, json: async () => ({preferences: {name: 'Cloud Misty'}, cosmetics: {accessory: 'pet-accessory-bow'}})};
      assert.equal(options.body, '{"toy":"feather"}');
      return {ok: true, json: async () => ({preferences: {name: 'Cloud Misty', toy: 'feather'}, cosmetics: {accessory: 'pet-accessory-bow'}})};
    },
    localStorage: {setItem() {}}, render() {}, publishOverlayState() {}, storageKey() { return 'fixture-only'; }
  };
  const code = catalog + segment('  function save(field)', '  function desktopOverlayAvailable()') + `
  let preferences = { ...defaults, name:'Local Sprout', x: 33, overlayEnabled:true, overlaySize: 'large' };
  let equippedAccessory = null;
  cloud = { dirty:new Map([['toy','feather']]), controller:new AbortController(), existing:true };
  syncCloud(cloud).then(() => ({preferences, equippedAccessory}));
  `;
  const result = await vm.runInNewContext(code, context);
  assert.equal(result.preferences.name, 'Cloud Misty');
  assert.equal(result.preferences.toy, 'feather');
  assert.equal(result.preferences.x, 33);
  assert.equal(result.preferences.overlayEnabled, true);
  assert.equal(result.preferences.overlaySize, 'large');
  assert.equal(result.equippedAccessory, 'pet-accessory-bow');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].credentials, 'same-origin');
});

test('pausing while gaming is opt-in and reads only the signed-in account activity', () => {
  const body = segment('  function pausedByGame()', '  function activePet()');
  const pausedByGame = vm.runInNewContext(body + '\npausedByGame', {preferences: {pauseWhileGaming: true}, ownGameActive: true});
  assert.equal(pausedByGame(), true);
  assert.match(script, /message\.username === me\?\.username/);
  assert.match(script, /message\.activities\?\.\[message\.me\?\.username\]\?\.active === true/);
  assert.doesNotMatch(segment('const cloudFields', 'let cloud ='), /pauseWhileGaming/);
});

test('Running, Sitting and Jumping are distinct selectable presets with reduced-motion guarding', () => {
  const css = fs.readFileSync(path.join(root, 'public/companion.css'), 'utf8');
  for (const [label, keyframe] of [['Running', 'run'], ['Sitting', 'sit'], ['Jumping', 'jump']]) {
    assert.ok(script.includes('<option value="' + label.toLowerCase() + '">' + label + '</option>'));
    assert.ok(css.includes('.mc-pet-animation-' + label.toLowerCase() + ' svg{animation:mc-pet-' + keyframe));
  }
  assert.match(script, /const animate = preferences.animationsEnabled && !motion.matches && !pausedByGame\(\)/);
});
