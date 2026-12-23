const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const html = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const calls = readFileSync(path.join(ROOT, 'public', 'calls.js'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));

function button(id) {
  const match = html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`, 'i'));
  assert.ok(match, `Expected a ${id} button in public/index.html`);
  return match[0];
}

test('call actions use distinct Lucide-style icons and accessible labels', () => {
  const voice = button('callBtn');
  const video = button('videoCallBtn');
  const group = button('groupCallBtn');
  const invite = button('inviteBtn');

  assert.match(voice, /#icon-call/);
  assert.match(voice, /aria-label="Start voice call"/);
  assert.match(video, /#icon-video/);
  assert.match(video, /aria-label="Start video call"/);
  assert.match(group, /#icon-group-call/);
  assert.doesNotMatch(group, /#icon-video/);
  assert.match(group, /aria-label="Start group call"/);
  assert.match(invite, /#icon-user-plus/);
  assert.match(invite, /aria-label="Invite people to this server"/);

  assert.match(html, /<symbol id="icon-video-off"/);
  assert.match(html, /<symbol id="icon-mic-off"/);
  assert.match(html, /<symbol id="icon-user-plus"/);
  assert.match(html, /<symbol id="icon-group-call"/);
  assert.match(html, /<symbol id="icon-hangup"/);
});

test('call surface has persistent End call and complete media controls', () => {
  const start = html.indexOf('<div id="callBar"');
  const end = html.indexOf('<div id="callInviteModal"', start);
  const bar = html.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(bar, /id="endCall"[^>]*class="[^"]*danger[^"]*callEnd/);
  assert.match(bar, /aria-label="End call"/);
  assert.match(bar, />End call</);
  assert.match(bar, /id="muteBtn"/);
  assert.match(bar, /id="cameraBtn"/);
  assert.match(bar, /id="addCallPeopleBtn"/);
  assert.match(bar, /id="deafenBtn"/);
  assert.match(bar, /id="callVideoGrid"/);
  assert.match(bar, /id="callAvatarGrid"/);
  assert.match(bar, /id="callLocalVideo"/);
  assert.match(bar, /id="callAudioDevice"/);
  assert.match(bar, /aria-label="Your camera preview"/);
});

test('calls.js implements real media, negotiation, invitations, and cleanup', () => {
  assert.match(calls, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(calls, /new RTCPeerConnection/);
  assert.match(calls, /createOffer/);
  assert.match(calls, /setRemoteDescription/);
  assert.match(calls, /onicecandidate/);
  assert.match(calls, /type: 'call_invite'/);
  assert.match(calls, /type: 'call_media'/);
  assert.match(calls, /call_member_invited/);
  assert.match(calls, /enumerateDevices/);
  assert.match(calls, /replaceTrack/);
  assert.match(calls, /\.stop\(\)/);
  assert.match(calls, /function finishCall/);
  assert.match(calls, /function restartCallPeer/);
  assert.match(calls, /activeCall\.invited/);
});

test('call state updates are event-driven and stats sampling is bounded during group calls', async () => {
  const start = html.indexOf('function monitorPeer(');
  const end = html.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, 'expected the active app call monitor');
  const monitorSource = html.slice(start, end + 2);
  const statuses = [];
  let intervalMs = 0;
  let renderCount = 0;
  let restartCount = 0;
  const context = {
    connectionStates: new Map(),
    peerMonitorTimers: new Map(),
    relayStates: new Map(),
    speakingPeers: new Set(),
    setVoiceStatus: (message, kind) => statuses.push({ message, kind }),
    renderCallBar: () => { renderCount += 1; },
    setInterval: (_callback, milliseconds) => { intervalMs = milliseconds; return 1; },
    clearInterval: () => {},
    console
  };
  const monitorPeer = vm.runInNewContext(`(${monitorSource})`, context);
  const pc = {
    connectionState: 'connecting',
    iceConnectionState: 'checking',
    getStats: async () => new Map()
  };

  monitorPeer(pc, 'peer', async () => { restartCount += 1; });
  assert.equal(intervalMs, 2000);
  assert.equal(context.connectionStates.get('peer'), 'connecting');

  pc.connectionState = 'disconnected';
  pc.onconnectionstatechange();
  assert.equal(context.connectionStates.get('peer'), 'disconnected');
  assert.deepEqual(statuses, [], 'peer transitions must not set a global media error');
  assert.equal(renderCount, 2);

  pc.connectionState = 'failed';
  pc.oniceconnectionstatechange();
  assert.equal(context.connectionStates.get('peer'), 'failed');
  await Promise.resolve();
  assert.equal(restartCount, 1);
  assert.deepEqual(statuses, []);
  assert.equal(renderCount, 3);

  pc.connectionState = 'connected';
  pc.onconnectionstatechange();
  assert.equal(context.connectionStates.get('peer'), 'connected');
  assert.equal(renderCount, 4);
  pc.oniceconnectionstatechange();
  assert.equal(renderCount, 4, 'duplicate transport events must not repaint');

  context.peerMonitorTimers.delete(pc);
  pc.connectionState = 'closed';
  pc.onconnectionstatechange();
  assert.equal(context.connectionStates.get('peer'), 'connected', 'closed peer callback must not replace live status');
});

test('voice-only calls render avatars instead of an empty video area', () => {
  assert.match(calls, /function renderCallAvatarGrid/);
  assert.match(calls, /function renderCallVideoGrid/);
  assert.match(calls, /callAvatarGrid/);
  assert.match(calls, /Waiting for someone to join/);
});

test('each caller sees their own voice tile in call and accurate remote connection status', () => {
  const startup = calls.lastIndexOf('  enhanceIncomingCall();');
  assert.ok(startup > 0);
  for (const [local, remote] of [['alex', 'sam'], ['sam', 'alex']]) {
    const grid = { innerHTML: '', childElementCount: 2 };
    const states = new Map();
    const ctx = {
      window: {}, me: { username: local }, connectionStates: states,
      speakingPeers: new Set(), $: id => id === 'callAvatarGrid' ? grid : null,
      esc: value => value, userObj: username => ({ username }), avatar: () => '',
      serverMemberProfiles: {}, memberDirectory: {}
    };
    vm.runInNewContext(calls.slice(0, startup) + 'window.renderCallAvatarGrid = renderCallAvatarGrid;\n})();', ctx);
    const statuses = () => [...grid.innerHTML.matchAll(/<b>([^<]+)<\/b><small>([^<]+)<\/small>/g)]
      .map(([, name, status]) => [name, status]);
    ctx.window.renderCallAvatarGrid(['alex', 'sam']);
    assert.deepEqual(Object.fromEntries(statuses()), { You: 'In call', [remote]: 'Connecting…' });
    states.set(remote, 'connected');
    ctx.window.renderCallAvatarGrid(['alex', 'sam']);
    assert.deepEqual(Object.fromEntries(statuses()), { You: 'In call', [remote]: 'Connected' });
    states.set(remote, 'disconnected');
    ctx.window.renderCallAvatarGrid(['alex', 'sam']);
    assert.deepEqual(Object.fromEntries(statuses()), { You: 'In call', [remote]: 'Reconnecting…' });
  }
});

test('mobile call layout keeps controls in the viewport', () => {
  assert.match(head, /\.callBar\{position:fixed;[^}]*bottom:18px/);
  assert.match(head, /@media\(max-width:768px\)\{[\s\S]*?\.callBar\{[^}]*left:8px[^}]*right:8px[^}]*bottom:8px/);
  assert.match(head, /\.callFooter\{[^}]*position:sticky[^}]*bottom:0/);
  assert.match(head, /\.callButtons\{[^}]*flex-wrap:wrap/);
});

test('server invitations stay separate from active-call invitations', () => {
  assert.match(html, /id="inviteModal"/);
  assert.match(html, /id="inviteSearchInput"/);
  assert.match(html, /id="inviteLinkInput"/);
  assert.match(html, /id="inviteServerName"/);
  assert.match(html, /id="callInviteModal"/);
  assert.match(html, /id="callInviteSearch"/);
  assert.match(calls, /openInviteModal/);
  assert.notEqual(html.indexOf('id="inviteModal"'), html.indexOf('id="callInviteModal"'));
});

test('adding a camera during a pending WebRTC offer renegotiates after the answer', async () => {
  const messages = [];
  const peer = {
    signalingState: 'have-local-offer',
    getSenders() { return []; },
    addTrack(track) { this.track = track; return { track }; },
    async createOffer() { return { type: 'offer', sdp: this.track.kind }; },
    async setLocalDescription(description) {
      this.localDescription = description;
      this.signalingState = 'have-local-offer';
    }
  };
  const track = { kind: 'video', readyState: 'live' };
  const callContext = {
    window: {},
    activeCall: { id: 'call-one' },
    me: { username: 'alice' },
    callPeers: new Map([['bob', peer]]),
    localStream: { getVideoTracks: () => [], addTrack() {} },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getVideoTracks: () => [track] }) } },
    send: message => messages.push(message),
    setRemoteDescription: async pc => { pc.signalingState = 'stable'; },
    console
  };
  const startup = calls.lastIndexOf('  enhanceIncomingCall();');
  assert.ok(startup > 0);
  vm.runInNewContext(calls.slice(0, startup)
    .replace('function renderCallBar() {', 'function unusedRenderCallBar() {') +
    'function renderCallBar() {}\nObject.assign(window, { addCameraTrack, callSignal });\n})();', callContext);

  await callContext.window.addCameraTrack();
  assert.equal(messages.length, 0);
  await callContext.window.callSignal({
    callId: 'call-one',
    from: 'bob',
    data: { description: { type: 'answer' } }
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].callId, 'call-one');
  assert.equal(messages[0].to, 'bob');
  assert.equal(messages[0].data.description.sdp, 'video');
});

test('screen sharing replaces camera video and restores it when sharing stops', async () => {
  const updates = [];
  const makeTrack = () => ({ kind: 'video', readyState: 'live', enabled: true, stop() { this.readyState = 'ended'; }, addEventListener() {} });
  const camera = makeTrack();
  const display = makeTrack();
  const sender = { track: camera, async replaceTrack(track) { this.track = track; } };
  const context = {
    window: {}, activeCall: { id: 'screen-test', mediaType: 'video' }, me: { username: 'alice' },
    callPeers: new Map([['bob', { getSenders: () => [sender] }]]),
    localStream: { getVideoTracks: () => [camera], getAudioTracks: () => [] },
    navigator: { mediaDevices: { getDisplayMedia: async () => ({ getVideoTracks: () => [display], getTracks: () => [display] }) } },
    send: message => updates.push(message)
  };
  const startup = calls.lastIndexOf('  enhanceIncomingCall();');
  vm.runInNewContext(calls.slice(0, startup)
    .replace('function renderCallBar() {', 'function unusedRenderCallBar() {') +
    'function renderCallBar() {}\nwindow.toggleDisplaySharing = toggleDisplaySharing;\n})();', context);
  await context.window.toggleDisplaySharing();
  assert.equal(sender.track, display);
  assert.equal(camera.readyState, 'live');
  assert.equal(updates.at(-1).video, true);
  await context.window.toggleDisplaySharing();
  assert.equal(display.readyState, 'ended');
  assert.equal(sender.track, camera);
  assert.equal(updates.at(-1).video, false);
});

test('microphone switching restores existing WebRTC tracks on a partial failure', async () => {
  const assert = require('node:assert/strict');
  const vm = require('node:vm');
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../public/calls.js'), 'utf8');
  const start = source.indexOf('  async function switchCallAudioInput');
  const end = source.indexOf('  function startPrivateCall', start);
  assert.ok(start >= 0 && end > start);

  const oldTrack = { kind: 'audio', stop: () => assert.fail('existing microphone must remain live') };
  let stopped = false;
  const newTrack = { kind: 'audio', stop: () => { stopped = true; } };
  const sender = { track: oldTrack, async replaceTrack(track) { this.track = track; } };
  const rejectingSender = { track: oldTrack, async replaceTrack() { throw new Error('replace failed'); } };
  const callUi = { mediaGeneration: 1, deviceBusy: false };
  const execute = vm.runInNewContext(source.slice(start, end) + '\nswitchCallAudioInput', {
    activeCall: { id: 1 },
    callUi,
    requestCallMedia: async (_constraints, generation) => {
      assert.equal(generation, 1);
      return { getAudioTracks: () => [newTrack] };
    },
    localStream: { getAudioTracks: () => [oldTrack] },
    muted: false,
    callPeers: new Map([['a', { getSenders: () => [sender] }], ['b', { getSenders: () => [rejectingSender] }]]),
    serverPeers: new Map(),
    voiceErrorMessage: error => error.message,
    renderCallBar() {},
    refreshCallAudioDevices() {}
  });
  await execute('second-microphone');
  assert.equal(sender.track, oldTrack);
  assert.equal(callUi.deviceBusy, false);
  assert.equal(callUi.mediaWarning, 'replace failed');
  assert.equal(stopped, true);
});

test('server call acceptance and termination clear only their matching incoming prompt', () => {
  const start = calls.indexOf('  function handleCallMessage');
  const end = calls.indexOf('  function enhanceIncomingCall', start);
  const context = {
    activeCall: null, me: { username: 'alice' }, callUi: {},
    callMessageTypes: new Set(['call_accepted', 'call_ended']),
    dismissCallNotice() {}, closeCallInviteModal() {}, startCall() {},
    dismissIncomingCall(id) { dismissed.push(id); },
    finishCall() { context.activeCall = null; },
    showCallNotice() {}
  };
  const dismissed = [];
  const handle = vm.runInNewContext(calls.slice(start, end) + '\nhandleCallMessage', context);
  handle({ type: 'call_accepted', callId: 'voice-call', participants: ['alice'] });
  assert.equal(context.activeCall.id, 'voice-call');
  handle({ type: 'call_ended', callId: 'voice-call', by: 'alice' });
  assert.equal(context.activeCall, null);
  assert.deepEqual(dismissed, ['voice-call', 'voice-call']);
});

test('call relay diagnostics prefer the selected audio transport over a stale nominated relay', () => {
  const start = html.indexOf('function selectedCallRoute(');
  const end = html.indexOf('\nfunction monitorPeer(', start);
  assert.ok(start >= 0 && end > start);
  const route = vm.runInNewContext('(' + html.slice(start, end) + ')');
  const stats = new Map([
    ['audio', {type:'inbound-rtp',kind:'audio',transportId:'transport'}],
    ['transport',{type:'transport',selectedCandidatePairId:'active'}],
    ['active',{type:'candidate-pair',state:'succeeded',localCandidateId:'host',remoteCandidateId:'reflexive',bytesSent:23,bytesReceived:31}],
    ['stale',{type:'candidate-pair',state:'succeeded',nominated:true,localCandidateId:'relay',remoteCandidateId:'reflexive'}],
    ['host',{candidateType:'host'}],['reflexive',{candidateType:'srflx'}],['relay',{candidateType:'relay'}],
  ]);
  assert.deepEqual({...route(stats)},{type:'direct',bytesSent:23,bytesReceived:31});
  stats.get('transport').selectedCandidatePairId='stale';
  assert.equal(route(stats).type,'relay');
  stats.get('transport').selectedCandidatePairId='unavailable';
  assert.equal(route(stats),null);
  stats.delete('transport');
  assert.equal(route(stats).type,'relay');
  stats.get('active').nominated=true;
  assert.equal(route(stats),null);
  assert.match(html,/peer\.route=selectedCallRoute\(stats\)/);
});

test('early SDP waits for mobile media permission before creating or answering a peer', async () => {
  const outbound = [];
  const peers = new Map();
  const audio = { kind: 'audio', readyState: 'live' };
  const camera = { kind: 'video', readyState: 'live' };
  let grant;
  const getPermission = new Promise(resolve => { grant = resolve; });
  const stream = { getTracks: () => [audio, camera] };
  const context = {
    window: {}, activeCall: { id: 'call-race', mediaType: 'video', participants: new Set(['zane', 'alex']) },
    me: { username: 'zane' }, callPeers: peers, rtcConfig: { iceServers: [] }, rtcWarnings: [],
    localStream: null, send: message => outbound.push(message), monitorPeer() {},
    shouldInitiatePeer: () => false, AbortController, setTimeout, clearTimeout, console,
    fetch: async () => ({ ok: true, json: async () => ({ iceServers: [{ urls: 'stun:example.invalid' }] }) }),
    setRemoteDescription: async (pc, description) => { pc.remoteDescription = description; },
    RTCPeerConnection: class {
      constructor(config) { this.config = config; this.signalingState = 'stable'; this.tracks = []; }
      addTrack(track) { this.tracks.push(track); }
      async createAnswer() { return { type: 'answer', sdp: this.tracks.map(track => track.kind).join(',') }; }
      async setLocalDescription(answer) { this.localDescription = answer; }
    },
    getPermission
  };
  const source = calls.slice(0, calls.lastIndexOf('  enhanceIncomingCall();'));
  vm.runInNewContext(source
    .replace('function renderCallBar() {', 'function unusedRenderCallBar() {')
    .replace('function startCallTimer() {', 'function unusedStartCallTimer() {')
    .replace('function sendCallMediaState() {', 'function unusedSendCallMediaState() {')
    .replace('function refreshCallAudioDevices() {', 'function unusedRefreshCallAudioDevices() {')
    .replace('function acquireCallMedia(wantsVideo) {', 'function unusedAcquireCallMedia(wantsVideo) {') +
    'function renderCallBar(){} function startCallTimer(){} function sendCallMediaState(){} async function refreshCallAudioDevices(){}\n' +
    'async function acquireCallMedia(){localStream=await getPermission;}\n' +
    'Object.assign(window,{startCall,callSignal});})();', context);
  const startup = context.window.startCall();
  const signal = context.window.callSignal({callId:'call-race',from:'alex',data:{description:{type:'offer'}}});
  assert.equal(peers.size, 0);
  assert.equal(outbound.length, 0);
  grant(stream);
  await Promise.all([startup, signal]);
  assert.equal(outbound[0].data.description.sdp, 'audio,video');
  assert.equal(peers.get('alex').config.iceServers[0].urls, 'stun:example.invalid');
});

test('call ICE refresh deduplicates and renews before expiry without losing transport policy', async () => {
  const now = 1800000000000;
  let time = now;
  let requests = 0;
  class TestDate extends Date { static now() { return time; } }
  const context = {
    window: {}, me: { username: 'alice' }, Date: TestDate, AbortController, setTimeout, clearTimeout,
    rtcConfig: { iceTransportPolicy: 'relay', iceServers: [] }, rtcWarnings: [],
    fetch: async (_url, options) => {
      requests += 1;
      assert.equal(options.cache, 'no-store');
      return { ok: true, json: async () => ({
        iceServers: [{ urls: 'turn:example.invalid', username: 'fixture', credential: 'fixture-only' }],
        turn: { configured: true, expiresAt: (time + 3600000) / 1000 }
      }) };
    }
  };
  const source = calls.slice(0, calls.lastIndexOf('  enhanceIncomingCall();'));
  vm.runInNewContext(source + 'window.refreshPrivateCallIce=refreshPrivateCallIce;})();', context);
  const refresh = context.window.refreshPrivateCallIce;
  await Promise.all([refresh(), refresh()]);
  assert.equal(requests, 1);
  assert.equal(context.rtcConfig.iceTransportPolicy, 'relay');
  time = now + 3590000;
  await refresh();
  assert.equal(requests, 2);
});

test('browser uses scoped leave only for groups after the authenticated ready advertises it', () => {
  const start = calls.indexOf('  function sendCallDeparture(');
  const end = calls.indexOf('  function finishCall(', start);
  assert.ok(start >= 0 && end > start);
  const sent = [];
  const context = {callLeaveSupported: false, send: frame => sent.push({...frame})};
  const depart = vm.runInNewContext(calls.slice(start, end) + '\nsendCallDeparture', context);
  depart({id: 'older', type: 'group'});
  context.callLeaveSupported = true;
  depart({id: 'group', type: 'group'});
  depart({id: 'private', type: 'private'});
  assert.deepEqual(sent, [
    {type: 'call_end', callId: 'older'},
    {type: 'call_leave', callId: 'group'},
    {type: 'call_end', callId: 'private'},
  ]);
});


test('server removal tears down only matching local voice media, including when reading another server', () => {
  const start = html.indexOf("if(m.type==='server_removed')");
  const end = html.indexOf("if(m.type==='history'", start);
  assert(start >= 0 && end > start);
  const source = html.slice(start, end);
  for (const [room, expected] of [['old:voice', [false]], ['old-other:voice', []], [null, []]]) {
    const calls = [];
    const context = {
      m: { type: 'server_removed', serverId: 'old' },
      voiceRoom: room, servers: [{id: 'old'}, {id: 'old-other'}],
      currentServer: {id: 'old-other'}, currentDM: null, currentGroupDm: null,
      leaveServerVoice: notify => calls.push(notify),
      renderServers() {}, renderDMs() {}, showAlert() {}
    };
    vm.runInNewContext(source, context);
    assert.deepEqual(calls, expected);
    assert.deepEqual(context.servers.map(s => s.id), ['old-other']);
  }
});

test('revoked voice membership during microphone prompt stops late capture without sending a join', async () => {
  const start = html.indexOf('async function joinServerVoice()');
  const end = html.indexOf('function leaveServerVoice(', start);
  assert(start >= 0 && end > start);
  for (const activeCall of [null, {id: 'private-call'}]) {
    let resolveMic; let stopped = 0;
    const sent = [];
    const context = {
      scope: () => 'old:voice', ws: {readyState: 1},
      voiceRoom: null, activeCall, serverPeers: new Map(),
      servers: [{id: 'old', channels: [{id:'voice', type:'voice'}]}],
      mic: () => new Promise(resolve => { resolveMic = resolve; }),
      stopMic: () => stopped++, send: m => sent.push(m),
      show() {}, setVoiceStatus() {}, renderCallBar() {},
      voiceErrorMessage: e => { throw e; }
    };
    const join = vm.runInNewContext('(' + html.slice(start, end) + ')', context);
    const pending = join();
    context.servers = [];
    resolveMic();
    await pending;
    assert.equal(stopped, activeCall ? 0 : 1);
    assert.deepEqual(sent, []);
    assert.equal(context.voiceRoom, null);
  }
});
