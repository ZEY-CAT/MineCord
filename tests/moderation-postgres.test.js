// Opt-in: MINECORD_TEST_POSTGRES_BIN=/path/to/postgresql/bin node --test tests/moderation-postgres.test.js
// Start a fresh loopback-only PostgreSQL cluster. Never consume DATABASE_URL.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const bin = process.env.MINECORD_TEST_POSTGRES_BIN;
const root = path.resolve(__dirname, '..');

async function loopbackPort() {
  const server = net.createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

test('isolated PostgreSQL: moderation and extended reports preserve existing accounts, sessions, and messages', {
  skip: bin ? false : 'set MINECORD_TEST_POSTGRES_BIN to local PostgreSQL binaries',
  timeout: 60_000
}, async () => {
  const { Client } = require('pg');
  const port = await loopbackPort();
  const directory = mkdtempSync(path.join(os.tmpdir(), 'mc-moderation-pg-'));
  const cluster = path.join(directory, 'cluster');
  const passwordFile = path.join(directory, 'fixture-password');
  const password = randomBytes(21).toString('hex');
  const user = 'minecord_fixture';
  const bareEnv = { PATH: process.env.PATH, HOME: directory, LANG: 'C', LC_ALL: 'C' };
  const url = `postgresql://${user}:${password}@127.0.0.1:${port}/postgres?sslmode=disable`;
  const env = { ...bareEnv, DATABASE_URL: url, MINECORD_DATA_DIR: directory };
  writeFileSync(passwordFile, password + '\n', { mode: 0o600 });

  function postgres(name, args) {
    return spawnSync(path.join(bin, name), args, { env: bareEnv, timeout: 8000, encoding: 'utf8' });
  }
  function check(result) {
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
  }
  function app(code) {
    check(spawnSync(process.execPath, ['-e', code], { env, cwd: root, timeout: 20_000, encoding: 'utf8' }));
  }

  let started = false;
  let sql;
  let appProcess;
  let appStopped;
  try {
    check(postgres('initdb', ['-D', cluster, '-U', user, '--auth=scram-sha-256', '--pwfile=' + passwordFile, '--no-locale']));
    check(postgres('pg_ctl', ['-D', cluster, '-l', path.join(directory, 'postgres.log'), '-o',
      `-h 127.0.0.1 -p ${port} -k ''`, '-w', '-t', '5', 'start']));
    started = true;
    app(`
      const db = require('./server/database');
      const at = Date.now();
      const { createHash } = require('node:crypto');
      const tokenHash = login => createHash('sha256').update(login).digest('hex');
      db.writeState({
        users: {
          reporter: { id: 'reporter-fixture', username: 'reporter', displayName: 'Reporter', createdAt: at, onboardingCompletedAt: at },
          buddy: { id: 'buddy-fixture', username: 'buddy', displayName: 'Buddy', createdAt: at, onboardingCompletedAt: at },
          owner: { id: 'owner-fixture', username: 'owner', displayName: 'Owner', createdAt: at, onboardingCompletedAt: at }
        },
        friends: { 'buddy::reporter': { a: 'buddy', b: 'reporter', by: 'buddy', status: 'accepted' } },
        servers: [{id:'pg-server',name:'Fixture private server',owner:'buddy',members:['buddy','reporter'],channels:[{id:'pg-general',name:'general',type:'text'}]}],
        groupDms: { 'pg-group': { id: 'pg-group', name: 'fixture secret group', owner: 'buddy', members: ['reporter', 'buddy', 'owner'], createdAt: at } },
        messages: {
          'dm:buddy::reporter': [{ id: 'original', from: 'buddy', to: 'reporter', text: 'Original test message', at }, { id: 'http-visible', from: 'buddy', to: 'reporter', text: 'HTTP fixture message', at }],
          'gdm:pg-group': [
            { id: 'pg-visible', from: 'buddy', text: 'Visible group report text', at },
            { id: 'pg-sibling', from: 'buddy', text: 'Unrelated fixture sibling text', at }
          ],
          'pg-server:pg-general': [{id:'pg-server-message',from:'buddy',text:'Unrelated server message',at}]
        }
      });
      db.createSession('existing-fixture-session', 'reporter-fixture', at + 600000);
      db.createSession(tokenHash('reporter-http'), 'reporter-fixture', at + 600000);
      db.createSession(tokenHash('reporter-old-device'), 'reporter-fixture', at + 600000);
      db.createSession(tokenHash('owner-http'), 'owner-fixture', at + 600000);
      db.createSession(tokenHash('buddy-http'), 'buddy-fixture', at + 600000);
    `);
    sql = new Client({ connectionString: url, ssl: false });
    await sql.connect();
    const one = async statement => (await sql.query(statement)).rows[0];
    const snapshot = await one('SELECT value FROM minecord.app_state');
    const users = (await sql.query('SELECT * FROM minecord.users ORDER BY id')).rows;
    // Model an existing installation just before the additive migration.
    await sql.query('DROP TABLE minecord.moderation_report_removals, minecord.moderation_report_audit, minecord.moderation_reports, minecord.moderation_extended_removals, minecord.moderation_extended_audit, minecord.moderation_extended_reports, minecord.moderation_server_audit, minecord.moderation_server_reports');

    app(`
      const assert = require('node:assert/strict');
      const db = require('./server/database');
      const state = db.loadState(null, {});
      assert.equal(state.users.reporter.id, 'reporter-fixture');
      assert.equal(state.friends['buddy::reporter'].status, 'accepted');
      assert.equal(state.messages['dm:buddy::reporter'][0].text, 'Original test message');
      assert.equal(db.findSession('existing-fixture-session').user_id, 'reporter-fixture');
      const now = Date.now();
      const evidence = { subjectId: 'buddy-fixture', channelScope: null, text: 'synthetic evidence' };
      const fixture = { id: 'fixture-1', reporterId: 'reporter-fixture', messageId: 'original', kind: 'dm',
        reason: 'spam', description: 'synthetic notes', evidence, at: now, since: now - 5000, limit: 1 };
      assert.deepEqual(db.fileModerationReport(fixture), { id: 'fixture-1', status: 'pending', created: true });
      assert.deepEqual(db.fileModerationReport({ ...fixture, id: 'duplicate' }), { id: 'fixture-1', status: 'pending' });
      assert.deepEqual(db.fileModerationReport({ ...fixture, id: 'blocked', messageId: 'other' }), { rateLimited: true });
      const lookup = cutoff => db.listPendingModerationReports(cutoff, {platform:true}, ()=>'message_unavailable');
      const pending = lookup(now - 5000);
      assert.equal(pending[0].messageText, 'synthetic evidence');
      assert.equal(pending[0].createdAt, now);
      assert.equal(pending[0].channelScope, null);
      assert.equal(Object.hasOwn(pending[0], 'reporterId'), false);
      const resolve = (decision, at) => db.resolveModerationReport({reportId:'fixture-1', actorId:'owner-fixture', decision, at, cutoff:now-5000, access:{platform:true}});
      assert.equal(resolve('reviewed', now+1).status, 'reviewed');
      assert.equal(resolve('dismissed', now+2).status, 'reviewed');
      assert.deepEqual(lookup(now - 5000), []);
      assert.throws(() => db.fileModerationReport({ ...fixture, limit: 10, id: 'bad-check', kind: 'not-allowed', messageId: 'bad' }));
      assert.deepEqual(db.fileModerationReport({ ...fixture, limit: 10, id: 'expired', messageId: 'expired', at: now - 7000 }),
        { id: 'expired', status: 'pending', created: true });
      assert.deepEqual(db.fileModerationReport({ ...fixture, limit: 10, id: 'expired-server', kind: 'server',
        messageId: null, evidence: {serverId:'pg-server'}, at: now - 8000 }),
        {id:'expired-server',status:'pending',created:true});
      db.expireModerationEvidence(now - 6000);
      const expired = lookup(now - 9000);
      assert.equal(expired.find(row=>row.reportId==='expired').messageText, null);
      assert.equal(expired.find(row=>row.reportId==='expired-server').description, null);
    `);
    assert.deepEqual(await one('SELECT value FROM minecord.app_state'), snapshot);
    assert.deepEqual((await sql.query('SELECT * FROM minecord.users ORDER BY id')).rows, users);
    assert.equal((await one("SELECT count(*) AS n FROM minecord.sessions WHERE token_hash='existing-fixture-session'")).n, '1');
    assert.deepEqual((await sql.query('SELECT id,status,message_text,description FROM minecord.moderation_reports ORDER BY id')).rows, [
      { id: 'expired', status: 'pending', message_text: null, description: null },
      { id: 'fixture-1', status: 'reviewed', message_text: null, description: null }
    ]);
    assert.deepEqual((await sql.query('SELECT report_id,actor_id,action FROM minecord.moderation_report_audit ORDER BY report_id,action')).rows, [
      { report_id: 'expired', actor_id: 'reporter-fixture', action: 'submitted' },
      { report_id: 'fixture-1', actor_id: 'owner-fixture', action: 'reviewed' },
      { report_id: 'fixture-1', actor_id: 'reporter-fixture', action: 'submitted' }
    ]);
    // Model the next additive upgrade while existing reviewed rows and their audit already exist.
    await sql.query('DROP TABLE minecord.moderation_extended_removals, minecord.moderation_extended_audit, minecord.moderation_extended_reports, minecord.moderation_server_audit, minecord.moderation_server_reports');
    const appPort = await loopbackPort();
    const origin = 'http://127.0.0.1:' + appPort;
    appProcess = spawn(process.execPath, ['server/server.js'], {
      cwd: root,
      env: { ...env, PORT: String(appPort), HOST: '127.0.0.1', APP_URL: origin,
        APP_OWNER_USER_ID: 'owner-fixture', MINECORD_MODERATION_ENABLED: 'true' },
      stdio: ['ignore', 'ignore', 'ignore']
    });
    appStopped = new Promise((resolve, reject) => {
      appProcess.once('exit', resolve);
      appProcess.once('error', reject);
    });
    let healthy = false;
    for (let i = 0; i < 50 && appProcess.exitCode === null; i++) {
      healthy = await fetch(origin + '/health', { signal: AbortSignal.timeout(500) })
        .then(res => res.ok, () => false);
      if (healthy) break;
      await delay(100);
    }
    assert.equal(healthy, true, 'synthetic application startup');
    const normalizedSnapshot = await one('SELECT value FROM minecord.app_state');
    const route = '/api/moderation/reports';
    const request = (endpoint, token, payload) => fetch(origin + endpoint, {
      signal: AbortSignal.timeout(4000),
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}),
      headers: { Origin: origin, 'Content-Type': 'application/json',
        ...(token ? { Cookie: 'mc_session=' + token } : {}) }
    });
    const auth = '/api/auth/me';
    const actions = '/api/auth/sessions/revoke-others';
    assert.equal((await request(auth,'reporter-old-device')).status, 200);
    const revoked = await fetch(origin+actions, {
      method:'POST', signal:AbortSignal.timeout(4000),
      headers:{Origin:origin,Cookie:'mc_session=reporter-http'},
    });
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(),{ok:true});
    assert.equal((await request(auth,'reporter-old-device')).status, 401);
    assert.equal((await request(auth,'reporter-http')).status, 200);
    assert.equal((await request(auth,'owner-http')).status, 200);
    assert.equal((await request(route)).status, 401);
    assert.equal((await request(route, 'reporter-http')).status, 403);
    const filed = await request(route, 'reporter-http', {
      kind: 'dm', scope: 'buddy', messageId: 'http-visible', reason: 'spam'
    });
    assert.equal(filed.status, 201);
    assert.equal(filed.headers.get('cache-control'), 'no-store');
    const { reportId } = await filed.json();
    const ownerQueue = await request(route, 'owner-http');
    assert.equal(ownerQueue.status, 200);
    const { reports } = await ownerQueue.json();
    assert.equal(reports.find(row => row.reportId === reportId).messageText, 'HTTP fixture message');
    assert.equal((await request(route + '/' + reportId + '/resolve', 'owner-http', { decision: 'removed' })).status, 200);
    assert.deepEqual((await sql.query('SELECT status,message_text FROM minecord.moderation_reports WHERE id = $1', [reportId])).rows,
      [{ status: 'reviewed', message_text: null }]);
    assert.equal((await one("SELECT count(*) AS n FROM minecord.messages WHERE id = 'http-visible'")).n, '0');
    const filedGroup = await request(route, 'reporter-http', {
      kind: 'group', scope: 'pg-group', messageId: 'pg-visible', reason: 'privacy'
    });
    assert.equal(filedGroup.status, 201);
    const groupId = (await filedGroup.json()).reportId;
    const filedProfile = await request(route, 'reporter-http', {
      kind: 'user', subjectId: 'buddy-fixture', reason: 'harassment', description: 'Fixture profile details'
    });
    assert.equal(filedProfile.status, 201);
    const profileId = (await filedProfile.json()).reportId;
    const duplicate = await request(route, 'reporter-http', { kind: 'user', subjectUsername: 'buddy', reason: 'privacy' });
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).reportId, profileId);
    const extendedQueue = (await (await request(route, 'owner-http')).json()).reports;
    assert.equal(extendedQueue.find(row => row.reportId === groupId).messageText, 'Visible group report text');
    assert.equal(extendedQueue.find(row => row.reportId === groupId).channelScope, null);
    assert.equal(extendedQueue.find(row => row.reportId === profileId).messageText, null);
    assert.equal(extendedQueue.find(row => row.reportId === profileId).messageId, null);
    assert.doesNotMatch(JSON.stringify(extendedQueue), /fixture secret group|pg-group|Unrelated fixture sibling text|reporter-fixture/);
    assert.equal((await request(route + '/' + groupId + '/resolve', 'owner-http', { decision: 'removed' })).status, 200);
    assert.equal((await request(route + '/' + profileId + '/resolve', 'owner-http', { decision: 'dismissed' })).status, 200);
    assert.deepEqual((await sql.query('SELECT kind,status,message_text,description FROM minecord.moderation_extended_reports ORDER BY kind')).rows, [
      { kind: 'group', status: 'reviewed', message_text: null, description: null },
      { kind: 'user', status: 'dismissed', message_text: null, description: null }
    ]);
    const filedServer = await request(route,'reporter-http',{
      kind:'server',scope:'pg-server',reason:'privacy',description:'Fixture server evidence text'
    });
    assert.equal(filedServer.status,201);
    const serverId=(await filedServer.json()).reportId;
    const queueAfterServer=(await (await request(route,'owner-http')).json()).reports;
    const serverRow=queueAfterServer.find(row=>row.reportId===serverId);
    assert.equal(serverRow.serverId,'pg-server');
    assert.equal(serverRow.messageText,null);
    assert.equal(serverRow.canRemove,false);
    assert.doesNotMatch(JSON.stringify(serverRow),/Fixture private server|Unrelated server message|reporter-fixture|pg-general/);
    const serverResolve=route+'/'+serverId+'/resolve';
    assert.equal((await request(serverResolve,'owner-http',{decision:'removed'})).status,409);
    assert.equal((await request(serverResolve,'owner-http',{decision:'dismissed'})).status,200);
    assert.deepEqual((await sql.query('SELECT status,description FROM minecord.moderation_server_reports WHERE id=$1',[serverId])).rows,
      [{status:'dismissed',description:null}]);
    assert.deepEqual((await sql.query('SELECT action FROM minecord.moderation_server_audit WHERE report_id=$1 ORDER BY created_at',[serverId])).rows,
      [{action:'submitted'},{action:'dismissed'}]);
    assert.equal((await one("SELECT count(*) AS n FROM minecord.messages WHERE id = 'pg-server-message'")).n,'1');
    assert.equal((await one("SELECT COUNT(*) AS n FROM minecord.moderation_report_audit WHERE report_id = 'fixture-1'")).n, '2');
    const chats = await one('SELECT value FROM minecord.app_state');
    const priorChats = JSON.parse(normalizedSnapshot.value).messages;
    priorChats['dm:buddy::reporter'] = priorChats['dm:buddy::reporter'].filter(row => row.id !== 'http-visible');
    priorChats['gdm:pg-group'] = priorChats['gdm:pg-group'].filter(row => row.id !== 'pg-visible');
    assert.deepEqual(JSON.parse(chats.value).messages, priorChats);
    assert.equal((await one('SELECT count(*) AS n FROM minecord.moderation_report_removals')).n, '1');
    assert.equal((await one('SELECT count(*) AS n FROM minecord.moderation_extended_removals')).n, '1');
    const timeouts = '/api/moderation/server-timeouts/pg-server';
    assert.equal((await request(timeouts, 'reporter-http', {action:'timeout',username:'buddy',durationMinutes:1,reason:'Denied fixture'})).status,403);
    const action = await request(timeouts, 'buddy-http', {action:'timeout',username:'reporter',durationMinutes:2,reason:'Private PostgreSQL fixture'});
    assert.equal(action.status,200);
    const timedOut = await (await request(timeouts,'reporter-http')).json();
    assert.ok(timedOut.timeoutUntil > Date.now());
    assert.equal(Object.hasOwn(timedOut,'audit'),false);
    const persisted = JSON.parse((await one('SELECT value FROM minecord.app_state')).value);
    assert.ok(persisted.serverTimeoutAudit.some(row => row.serverId === 'pg-server' && row.action === 'timeout'));
    assert.deepEqual(persisted.messages, priorChats);
    assert.deepEqual((await sql.query('SELECT * FROM minecord.users ORDER BY id')).rows.map(row=>row.id),users.map(row=>row.id));
    assert.equal((await request(timeouts,'buddy-http',{action:'clear',username:'reporter',reason:'End PostgreSQL fixture'})).status,200);
    assert.equal((await (await request(timeouts,'reporter-http')).json()).timeoutUntil,null);
  } finally {
    if (appProcess && appStopped) {
      appProcess.kill('SIGKILL');
      await appStopped.catch(() => {});
    }
    try {
      if (sql) await sql.end();
    } finally {
      try {
        if (started) check(postgres('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', '-t', '5', 'stop']));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  }
});
