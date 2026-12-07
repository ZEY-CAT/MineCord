const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const calls = fs.readFileSync(path.resolve(__dirname, '../public/calls.js'), 'utf8');
const startup = calls.slice(0, calls.lastIndexOf('  enhanceIncomingCall();'));
const flush = () => new Promise(resolve => setImmediate(resolve));
const OFFER_MS = 80;
const USERS = ['amy', 'bob', 'cam', 'dan', 'eve', 'flo'];

function fixture() {
  let now = 0;
  let peak = 0;
  let peersCreated = 0;
  let releasePermission;
  let reportCallMedia = 0;
  const pendingOffers = [];
  const signals = [];
  const stream = { getTracks: () => [{ kind: 'audio' }] };
  const grant = new Promise(resolve => { releasePermission = resolve; });
  const context = {
    window: {},
    activeCall: { id: 'fixture', mediaType: 'audio', participants: new Set(['alice', ...USERS]) },
    me: { username: 'alice' },
    localStream: stream,
    callPeers: new Map(),
    rtcConfig: { iceServers: [] },
    rtcWarnings: [],
    shouldInitiatePeer: () => true,
    send: message => signals.push({ ...message, at: now }),
    monitorPeer() {},
    AbortController, setTimeout, clearTimeout, console,
    fetch: async () => ({ ok: true, json: async () => ({ iceServers: [{ urls: 'stun:fixture.invalid' }] }) }),
    mediaPermission: grant,
    mediaReport: () => { reportCallMedia++; },
    RTCPeerConnection: class {
      constructor(config) {
        this.signalingState = 'stable';
        assert.equal(config.iceServers[0].urls, 'stun:fixture.invalid');
        peersCreated++;
      }
      addTrack(track) { assert.equal(track.kind, 'audio'); return {}; }
      async createOffer() {
        return new Promise(resolve => {
          pendingOffers.push({ ready: now + OFFER_MS, resolve });
          peak = Math.max(peak, pendingOffers.length);
        });
      }
      async setLocalDescription(description) { this.localDescription = description; }
    }
  };
  vm.runInNewContext(startup
    .replace('function renderCallBar() {', 'function unusedRenderCallBar() {')
    .replace('function startCallTimer() {', 'function unusedStartCallTimer() {')
    .replace('function sendCallMediaState() {', 'function unusedSendCallMediaState() {')
    .replace('function refreshCallAudioDevices() {', 'function unusedRefreshCallAudioDevices() {')
    .replace('function acquireCallMedia(wantsVideo) {', 'function unusedAcquireCallMedia(wantsVideo) {') +
    'function renderCallBar(){} function startCallTimer(){} function sendCallMediaState(){mediaReport();}' +
    'async function refreshCallAudioDevices(){} async function acquireCallMedia(){await mediaPermission;}' +
    'Object.assign(window,{startCall,invalidate(){callUi.mediaGeneration++;activeCall=null;callPeers.clear();}});})();', context);
  async function step() {
    now = Math.min(...pendingOffers.map(item => item.ready));
    for (let index = pendingOffers.length - 1; index >= 0; index--) {
      if (pendingOffers[index].ready !== now) continue;
      pendingOffers.splice(index, 1)[0].resolve({ type: 'offer', sdp: 'synthetic' });
    }
    await flush();
  }
  return {
    get peak() { return peak; },
    get peersCreated() { return peersCreated; },
    get mediaReports() { return reportCallMedia; },
    get now() { return now; },
    pendingOffers, signals, context, releasePermission, step,
    start: context.window.startCall,
    invalidate: context.window.invalidate,
  };
}

test('browser group start overlaps independent SDP offers after permission and relay readiness', async t => {
  const f = fixture();
  const started = f.start();
  await flush();
  assert.equal(f.peersCreated, 0, 'no media negotiation before permission');
  f.releasePermission();
  await flush();
  for (let i = 0; f.pendingOffers.length && i < USERS.length; i++) await f.step();
  await started;
  assert.equal(f.peersCreated, USERS.length);
  assert.equal(f.signals.length, USERS.length);
  assert.deepEqual(f.signals.map(message => message.to).sort(), USERS);
  assert.ok(f.signals.every(message => message.type === 'call_signal' && message.data.description.type === 'offer'));
  assert.equal(f.mediaReports, 1);
  t.diagnostic(`six peers, ${OFFER_MS} simulated ms/offer: final offer at ${f.now} ms; peak concurrent offers ${f.peak}`);
  const expected = Number(process.env.MINECORD_EXPECT_GROUP_SETUP_MS || 160);
  assert.equal(f.now, expected);
  assert.equal(f.peak, USERS.length / (expected / OFFER_MS));
});

test('browser group start discards queued offers after hangup without publishing new-call state', async () => {
  const f = fixture();
  const started = f.start();
  f.releasePermission();
  await flush();
  assert.equal(f.peersCreated, 3);
  f.invalidate();
  await f.step();
  await started;
  assert.equal(f.peersCreated, 3, 'no queued peer starts after hangup');
  assert.deepEqual(f.signals, []);
  assert.equal(f.mediaReports, 0, 'no stale media notification after hangup');
});

test('browser group start skips members who leave before their offer slot', async () => {
  const f = fixture();
  const started = f.start();
  f.releasePermission();
  await flush();
  assert.equal(f.peersCreated, 3);
  f.context.activeCall.participants.delete('eve');
  while (f.pendingOffers.length) await f.step();
  await started;
  assert.equal(f.peersCreated, 5);
  assert.deepEqual(f.signals.map(message => message.to).sort(), USERS.filter(user => user !== 'eve'));
});
