'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { supportsControls } = require('../public/eagler-platform');
const source = file => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

const windows = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit Chrome/144.0', platform: 'Win32' };
const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15', platform: 'MacIntel' };
const linux = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:148.0) Gecko Firefox/148.0', platform: 'Linux x86_64' };
const androidDesktop = { ...linux, maxTouchPoints: 5, userAgentData: { mobile: false, platform: 'Linux' } };
const ipadDesktop = { ...mac, maxTouchPoints: 5 };

test('Windows, both generations of macOS, and Linux can access desktop controls', () => {
  for (const nav of [windows, { ...windows, maxTouchPoints: 5 }, mac,
    { ...mac, userAgentData: { platform: 'macOS', mobile: false } },
    linux, { ...linux, platform: 'Linux aarch64' }]) {
    assert.equal(supportsControls(nav), true, JSON.stringify(nav));
  }
});

test('mobile, desktop-mode tablets, major consoles, and unknown platforms fail closed', () => {
  for (const nav of [
    ...['Android 16', 'iPhone', 'iPad', 'Xbox One', 'PlayStation 4',
      'PlayStation 5', 'Nintendo Switch', 'Nintendo Switch 2', 'CrOS'].map(
      label => ({ ...windows, userAgent: windows.userAgent + ' ' + label })),
    androidDesktop, ipadDesktop,
    { ...windows, userAgentData: { platform: 'Android', mobile: false } },
    { ...windows, userAgentData: { platform: 'Windows', mobile: true } },
    {}, { userAgent: 'Unknown browser', platform: '' }, null,
  ]) assert.equal(supportsControls(nav), false, JSON.stringify(nav));
});

test('actual app markup hides both settings groups before boot and desktop-only boot enables them', () => {
  const html = source('index.html');
  const sections = [...html.matchAll(/<(section|div)\b[^>]*data-eagler-desktop-controls hidden>/g)];
  assert.equal(sections.length, 2);
  const toggle = ua => {
    const controls = sections.map(() => ({ hidden: true }));
    const window = {
      navigator: ua,
      document: { querySelectorAll(selector) {
        assert.equal(selector, '[data-eagler-desktop-controls]');
        return controls;
      } },
    };
    vm.runInNewContext(source('eagler-platform.js'), { window });
    return { allows: window.MineCordEaglerPlatform.allowsControls, controls };
  };
  assert.deepEqual(toggle(ipadDesktop), { allows: false, controls: [{ hidden: true }, { hidden: true }] });
  assert.deepEqual(toggle(windows), { allows: true, controls: [{ hidden: false }, { hidden: false }] });
  assert.ok(html.indexOf('src="/eagler-platform.js"') < html.indexOf('src="/features.js"'));
});

test('actual Worlds renderer removes controls and addresses without muting the activity display', async () => {
  const code = source('features.js');
  const renderer = code.slice(code.indexOf('  async function renderWorlds() {'), code.indexOf('  function editionLabel(edition)'));
  const fixture = {
    id: 'eagler-1', owner: 'owner', name: 'Eagler fixture', edition: 'eaglercraft',
    address: 'https://fixture.example/eagler',
  };
  async function render(allowsControls) {
    const opened = [];
    let click;
    const panel = { innerHTML: '',
      querySelectorAll(selector) {
        assert.equal(selector, '[data-eagler-launch]');
        if (!this.innerHTML.includes('data-eagler-launch')) return [];
        return [{ dataset: { eaglerLaunch: fixture.address },
          addEventListener(_, cb) { click = cb; } }];
      },
    };
    const window = {
      MineCordEaglerPlatform: { allowsControls },
      open(...args) { opened.push(args); },
    };
    await vm.runInNewContext(renderer + '\nrenderWorlds()', {
      me: { username: 'owner' }, window, URL, currentWorldsTab: 'my',
      $: id => id === 'worldsGrid' ? panel : null,
      fetchJson: async () => ({ worlds: [fixture, { ...fixture, edition: 'java', name: 'Java fixture', address: 'java.example' }] }),
      esc: String, editionLabel: String, avatar() {},
    });
    click?.();
    return { html: panel.innerHTML, opened };
  }
  const mobile = await render(false);
  assert.match(mobile.html, /Java fixture/);
  assert.doesNotMatch(mobile.html, /Eagler fixture|fixture\.example|data-eagler-launch/);
  assert.deepEqual(mobile.opened, []);
  const desktop = await render(true);
  assert.match(desktop.html, /Eagler fixture/);
  assert.deepEqual(desktop.opened, [[fixture.address, '_blank', 'noopener,noreferrer']]);
  const html = source('index.html');
  const labelCode = html.slice(html.indexOf('const activityGameLabels='), html.indexOf('function activityDetails('));
  const presenceTitle = vm.runInNewContext(labelCode + "\nactivityTitle({ game: 'eaglercraft' })",
    { window: { MineCordEaglerPlatform: { allowsControls: false } } });
  assert.equal(presenceTitle, 'Playing Eaglercraft');
});
