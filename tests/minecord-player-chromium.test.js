'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const staticDir = path.resolve(__dirname, '../public');
const executable = process.env.MINECORD_TEST_CHROMIUM;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, description) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await wait(50);
  }
  assert.fail(description);
}

// Generated sample: ffmpeg -f lavfi -i color=c=green:s=24x16:r=8:d=2 -an -c:v libvpx -b:v 20k pattern.webm
function writeTone(filename, hz) {
  const samples = 8 * 8000;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(3500 * Math.sin(i * hz * 2 * Math.PI / 8000)), 44 + i * 2);
  fs.writeFileSync(filename, bytes);
}

test('web Player and Winter Welcome work from the real chat shell', {
  skip: !executable && 'Set MINECORD_TEST_CHROMIUM to Chrome/Chromium.',
  timeout: 35000
}, async t => {
  const requests = [];
  const site = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    let body = '';
    if (req.method !== 'GET') for await (const chunk of req) body += chunk;
    requests.push({ url:req.url, body });
    if (pathname.startsWith('/api/')) return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{}');
    const filename = path.resolve(staticDir, pathname === '/app' ? 'index.html' : pathname.slice(1));
    if (!filename.startsWith(staticDir + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      return res.writeHead(404).end();
    }
    const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
      '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(filename)];
    res.writeHead(200, { 'Content-Type': mime || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(filename).pipe(res);
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  const base = 'http://127.0.0.1:' + site.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-player-browser-'));
  const browser = spawn(executable, ['--headless', '--no-sandbox', '--disable-gpu',
    '--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  let socket;
  browser.stderr.on('data', chunk => { errors += chunk; });
  t.after(async () => {
    socket?.close();
    if (browser.exitCode == null) {
      browser.kill();
      await Promise.race([once(browser, 'exit'), wait(1500)]);
    }
    site.closeAllConnections();
    await new Promise(resolve => site.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  });
  await until(() => errors.includes('DevTools listening on ws://'), 'Chromium did not start');
  const debuggerBase = errors.match(/DevTools listening on ws:\/\/([^/\s]+)/)[1];
  const pages = await fetch('http://' + debuggerBase + '/json/list').then(response => response.json());
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const result = JSON.parse(event.data);
    const handler = pending.get(result.id);
    if (!handler) return;
    pending.delete(result.id);
    if (result.error) handler.reject(Error(result.error.message));
    else handler.resolve(result.result);
  });
  function cdp(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function js(expression) {
    const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  const wav1 = path.join(profile, 'private-01.wav');
  const wav2 = path.join(profile, 'private-02.wav');
  const invalid = path.join(profile, 'invalid.wav');
  writeTone(wav1, 440);
  writeTone(wav2, 330);
  fs.writeFileSync(invalid, 'synthetic invalid WAV');
  const video = path.resolve(__dirname, 'fixtures/minecord-player-pattern.webm');

  await cdp('Emulation.setDeviceMetricsOverride', { width:1200, height:850, deviceScaleFactor:1, mobile:false });
  // Observe the browser Media Session API while still executing the real
  // handlers and decoding real files. Headless Chromium cannot dispatch OS keys.
  await cdp('Page.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.mediaActions = {};
    window.mediaPosition = null;
    const session = navigator.mediaSession;
    const setAction = session.setActionHandler.bind(session);
    session.setActionHandler = (action, handler) => {
      setAction(action, handler);
      window.mediaActions[action] = handler;
    };
    const setPosition = session.setPositionState.bind(session);
    session.setPositionState = (position) => {
      setPosition(position);
      window.mediaPosition = position || null;
    };
  ` });
  await cdp('Page.navigate', { url: base + '/app' });
  await until(() => js("document.readyState === 'complete' && !!document.getElementById('mcPlayerFiles')"), 'Actual /app failed to load');
  await js(`(() => {
    window.syntheticMessages = [];
    ws = { readyState:WebSocket.OPEN, send(message){ window.syntheticMessages.push(message); } };
    handle({ type:'ready', me:{ id:'synthetic-player-id', username:'synthetic_player' }, servers:[], online:[], friends:['synthetic_friend'] });
    releaseMineCordSessionCheck();
    show('login', false);
    window.releasedBlobUrls = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = function(url) { window.releasedBlobUrls.push(url); return revoke.call(this, url); };
  })()`);
  await until(() => js("!document.querySelector('.app').inert"), 'Test sign-in did not activate app');
  const get = id => 'document.getElementById(' + JSON.stringify(id) + ')';
  async function tap(selector) {
    const { x, y } = await js(`(() => {
      const item = document.querySelector(${JSON.stringify(selector)});
      item.scrollIntoView({block:'nearest'});
      const r = item.getBoundingClientRect();
      if (!r.width || !r.height) throw new Error('Not interactable: ' + item.outerHTML);
      return {x:r.left + r.width / 2, y:r.top + r.height / 2};
    })()`);
    await cdp('Input.dispatchMouseEvent', { type:'mousePressed', x,y, button:'left', clickCount:1 });
    await cdp('Input.dispatchMouseEvent', { type:'mouseReleased', x,y, button:'left', clickCount:1 });
  }
  async function setFiles(paths) {
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', { nodeId:root.nodeId, selector:'#mcPlayerFiles' });
    await cdp('DOM.setFileInputFiles', { nodeId, files:paths });
  }
  const winter = get('mcWinterWelcome');
  const flakesShown = () => js(`getComputedStyle(${winter}.querySelector('.mcWinterFlakes')).display !== 'none'`);
  assert.equal(await js(`${winter}.getBoundingClientRect().height > 0 && document.documentElement.dataset.mcWinterTheme === 'night'`), true);
  assert.equal(await flakesShown(), false, 'Snowfall is off until opted in');
  await js("show('settingsModal', true)");
  await tap('#mcWinterSnow');
  assert.equal(await flakesShown(), true);
  await cdp('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion', value:'reduce'}] });
  await until(async () => !(await flakesShown()), 'System reduced motion must stop snowfall');
  await cdp('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion', value:'no-preference'}] });
  await until(flakesShown, 'Snowfall did not recover after system motion preference changed');
  await js(`
    ${get('mcPerformanceMode')}.value = 'performance';
    ${get('mcPerformanceMode')}.dispatchEvent(new Event('change'));
  `);
  assert.equal(await flakesShown(), false, 'Performance mode must stop snowfall');
  await js(`
    ${get('mcPerformanceMode')}.value = 'balanced';
    ${get('mcPerformanceMode')}.dispatchEvent(new Event('change'));
  `);
  await tap('#mcPerformanceMotion');
  assert.equal(await flakesShown(), false, 'In-app reduced motion must stop snowfall');
  await tap('#mcPerformanceMotion');
  assert.equal(await flakesShown(), true);
  const changeWinterTheme = value => js(`
    ${get('mcWinterTheme')}.value = '${value}'; ${get('mcWinterTheme')}.dispatchEvent(new Event('change'));
  `);
  await changeWinterTheme('off');
  assert.equal(await js(`${winter}.getBoundingClientRect().height === 0 && ${get('mcWinterSnow')}.disabled`), true);
  await changeWinterTheme('frost');
  await tap('.settingsClose');
  assert.equal(await js(`getComputedStyle(${winter}).color === 'rgb(17, 45, 68)'`), true);
  assert.deepEqual(await js("JSON.parse(localStorage.getItem('minecord.web.winter-welcome.v1'))"), {theme:'frost', snow:true});
  await tap('#mcWinterOpen');
  assert.equal(await js(`${get('mcWinterEvent')}.open && document.activeElement.id === 'mcWinterClose'`), true);
  await tap('#mcWinterEventSnow');
  assert.equal(await js(`${get('mcWinterSnow')}.checked`), false);
  await tap('#mcWinterEventSnow');
  assert.equal(await js(`${get('mcWinterSnow')}.checked`), true);
  await cdp('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  await until(() => js(`!${get('mcWinterEvent')}.open && document.activeElement.id === 'mcWinterOpen'`), 'Escape did not close event and restore focus');
  await js("show('settingsModal', true)");
  await changeWinterTheme('off');
  await tap('#mcWinterSettingsOpen');
  assert.equal(await js(`${get('mcWinterEvent')}.open && ${get('mcWinterEventSnow')}.disabled`), true);
  await js(`${get('mcWinterEventTheme')}.value = 'frost'; ${get('mcWinterEventTheme')}.dispatchEvent(new Event('change'))`);
  assert.equal(await js(`!${get('mcWinterEventSnow')}.disabled && ${get('mcWinterTheme')}.value === 'frost'`), true);
  await tap('#mcWinterClose');
  await tap('.settingsClose');
  await cdp('Emulation.setDeviceMetricsOverride', { width:320, height:640, deviceScaleFactor:1, mobile:true });
  assert.equal(await js(`(() => {
    const box = ${winter}.getBoundingClientRect();
    const actions = document.querySelector('.chatWelcomeActions').getBoundingClientRect();
    return box.height > 0 && box.left >= 0 && box.right <= 320 && actions.height > 0 && actions.top >= box.bottom;
  })()`), true, 'Winter card must fit small screens and not overlay the chat actions');
  await tap('#mcWinterOpen');
  assert.equal(await js(`(() => {
    const r = ${get('mcWinterEvent')}.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= 320 && r.top >= 0 && r.bottom <= 640;
  })()`), true, 'Winter event must fit small screens');
  await tap('#mcWinterClose');
  await cdp('Emulation.setDeviceMetricsOverride', { width:1200, height:850, deviceScaleFactor:1, mobile:false });
  // Use the normal pet controls and verify the actual SVG, not merely catalog strings.
  await tap('#minecordCompanionToggle');
  const choose = (id, value) => js(`${get(id)}.value = '${value}'; ${get(id)}.dispatchEvent(new Event('change'))`);
  await choose('minecordPetSkin', 'misty');
  await choose('minecordPetAccessory', 'winter-scarf');
  assert.equal(await js(`!!${get('minecordPetPreviewArt')}.querySelector('[data-pet-accessory="winter-scarf"]')`), true);
  if (process.env.MINECORD_WINTER_PET_SCREENSHOT) {
    const png = await cdp('Page.captureScreenshot', { format:'png' });
    fs.writeFileSync(process.env.MINECORD_WINTER_PET_SCREENSHOT, Buffer.from(png.data, 'base64'));
  }
  await choose('minecordPetAccessory', 'snowflake-charm');
  assert.equal(await js(`!!${get('minecordPetPreviewArt')}.querySelector('[data-pet-accessory="snowflake-charm"]') && !${get('minecordPetPreviewArt')}.querySelector('[data-pet-accessory="winter-scarf"]')`), true);
  await choose('minecordPetAccessory', 'none');
  assert.equal(await js(`!${get('minecordPetPreviewArt')}.querySelector('[data-pet-accessory]')`), true);
  await tap('#minecordPetClose');
  if (process.env.MINECORD_WINTER_EVENT_SCREENSHOT) {
    await tap('#mcWinterOpen');
    const png = await cdp('Page.captureScreenshot', { format:'png' });
    fs.writeFileSync(process.env.MINECORD_WINTER_EVENT_SCREENSHOT, Buffer.from(png.data, 'base64'));
    await tap('#mcWinterClose');
  }
  const media = get('mcPlayerMedia');
  const player = get('mcPlayer');
  const action = name => '[data-player-action="' + name + '"]';
  await tap('.app [data-mc-player-open]');
  assert.equal(await js(`!${player}.hidden && document.activeElement.id === "mcPlayerTitle"`), true);
  assert.equal(await js(`${winter}.getBoundingClientRect().height`), 0, 'No welcome card over Player');
  await setFiles([wav1, wav2, video]);
  await until(() => js(`${media}.duration === 8 && ${get('mcPlayerQueue')}.options.length === 3`), 'WAV selection did not decode locally');
  assert.equal(await js(`${media}.paused && ${media}.hidden && ${media}.src.startsWith('blob:')`), true);
  assert.equal(await js('navigator.mediaSession.metadata.title'), 'MineCord Player');
  assert.deepEqual(await js('window.mediaPosition'), {duration:8, playbackRate:1, position:0});
  await js('window.mediaActions.seekforward({seekOffset:3})');
  await until(() => js('window.mediaPosition.position === 3'), 'Relative forward seek not synchronized');
  await js('window.mediaActions.seekbackward({seekOffset:2})');
  await until(() => js('window.mediaPosition.position === 1'), 'Relative backward seek not synchronized');
  await js('window.mediaActions.seekforward({seekOffset:50})');
  await until(() => js('window.mediaPosition.position === 8'), 'Relative seek must clamp to duration');
  await js('window.mediaActions.seekto({seekTime:0})');
  await until(() => js('window.mediaPosition.position === 0'), 'Absolute seek must update position');
  const firstSource = await js(`${media}.src`);
  await tap(action('play'));
  await until(() => js(`!${media}.paused && ${media}.currentTime > 0.05`), 'WAV did not actually play');
  await tap(action('view'));
  assert.equal(await js(`${player}.dataset.view`), 'mini');
  const beforeChat = await js(`${media}.currentTime`);
  await js("openDM('synthetic_friend')");
  assert.equal(await js(`${winter}.getBoundingClientRect().height`), 0, 'No welcome card over a conversation');
  await until(() => js(`!document.getElementById('composer').hidden && !${media}.paused && ${media}.currentTime > ${beforeChat}`), 'Chat navigation broke local playback');
  await tap(action('next'));
  await until(() => js(`${get('mcPlayerTrack')}.textContent === "private-02.wav" && !${media}.paused`), 'Next track did not play');
  assert.equal(await js(`window.releasedBlobUrls.includes(${JSON.stringify(firstSource)})`), true);
  await js(`renderMessages(Array.from({length: 100}, (_,id) => ({
    id: 'scroll-' + id, text: 'Synthetic timeline message ' + id, from: 'synthetic_friend'
  })))`);
  await until(() => js(`document.getElementById('jumpToLatest').hidden`), 'Jump button appeared at the live edge');
  await js(`document.getElementById('messages').scrollTop = 0`);
  await until(() => js(`!document.getElementById('jumpToLatest').hidden`), 'Jump button missing while reading older messages');
  await tap('#jumpToLatest');
  await until(() => js(`(() => {
    const list = document.getElementById('messages');
    return document.getElementById('jumpToLatest').hidden && list === document.activeElement
      && list.scrollHeight - list.clientHeight - list.scrollTop < 2;
  })()`), 'Jump did not return the actual conversation to the newest message');

  await tap(action('previous'));
  await until(() => js(`${get('mcPlayerTrack')}.textContent === "private-01.wav" && !${media}.paused`), 'Previous track did not play');
  await tap(action('view'));
  // Keep this check on the longer WAV under parallel suite load. A separate
  // check below explicitly exercises the short WebM video and its controls.
  await js(`(() => {
    const random = Math.random;
    try {
      Math.random = () => 0.99;
      ${get('mcPlayerShuffle')}.checked = true;
      ${get('mcPlayerShuffle')}.dispatchEvent(new Event('change'));
    } finally { Math.random = random; }
  })()`);
  await tap(action('next'));
  await until(() => js(`${get('mcPlayerQueue')}.value !== '0' && !${media}.paused`), 'Shuffle did not select another track');
  await tap(action('previous'));
  await until(() => js(`${get('mcPlayerQueue')}.value === '0' && !${media}.paused`), 'Shuffle Previous did not return to prior track');
  await js(`${get('mcPlayerRepeat')}.checked = true; ${media}.currentTime = 7.98`);
  await until(() => js(`!${media}.paused && ${media}.currentTime < 2 && ${get('mcPlayerQueue')}.value === '0'`), 'Repeat did not restart the same track');
  await js(`${get('mcPlayerRepeat')}.checked = false; ${get('mcPlayerShuffle')}.checked = false; ${get('mcPlayerShuffle')}.dispatchEvent(new Event('change'))`);
  await tap(action('play'));
  await until(() => js(`${media}.paused && ${get('mcPlayerSeek')}.max === "8"`), 'Pause/update seek range did not work');
  await js(`
    ${get('mcPlayerSeek')}.value = '3';
    ${get('mcPlayerSeek')}.dispatchEvent(new Event('input'));
    ${get('mcPlayerVolume')}.value = '0.3';
    ${get('mcPlayerVolume')}.dispatchEvent(new Event('input'));
  `);
  assert.equal(await js(`${media}.currentTime === 3 && ${media}.volume === 0.3`), true);
  const callMode = get('mcPlayerCallMode');
  const changeCallMode = value => js(`${callMode}.value = '${value}'; ${callMode}.dispatchEvent(new Event('change'))`);
  // Drive the production call UI through a synthetic remote membership lifecycle.
  const callStart = () => js(`activeCall = {
    id:'synthetic-call', type:'private', mediaType:'audio',
    participants:new Set([me.username, 'synthetic_friend']), invited:new Set(), declined:new Set()
  }; renderCallBar()`);
  const callEnd = () => js('finishCall(false)');
  await changeCallMode('pause');
  await callStart();
  await callEnd();
  assert.equal(await js(`${media}.paused`), true, 'Never resume a track paused before the call');
  await tap(action('play'));
  await until(() => js(`!${media}.paused`), 'Track did not start before simulated call');
  await callStart();
  assert.equal(await js(`${media}.paused`), true, 'Opt-in pause must activate for a joined call');
  await callEnd();
  await until(() => js(`!${media}.paused`), 'Call end did not resume affected playback');
  await callStart();
  assert.equal(await js(`${media}.paused`), true);
  await js(`${media}.play()`);
  await js(`${media}.pause()`);
  await callEnd();
  assert.equal(await js(`${media}.paused`), true, 'Manual media element play and pause override auto-resume');
  await tap(action('play'));
  await until(() => js(`!${media}.paused`), 'Player did not restart on explicit Play');
  await changeCallMode('quiet');
  await callStart();
  assert.equal(await js(`${media}.volume`), 0.075, 'Opt-in volume reduction');
  await js(`${get('mcPlayerVolume')}.value = '0.6'; ${get('mcPlayerVolume')}.dispatchEvent(new Event('input'))`);
  assert.equal(await js(`${media}.volume`), 0.15, 'User changes desired volume during call');
  await callEnd();
  assert.equal(await js(`${media}.volume`), 0.6, 'Restore latest user volume, not stale volume');
  await changeCallMode('keep');
  await callStart();
  assert.equal(await js(`!${media}.paused && ${media}.volume === 0.6`), true, 'Keep must not change playback');
  await callEnd();
  await tap(action('play'));
  await until(() => js(`${media}.paused`), 'Track did not pause before selecting video');
  await js(`
    ${get('mcPlayerQueue')}.value = '2';
    ${get('mcPlayerQueue')}.dispatchEvent(new Event('change'));
  `);
  await until(() => js(`!${media}.hidden && ${media}.videoWidth === 24 && ${media}.videoHeight === 16`), 'WebM did not decode to video frames');
  await tap(action('play'));
  await until(() => js(`!${media}.paused && ${media}.currentTime > 0.03`), 'WebM did not actually play');
  if (await js('document.fullscreenEnabled')) {
    await tap(action('fullscreen'));
    await until(() => js(`document.fullscreenElement === ${media} && ${media}.controls`), 'Fullscreen video did not expose playback controls');
    await js('document.exitFullscreen()');
    await until(() => js(`!${media}.controls`), 'Fullscreen exit did not restore the in-panel controls');
  }
  await js('window.stalePlay = window.mediaActions.play');
  await tap(action('close'));
  assert.equal(await js(`${player}.hidden && ${media}.paused && !${media}.hasAttribute('src') && !${get('mcPlayerQueue')}.options.length`), true);
  assert.equal(await js('navigator.mediaSession.metadata === null'), true);
  assert.equal(await js('window.mediaPosition === null && Object.values(window.mediaActions).every(value => value === null)'), true);

  await tap('.app [data-mc-player-open]');
  await setFiles([wav1, wav2]);
  await until(() => js(`${media}.duration === 8`), 'Queue editing fixture did not load');
  await js('window.stalePlay({})');
  assert.equal(await js(`${media}.paused`), true, 'Old action must not restart a new session');
  await tap(action('play'));
  await until(() => js(`!${media}.paused && ${media}.currentTime > 0.1`), 'Queue editing fixture did not start');
  const editingSource = await js(`${media}.src`);
  const editingTime = await js(`${media}.currentTime`);
  await tap(action('source-services'));
  assert.equal(await js(`${get('mcPlayerLocal')}.hidden && !${get('mcPlayerServices')}.hidden
    && document.activeElement.getAttribute('aria-pressed') === 'true'`), true);
  const serviceLinks = await js(`Array.from(document.querySelectorAll('#mcPlayerServices a'), a => ({
    url: a.href, target: a.target, safe: a.relList.contains('noopener') && a.relList.contains('noreferrer')
  }))`);
  assert.deepEqual(serviceLinks.map(link => link.url), [
    'https://music.youtube.com/', 'https://open.spotify.com/', 'https://music.apple.com/',
    'https://www.deezer.com/', 'https://listen.tidal.com/', 'https://soundcloud.com/', 'https://music.amazon.com/'
  ]);
  assert(serviceLinks.every(link => link.target === '_blank' && link.safe));
  assert.equal(await js(`performance.getEntriesByType('resource').some(entry =>
    /^https?:/.test(entry.name) && !entry.name.startsWith(location.origin + '/'))`), false,
    'Opening the picker must not fetch third-party resources');
  assert.equal(await js(`!!document.querySelector('#mcPlayerServices iframe, #mcPlayerServices audio, #mcPlayerServices video')`), false);
  await tap('#mcPlayerServices a[href="https://music.youtube.com/"]');
  const newTab = await until(async () => (await cdp('Target.getTargets')).targetInfos
    .find(info => info.type === 'page' && info.url === 'https://music.youtube.com/'),
  'Music service click did not open its public address in a new tab');
  await cdp('Target.closeTarget', { targetId: newTab.targetId });
  assert.equal(await js(`!document.hidden && location.pathname === '/app'
    && !${media}.paused && ${media}.src === ${JSON.stringify(editingSource)}`), true,
    'Launching the service should leave the chat page and local decoder intact');
  await tap(action('source-local'));
  assert.equal(await js(`${get('mcPlayerServices')}.hidden && !${get('mcPlayerFiles')}.closest('[hidden]')`), true);
  await setFiles([video]);
  const queueNames = () => js(`Array.from(${get('mcPlayerQueue')}.options, option => option.text)`);
  assert.deepEqual(await queueNames(), ['private-01.wav', 'private-02.wav', 'minecord-player-pattern.webm']);
  assert.equal(await js(`!${media}.paused && ${media}.src === ${JSON.stringify(editingSource)}
    && ${media}.currentTime >= ${editingTime}`), true, 'Adding files must not restart playback');
  await tap('#mcPlayerQueueEditor > summary');
  const editor = get('mcPlayerQueueEdit');
  await tap(action('move-down'));
  assert.deepEqual(await queueNames(), ['private-02.wav', 'private-01.wav', 'minecord-player-pattern.webm']);
  assert.equal(await js(`${editor}.selectedIndex === 1 && ${get('mcPlayerQueue')}.selectedIndex === 1
    && !${media}.paused && ${media}.src === ${JSON.stringify(editingSource)}`), true,
    'Reordering the current item must preserve both selection and playback');
  await js(`${editor}.selectedIndex = 0; ${editor}.dispatchEvent(new Event('change'))`);
  await tap(action('remove'));
  assert.deepEqual(await queueNames(), ['private-01.wav', 'minecord-player-pattern.webm']);
  assert.equal(await js(`!${media}.paused && ${media}.src === ${JSON.stringify(editingSource)}`), true,
    'Removing a different track must preserve playback');
  await tap(action('remove'));
  await until(() => js(`${media}.paused && ${media}.videoWidth === 24
    && window.releasedBlobUrls.includes(${JSON.stringify(editingSource)})`),
    'Removing the current track must release it and not autoplay the replacement');
  await js(`(() => {
    const transfer = new DataTransfer();
    for (let i = 0; i < 52; i++) transfer.items.add(new File(['fixture'], 'private-bulk-' + i + '.wav', {type:'audio/wav'}));
    const input = ${get('mcPlayerFiles')};
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  })()`);
  assert.equal((await queueNames()).length, 50);
  assert.equal(await js(`${media}.paused && ${get('mcPlayerStatus')}.textContent.includes('Some files were skipped')`), true);
  await tap(action('clear'));
  assert.deepEqual(await queueNames(), []);
  assert.equal(await js(`${media}.paused && !${media}.hasAttribute('src') && navigator.mediaSession.metadata === null
    && document.activeElement.id === 'mcPlayerFiles'`), true, 'Clearing must release media and restore keyboard focus');
  await tap(action('close'));

  await cdp('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await tap('#sideDrawerBtn');
  await until(() => js("Math.abs(document.getElementById('sideDrawer').getBoundingClientRect().left) < 1"), 'Mobile navigation did not open');
  await tap('#sideDrawer [data-mc-player-open]');
  assert.equal(await js(`!${player}.hidden && !document.getElementById('sideDrawer').classList.contains('open')`), true);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
  await tap(action('source-services'));
  assert.equal(await js(`!${get('mcPlayerServices')}.hidden && document.documentElement.scrollWidth <= innerWidth`), true);
  await tap(action('source-local'));
  await setFiles([invalid]);
  await until(() => js(`${get('mcPlayerStatus')}.textContent.includes("could not be played")`), 'Corrupt WAV lacked an actionable error');
  const lastSource = await js(`${media}.src`);
  await js("dispatchEvent(new PageTransitionEvent('pagehide'))");
  assert.equal(await js(`${player}.hidden && window.releasedBlobUrls.includes(${JSON.stringify(lastSource)})`), true);
  const privateTrace = /private-(?:0|bulk)|pattern\.webm|RIFF|blob:/;
  assert(requests.every(({ body, url }) => !privateTrace.test(body + url)));
  assert((await js('window.syntheticMessages')).every(message => !privateTrace.test(message)));
  await cdp('Page.reload');
  await until(() => js("document.documentElement?.dataset.mcWinterTheme === 'frost' && document.documentElement?.dataset.mcWinterSnow === 'true'"), 'Winter preferences did not survive reload');
});
