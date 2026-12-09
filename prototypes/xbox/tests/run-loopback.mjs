import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
const cwd = fileURLToPath(new URL('../../../', import.meta.url));
const dotnet = process.env.DOTNET || 'dotnet';
const temp = await mkdtemp(join(tmpdir(), 'minecord-xbox-test-'));
const portProbe = createServer().listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const origin = 'http://127.0.0.1:' + portProbe.address().port;
await new Promise((resolve, reject) => portProbe.close(error => error ? reject(error) : resolve()));
const env = {
  PATH: process.env.PATH,
  HOME: temp,
  NODE_ENV: 'test',
  DATABASE_URL: join(temp, 'test.sqlite'),
  HOST: '127.0.0.1',
  PORT: new URL(origin).port,
  APP_URL: origin
};
const seed = spawnSync(process.execPath, ['-e', `
  const { DatabaseSync } = require('node:sqlite');
  const legacy = new DatabaseSync(process.env.DATABASE_URL);
  legacy.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '', minecraft TEXT, created_at INTEGER NOT NULL)");
  legacy.close();
  require('./server/database').writeState({users:{},servers:[],messages:{},friends:{},invites:{},oauthStates:{},gameActivities:{},dmRead:{}});
`], {cwd, env, encoding: 'utf8'});
assert.equal(seed.status, 0, seed.stderr);
const app = spawn(process.execPath, ['server/server.js'], {cwd, env, stdio: ['ignore', 'ignore', 'inherit']});
const sockets = [];
const stopped = once(app, 'exit');
try {
  for (let i = 0; ; i++) {
    const response = await fetch(origin + '/api/config', {signal: AbortSignal.timeout(1000)}).catch(() => null);
    if (response?.ok) break;
    if (i === 50 || app.exitCode !== null) throw new Error('Local MineCord server failed to start.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  async function createAccount(username) {
    const headers = {'content-type': 'application/json', origin};
    const response = await fetch(origin + '/api/auth/register', {
      method: 'POST', headers, body: JSON.stringify({username, password: 'Xbox-smoke-only-123!'})
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const onboard = await fetch(origin + '/api/onboarding/complete', {method:'POST',
      headers:{...headers, cookie}, body: JSON.stringify({acceptedGuidelines:true})});
    assert.equal(onboard.status, 200);
    const socket = new WebSocket(origin.replace(/^http/, 'ws'), {headers:{origin, cookie}});
    sockets.push(socket);
    const ready = select(socket, row => row.type === 'ready');
    await once(socket, 'open');
    await ready;
    return socket;
  }
  function select(socket, matches) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {socket.off('message', read); reject(new Error('Fixture frame timed out.'));}, 5000);
      function read(raw) {
        const row = JSON.parse(raw);
        if (!matches(row)) return;
        clearTimeout(timer);
        socket.off('message', read);
        resolve(row);
      }
      socket.on('message', read);
    });
  }
  async function send(socket, request, matches) {
    const answer = select(socket, matches);
    socket.send(JSON.stringify(request));
    return answer;
  }
  const a = await createAccount('ConsoleA');
  const b = await createAccount('ConsoleB');
  const c = await createAccount('ConsoleC');
  await createAccount('ConsoleOutsider');
  await send(a, {type:'friend_request', to:'ConsoleB'}, row => row.type === 'friend_status');
  await send(b, {type:'friend_accept', with:'ConsoleA'}, row => row.type === 'friend_status' && row.status === 'accepted');
  await send(a, {type:'friend_request', to:'ConsoleC'}, row => row.type === 'friend_status');
  await send(c, {type:'friend_accept', with:'ConsoleA'}, row => row.type === 'friend_status' && row.status === 'accepted');
  const {group} = await send(a, {type:'group_dm_create', name:'Xbox group', members:['ConsoleB', 'ConsoleC']},
    row => row.type === 'group_dm_created');
  const created = await send(a, {type:'create_server', name:'Console test'}, row => row.type === 'server_created');
  const invite = await send(a, {type:'invite_create', serverId:created.server.id}, row => row.type === 'invite');
  await send(b, {type:'invite_join', code:invite.code}, row => row.type === 'server_joined');
  const test = spawn(dotnet, ['run', '--project', 'prototypes/xbox/tests/ConsoleClient.Tests.csproj', '--', origin, created.server.id, group.id],
    {cwd, stdio: 'inherit', env: {...process.env, DOTNET_CLI_TELEMETRY_OPTOUT:'1'}});
  const [code] = await once(test, 'exit');
  assert.equal(code, 0);
} finally {
  for (const socket of sockets) socket.terminate();
  if (app.exitCode === null) app.kill();
  await stopped;
  await rm(temp, {recursive: true, force: true});
}
