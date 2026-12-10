const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const WebSocket = require('ws');

function waitForEvent(socket, matches) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Timed out waiting for test socket event')), 4000);
    const onMessage = raw => {
      const event = JSON.parse(String(raw));
      if (matches(event)) finish(null, event);
    };
    const onError = error => finish(error);
    function finish(error, event) {
      clearTimeout(timeout);
      socket.off('message', onMessage);
      socket.off('error', onError);
      if (error) reject(error);
      else resolve(event);
    }
    socket.on('message', onMessage);
    socket.on('error', onError);
  });
}

test('group, profile and server reports expose only authorized, minimal evidence and share limits', { timeout: 30000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'minecord-extended-report-'));
  const cwd = path.resolve(__dirname, '..');
  const databaseFile = path.join(dir, 'synthetic.sqlite');
  const env = {
    ...process.env, DATABASE_URL: databaseFile, APP_OWNER_USER_ID: 'u-owner',
    MINECORD_MODERATION_ENABLED: 'true', NODE_ENV: 'test', RENDER: '',
  };
  let child;
  let socket;
  const otherSockets = [];
  try {
    const seed = spawnSync(process.execPath, ['-e', `
      const d = require('./server/database');
      const { createHash } = require('node:crypto');
      const time = Date.now();
      const users = Object.fromEntries(['owner','reporter','subject','other','outsider','newcomer'].map(username =>
        [username, {username,id:'u-'+username,displayName:'Profile '+username,avatar:'',createdAt:time,
          role:username==='newcomer'?'new_member':'member',onboardingCompletedAt:username==='newcomer'?null:time}]));
      const msg = (id, from, text) => ({id,from,text,at:time});
      const groupDms = {
        'gdm-visible': {id:'gdm-visible',name:'private group name',owner:'subject',members:['subject','reporter','other'],createdAt:time},
        'gdm-other': {id:'gdm-other',name:'unrelated group name',owner:'outsider',members:['subject','outsider','other'],createdAt:time}
      };
      const messages = {
        'gdm:gdm-visible': [msg('visible-msg','subject','Single visible message'),msg('sibling-msg','other','unrelated sibling text'),msg('own-msg','reporter','self text'),...Array.from({length:10},(_,i)=>msg('rate-'+i,'subject','test rate message '+i))],
        'gdm:gdm-other': [msg('unrelated-msg','subject','unrelated private conversation')],
        'dm:reporter::subject': [{...msg('legacy-msg','subject','Direct message for legacy storage'),to:'reporter'}],
        'sv-visible:ch-general': [msg('server-msg','subject','unrelated private server chat')]
      };
      const servers = [{id:'sv-visible',name:'private server name',owner:'subject',
        members:['subject','reporter','newcomer'],channels:[{id:'ch-general',name:'general',type:'text'}]}];
      d.writeState({ users, groupDms, messages, servers, friends: {}, invites: {}, dmRead: {}, groupRead: {} });
      for (const user of Object.values(users)) d.createSession(createHash('sha256').update('test-'+user.username).digest('hex'), user.id, time+3600000);
    `], { cwd, env, encoding: 'utf8' });
    assert.equal(seed.status, 0, seed.stderr);
    const listener = http.createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const port = listener.address().port;
    await new Promise((resolve, reject) => listener.close(err => err ? reject(err) : resolve()));
    const base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server/server.js'], { cwd, env: { ...env, PORT: String(port), APP_URL: base }, stdio: ['ignore','ignore','pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error(stderr);
      try { if ((await fetch(base + '/api/config')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.equal(ready, true, stderr);

    const prefix = '/api/moderation/reports';
    const cookie = name => `mc_session=test-${name}`;
    const get = (name, url = prefix) => fetch(base + url, {headers: {Cookie:cookie(name)}});
    const post = (name, body, url = prefix, origin = base) => fetch(base + url, {
      method:'POST', headers: {Cookie:cookie(name), Origin:origin, 'Content-Type':'application/json'}, body:JSON.stringify(body)
    });
    const group = (scope, messageId) => ({kind:'group',scope,messageId,reason:'spam'});
    const profile = subjectId => ({kind:'user',subjectId,reason:'privacy',description:'Evidence supplied by reporter'});
    const server = scope => ({kind:'server',scope,reason:'privacy',description:'Fixture server report details'});

    const status = await get('reporter','/api/moderation/status');
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await status.json(), {enabled:true,canReview:false});
    socket = new WebSocket(base.replace(/^http/, 'ws'), { headers:{ Origin:base, Cookie:cookie('reporter') } });
    await new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', bytes => {
        const event = JSON.parse(bytes);
        if (event.type !== 'ready') return;
        try { assert.equal(event.groupMessageReporting, true); assert.equal(event.userReporting, true); assert.equal(event.serverReporting, true); resolve(); }
        catch (err) { reject(err); }
      });
    });

    assert.equal((await post('reporter', group('gdm-visible','own-msg'))).status, 404);
    assert.equal((await post('reporter', group('gdm-other','unrelated-msg'))).status, 404);
    assert.equal((await post('reporter', group('gdm-visible','unrelated-msg'))).status, 404);
    assert.equal((await post('outsider', group('gdm-visible','visible-msg'))).status, 404);
    assert.equal((await post('newcomer', group('gdm-visible','visible-msg'))).status, 403);
    assert.equal((await post('reporter', group('gdm-visible','visible-msg'), prefix, 'https://invalid.example')).status, 403);
    assert.equal((await post('reporter', profile('u-outsider'))).status, 404);
    assert.equal((await post('reporter', profile('missing'))).status, 404);
    assert.equal((await post('reporter', profile('u-reporter'))).status, 404);
    assert.equal((await post('reporter', {...profile('u-subject'),messageId:'legacy-msg'})).status, 400);
    assert.equal((await post('reporter', {...profile('u-subject'),subjectUsername:'subject'})).status, 400);
    assert.equal((await post('reporter', server('sv-visible'), prefix, 'https://invalid.example')).status,403);
    assert.equal((await post('newcomer', server('sv-visible'))).status,403);
    assert.equal((await post('reporter', server('sv-visible:ch-general'))).status,400);
    assert.equal((await post('reporter', {...server('sv-visible'),messageId:'server-msg'})).status,400);
    assert.equal((await post('reporter', {...server('sv-visible'),serverName:'spoofed'})).status,400);
    const hiddenServer = await post('outsider', server('sv-visible'));
    const missingServer = await post('reporter', server('sv-missing'));
    assert.equal(hiddenServer.status,404);
    assert.equal(missingServer.status,404);
    assert.deepEqual(await hiddenServer.json(),await missingServer.json());
    assert.equal((await post('owner',server('sv-visible'))).status,404);
    const serverFiled = await post('reporter',server('sv-visible'));
    assert.equal(serverFiled.status,201);
    const serverReceipt = await serverFiled.json();
    assert.deepEqual(Object.keys(serverReceipt).sort(), ['reportId','status']);
    const duplicateServer = await post('reporter',server('sv-visible'));
    assert.equal(duplicateServer.status,200);
    assert.deepEqual(await duplicateServer.json(),serverReceipt);


    const groupFiled = await post('reporter', {...group('gdm-visible','visible-msg'),text:'spoofed evidence',owner:'outsider'});
    assert.equal(groupFiled.status, 201);
    const groupReceipt = await groupFiled.json();
    assert.deepEqual(Object.keys(groupReceipt).sort(), ['reportId','status']);
    const duplicate = await post('reporter', group('gdm-visible','visible-msg'));
    assert.equal(duplicate.status, 200);
    assert.deepEqual(await duplicate.json(), groupReceipt);
    const userFiled = await post('reporter', profile('u-subject'));
    assert.equal(userFiled.status, 201);
    const userReceipt = await userFiled.json();
    const sameUser = await post('reporter', {kind:'user',subjectUsername:'SuBjEcT',reason:'other'});
    assert.equal(sameUser.status, 200);
    assert.deepEqual(await sameUser.json(), userReceipt);
    assert.equal((await post('reporter',{kind:'dm',scope:'subject',messageId:'legacy-msg',reason:'other'})).status, 201);

    const groupOnly = await post('reporter',{kind:'user',subjectUsername:'other',reason:'other'});
    assert.equal(groupOnly.status, 201);
    assert.equal((await get('reporter')).status, 403);
    const serverOwnerQueue = await get('subject');
    assert.equal(serverOwnerQueue.status, 200);
    assert.deepEqual(await serverOwnerQueue.json(), {reports:[]});
    const serverResolve = prefix + '/' + serverReceipt.reportId + '/resolve';
    assert.equal((await post('subject',{decision:'reviewed'},serverResolve)).status,404);
    assert.equal((await post('owner',{decision:'removed'},serverResolve)).status,409);
    assert.equal((await get('outsider')).status, 403);
    const ownerQueue = await (await get('owner')).json();
    assert.equal(ownerQueue.reports.length, 5);
    const serverRow = ownerQueue.reports.find(row=>row.reportId===serverReceipt.reportId);
    assert.deepEqual(serverRow,{reportId:serverReceipt.reportId,kind:'server',serverId:'sv-visible',
      subjectId:null,messageId:null,channelScope:null,messageText:null,reason:'privacy',
      description:'Fixture server report details',createdAt:serverRow.createdAt,canRemove:false});
    assert.doesNotMatch(JSON.stringify(serverRow), /private server name|ch-general|server-msg|unrelated private server chat/);
    assert.equal((await post('owner',{decision:'reviewed'},serverResolve)).status,200);
    assert.equal((await post('owner',{decision:'dismissed'},serverResolve)).status,409);
    const groupRow = ownerQueue.reports.find(row=>row.reportId===groupReceipt.reportId);
    assert.equal(groupRow.kind, 'group');
    assert.equal(groupRow.subjectId, 'u-subject');
    assert.equal(groupRow.channelScope, null);
    assert.equal(groupRow.messageText, 'Single visible message');
    assert.equal(groupRow.canRemove, true);
    const userRow = ownerQueue.reports.find(row=>row.reportId===userReceipt.reportId);
    assert.equal(userRow.kind, 'user');
    assert.equal(userRow.channelScope, null);
    assert.equal(userRow.messageId, null);
    assert.equal(userRow.messageText, null);
    assert.equal(userRow.canRemove, false);
    assert.equal(userRow.description, 'Evidence supplied by reporter');
    assert.doesNotMatch(JSON.stringify(ownerQueue), /gdm-visible|private group name|unrelated|spoofed|u-reporter/);

    const observed = [];
    const connect = async name => {
      const live = new WebSocket(base.replace(/^http/, 'ws'), { headers: { Origin:base, Cookie:cookie(name) } });
      otherSockets.push(live);
      await waitForEvent(live, event => event.type === 'ready');
      return live;
    };
    const [anotherMember, outsider] = await Promise.all([connect('other'), connect('outsider')]);
    outsider.on('message', raw => {
      const event = JSON.parse(String(raw));
      if (event.type === 'message_deleted') observed.push(event);
    });
    const groupResolve = prefix + '/' + groupReceipt.reportId + '/resolve';
    const reporterDeletion = waitForEvent(socket, event => event.type === 'message_deleted');
    const memberDeletion = waitForEvent(anotherMember, event => event.type === 'message_deleted');
    const removed = await post('owner', {decision:'removed'}, groupResolve);
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), {reportId:groupReceipt.reportId,status:'removed'});
    const groupDeletion = {type:'message_deleted',scope:'gdm:gdm-visible',groupId:'gdm-visible',messageId:'visible-msg'};
    assert.deepEqual(await reporterDeletion, groupDeletion);
    assert.deepEqual(await memberDeletion, groupDeletion);
    const history = waitForEvent(socket, event => event.type === 'group_dm_history');
    socket.send(JSON.stringify({type:'group_dm_history',groupId:'gdm-visible'}));
    const visibleMessages = (await history).messages;
    assert.ok(visibleMessages.some(message=>message.id==='sibling-msg'));
    assert.ok(!visibleMessages.some(message=>message.id==='visible-msg'));
    const outsiderHistory = waitForEvent(outsider, event => event.type === 'group_dm_history');
    outsider.send(JSON.stringify({type:'group_dm_history',groupId:'gdm-other'}));
    assert.deepEqual((await outsiderHistory).messages.map(message=>message.id), ['unrelated-msg']);
    assert.deepEqual(observed,[]);
    assert.equal((await post('owner', {decision:'removed'}, groupResolve)).status, 200);
    const resolvePath = prefix + '/' + userReceipt.reportId + '/resolve';
    assert.equal((await post('owner', {decision:'removed'}, resolvePath)).status,409);
    assert.equal((await post('reporter',{decision:'dismissed'},resolvePath)).status,403);
    assert.equal((await post('owner',{decision:'dismissed'},resolvePath)).status,200);
    assert.equal((await post('owner',{decision:'reviewed'},resolvePath)).status,409);
    const nextUser = await post('reporter',profile('u-subject'));
    assert.equal(nextUser.status,201);
    assert.notEqual((await nextUser.json()).reportId,userReceipt.reportId);
    let pendingGroupReport;
    for (let i=0;i<4;i++) {
      const filed = await post('reporter', group('gdm-visible','rate-'+i));
      assert.equal(filed.status,201);
      if (i===0) pendingGroupReport = (await filed.json()).reportId;
    }
    const rateLimited = await post('reporter', group('gdm-visible','rate-4'));
    assert.equal(rateLimited.status,429);
    assert.equal(rateLimited.headers.get('retry-after'),'3600');

    const leftGroup = new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.on('message', bytes => {
        const event = JSON.parse(bytes);
        if (event.type === 'group_dm_left' && event.groupId === 'gdm-visible') resolve();
      });
    });
    socket.send(JSON.stringify({type:'group_dm_leave',groupId:'gdm-visible'}));
    await leftGroup;
    const departed = await post('owner', {decision:'removed'}, prefix + '/' + pendingGroupReport + '/resolve');
    assert.equal(departed.status,409);
    assert.equal((await departed.json()).code,'message_unavailable');
    assert.equal((await post('reporter', group('gdm-visible','visible-msg'))).status,404);
    assert.equal((await post('reporter', {kind:'user',subjectUsername:'other',reason:'other'})).status,404);
    // A separate, still-visible DM relationship remains reportable after leaving.
    assert.equal((await post('reporter',profile('u-subject'))).status,200);
    const leftServer = waitForEvent(socket,event=>event.type==='server_removed'&&event.serverId==='sv-visible');
    socket.send(JSON.stringify({type:'server_leave',serverId:'sv-visible'}));
    await leftServer;
    assert.equal((await post('reporter',server('sv-visible'))).status,404);


    const inspect = spawnSync(process.execPath, ['-e', `
      const { DatabaseSync }=require('node:sqlite'), assert=require('node:assert/strict');
      const d=new DatabaseSync(process.env.DATABASE_URL);
      const report=d.prepare('SELECT status,description,message_id,message_text FROM moderation_extended_reports WHERE id=?').get(${JSON.stringify(userReceipt.reportId)});
      assert.deepEqual({...report},{status:'dismissed',description:null,message_id:null,message_text:null});
      const saved=JSON.parse(d.prepare('SELECT value FROM app_state WHERE id=1').get().value);
      assert.ok(!saved.messages['gdm:gdm-visible'].some(message=>message.id==='visible-msg'));
      assert.ok(saved.messages['gdm:gdm-visible'].some(message=>message.id==='sibling-msg'));
      assert.equal(d.prepare('SELECT actor_id FROM moderation_extended_removals WHERE report_id=?').get(${JSON.stringify(groupReceipt.reportId)}).actor_id,'u-owner');
      const rows=d.prepare('SELECT action FROM moderation_extended_audit WHERE report_id=? ORDER BY created_at').all(${JSON.stringify(userReceipt.reportId)});
      assert.deepEqual(rows.map(r=>r.action),['submitted','dismissed']);
      const whole=d.prepare('SELECT status,description,server_id FROM moderation_server_reports WHERE id=?').get(${JSON.stringify(serverReceipt.reportId)});
      assert.deepEqual({...whole},{status:'reviewed',description:null,server_id:'sv-visible'});
      assert.deepEqual(d.prepare('SELECT action FROM moderation_server_audit WHERE report_id=? ORDER BY created_at').all(${JSON.stringify(serverReceipt.reportId)}).map(r=>r.action),['submitted','reviewed']);
      assert.ok(saved.messages['sv-visible:ch-general'].some(message=>message.id==='server-msg'));

    `], { cwd, env, encoding:'utf8' });
    assert.equal(inspect.status,0,inspect.stderr);
  } finally {
    socket?.terminate();
    for (const live of otherSockets) live.terminate();
    if (child && child.exitCode === null && child.signalCode === null) {
      const stop = once(child, 'exit');
      child.kill('SIGTERM');
      await stop;
    }
    rmSync(dir, {force:true,recursive:true});
  }
});
