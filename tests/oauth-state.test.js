const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');

function availablePort() {
  return new Promise((resolve, reject) => {
    const listener = http.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function startServer(databaseFile, preloadFile) {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['-r', preloadFile, 'server/server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      APP_URL: origin,
      MICROSOFT_CALLBACK_URL: `${origin}/auth/microsoft/callback`,
      MICROSOFT_CLIENT_ID: 'oauth-test-client',
      MICROSOFT_CLIENT_SECRET: 'oauth-test-server-secret',
      DATABASE_URL: databaseFile,
      APP_OWNER_USER_ID: '',
      APP_OWNER_USERNAME: '',
      METERED_SECRET_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  let probeResult = 'No readiness response was received.';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`OAuth test server exited early:\n${stdout}${stderr}`);
    try {
      const response = await fetch(`${origin}/api/config`);
      if (response.ok) return { child, origin };
      probeResult = `HTTP ${response.status}: ${await response.text()}`;
    } catch (error) { probeResult = error.message; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error(`OAuth test server did not start (${probeResult}):\n${stdout}${stderr}`);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

async function beginMicrosoftSignIn(origin, returnTo) {
  const startUrl = new URL('/auth/microsoft', origin);
  if (returnTo) startUrl.searchParams.set('returnTo', returnTo);
  const response = await fetch(startUrl, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const authorization = new URL(response.headers.get('location'));
  const state = authorization.searchParams.get('state');
  assert.ok(state);
  const cookie = response.headers.getSetCookie()
    .find(value => value.startsWith('mc_oauth_state='))
    .split(';', 1)[0];
  assert.equal(decodeURIComponent(cookie.slice('mc_oauth_state='.length)), state);
  return { state, cookie };
}

async function beginNativeMicrosoftSignIn(origin, client) {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const clientState = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const startUrl = new URL('/auth/microsoft', origin);
  startUrl.searchParams.set('native', '1');
  if (client) startUrl.searchParams.set('native_client', client);
  startUrl.searchParams.set('client_state', clientState);
  startUrl.searchParams.set('code_challenge', challenge);
  const response = await fetch(startUrl, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const authorization = new URL(response.headers.get('location'));
  const oauthState = authorization.searchParams.get('state');
  const cookie = response.headers.getSetCookie()
    .find(value => value.startsWith('mc_oauth_state='))
    .split(';', 1)[0];
  return { verifier, clientState, oauthState, cookie };
}

function createTestFiles() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'minecord-oauth-state-'));
  const databaseFile = path.join(directory, 'oauth.sqlite');
  const preloadFile = path.join(directory, 'mock-provider.js');
  writeFileSync(preloadFile, `
    global.fetch = async (input, options = {}) => {
      const url = String(input);
      const body = String(options.body || '');
      if (url.includes('/oauth2/v2.0/token')) {
        if (body.includes('rejected-test-code')) {
          return new Response(JSON.stringify({ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided. Trace ID: test-trace' }), { status: 400 });
        }
        return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
      }
      if (url === 'https://graph.microsoft.com/v1.0/me') {
        return new Response(JSON.stringify({ id: 'microsoft-account-test-id', displayName: 'OAuth Test Player' }), { status: 200 });
      }
      throw new Error('Unexpected provider URL in OAuth test.');
    };
  `);
  const initialized = spawnSync(process.execPath, ['-e', `require('./server/database').writeState({
    users:{},servers:[],messages:{},friends:{},invites:{},oauthStates:{},gameActivities:{},dmRead:{}
  })`], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: databaseFile },
    encoding: 'utf8'
  });
  if (initialized.status !== 0) throw new Error(`Could not initialize OAuth test database: ${initialized.stderr}`);
  return { directory, databaseFile, preloadFile };
}

test('Microsoft OAuth state survives process changes and callback completes once', async t => {
  const files = createTestFiles();
  let first, callbackServer, restarted;
  t.after(async () => {
    if (first) await stopServer(first.child);
    if (callbackServer) await stopServer(callbackServer.child);
    if (restarted) await stopServer(restarted.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  first = await startServer(files.databaseFile, files.preloadFile);
  const { state, cookie } = await beginMicrosoftSignIn(first.origin);
  callbackServer = await startServer(files.databaseFile, files.preloadFile);
  const callbackUrl = `${callbackServer.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`;
  const withoutBrowserState = await fetch(callbackUrl, { redirect: 'manual' });
  assert.equal(withoutBrowserState.status, 400);
  const callback = await fetch(callbackUrl, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), '/app?oauth=success');
  const sessionCookie = callback.headers.getSetCookie().find(value => value.startsWith('mc_session='));
  assert.ok(sessionCookie);

  const profile = await fetch(`${callbackServer.origin}/api/auth/me`, {
    headers: { Cookie: sessionCookie.split(';', 1)[0] }
  });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).user.displayName, 'OAuth Test Player');

  await stopServer(first.child);
  first = null;
  await stopServer(callbackServer.child);
  callbackServer = null;
  restarted = await startServer(files.databaseFile, files.preloadFile);
  const replay = await fetch(`${restarted.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(replay.status, 400);
});

test('Microsoft OAuth success keeps a safe app return path and never redirects to the landing page', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { state, cookie } = await beginMicrosoftSignIn(server.origin, '/app?tab=tips');
  const callback = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), '/app?tab=tips');
  assert.ok(callback.headers.getSetCookie().some(value => value.startsWith('mc_session=')));
});

test('Microsoft OAuth failures return to the app with a safe diagnostic and no session', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { state, cookie } = await beginMicrosoftSignIn(server.origin);
  const callback = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=rejected-test-code`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(callback.status, 302);
  const location = callback.headers.get('location');
  assert.match(location, /^\/app\?auth_error=/);
  assert.match(decodeURIComponent(location), /AADSTS7000215/);
  assert.doesNotMatch(decodeURIComponent(location), /Trace ID/);
  assert.ok(!callback.headers.getSetCookie().some(value => value.startsWith('mc_session=')));
});

test('legacy auth result links on the landing path are forwarded to the app', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  for (const path of ['/?oauth=success', '/?auth_error=Sign-in%20failed', '/?account_link=success']) {
    const response = await fetch(server.origin + path, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/app' + path.slice(1));
  }
});

test('Microsoft OAuth rejects missing and unknown state without accepting a callback', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const missing = await fetch(`${server.origin}/auth/microsoft/callback?code=approved-test-code`);
  assert.equal(missing.status, 400);
  const unknown = await fetch(`${server.origin}/auth/microsoft/callback?state=not-issued&code=approved-test-code`);
  assert.equal(unknown.status, 400);
});

test('Microsoft OAuth rejects a callback from a different provider', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { state, cookie } = await beginMicrosoftSignIn(server.origin);
  const mismatched = await fetch(`${server.origin}/auth/google/callback?state=${encodeURIComponent(state)}&code=approved-test-code`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(mismatched.status, 400);
  const correctProvider = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(correctProvider.status, 302);
  assert.equal(correctProvider.headers.get('location'), '/app?oauth=success');
});

test('Microsoft OAuth rejects expired state', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { state } = await beginMicrosoftSignIn(server.origin);
  const database = new DatabaseSync(files.databaseFile);
  database.prepare('UPDATE oauth_states SET expires_at = 0 WHERE state = ?').run(state);
  database.close();
  const expired = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`);
  assert.equal(expired.status, 400);
});

test('Microsoft OAuth refuses to begin when its state cannot be persisted', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const database = new DatabaseSync(files.databaseFile);
  database.exec(`CREATE TRIGGER reject_oauth_state BEFORE INSERT ON oauth_states
    BEGIN SELECT RAISE(ABORT, 'simulated OAuth state persistence failure'); END`);
  database.close();
  const response = await fetch(`${server.origin}/auth/microsoft`, { redirect: 'manual' });
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('location'), null);
});

test('OAuth account linking requires the initiating browser cookie and preserves the MINECORD session', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const registration = await fetch(`${server.origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.origin },
    body: JSON.stringify({ username: 'oauth_link_user', password: 'Long-oauth-test-passphrase!' })
  });
  assert.equal(registration.status, 201);
  const sessionCookie = registration.headers.getSetCookie().find(value => value.startsWith('mc_session=')).split(';', 1)[0];
  const start = await fetch(`${server.origin}/api/auth/links/microsoft/start`, {
    method: 'POST',
    headers: { Cookie: sessionCookie, 'Content-Type': 'application/json', Origin: server.origin },
    body: '{}'
  });
  assert.equal(start.status, 200);
  const state = new URL((await start.json()).authorizeUrl).searchParams.get('state');
  const stateSetCookie = start.headers.getSetCookie().find(value => value.startsWith('mc_oauth_state='));
  const stateCookie = stateSetCookie.split(';', 1)[0];
  assert.equal(decodeURIComponent(stateCookie.slice('mc_oauth_state='.length)), state);
  assert.match(stateSetCookie, /httponly/i);
  assert.match(stateSetCookie, /samesite=lax/i);
  assert.match(stateSetCookie, /path=\/auth\/microsoft\/callback/i);

  const callbackUrl = `${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`;
  const unbound = await fetch(callbackUrl, { headers: { Cookie: sessionCookie }, redirect: 'manual' });
  assert.equal(unbound.status, 400);
  const linked = await fetch(callbackUrl, { headers: { Cookie: `${sessionCookie}; ${stateCookie}` }, redirect: 'manual' });
  assert.equal(linked.status, 302);
  assert.equal(linked.headers.get('location'), '/app?account_link=success');

  const currentSession = await fetch(`${server.origin}/api/auth/me`, { headers: { Cookie: sessionCookie } });
  assert.equal(currentSession.status, 200);
  assert.equal((await currentSession.json()).user.username, 'oauth_link_user');
});

test('Minecraft linking state is browser-bound and still requires the original MINECORD session', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const registration = await fetch(`${server.origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.origin },
    body: JSON.stringify({ username: 'minecraft_link_user', password: 'Long-oauth-test-passphrase!' })
  });
  const sessionCookie = registration.headers.getSetCookie().find(value => value.startsWith('mc_session=')).split(';', 1)[0];
  async function startMinecraftLink() {
    const response = await fetch(`${server.origin}/auth/minecraft/link`, {
      headers: { Cookie: sessionCookie },
      redirect: 'manual'
    });
    assert.equal(response.status, 302);
    const state = new URL(response.headers.get('location')).searchParams.get('state');
    const cookie = response.headers.getSetCookie().find(value => value.startsWith('mc_oauth_state=')).split(';', 1)[0];
    return {
      state,
      cookie,
      callbackUrl: `${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`
    };
  }

  const first = await startMinecraftLink();
  const unbound = await fetch(first.callbackUrl, { headers: { Cookie: sessionCookie }, redirect: 'manual' });
  assert.equal(unbound.status, 400);
  const bound = await fetch(first.callbackUrl, { headers: { Cookie: `${sessionCookie}; ${first.cookie}` }, redirect: 'manual' });
  assert.equal(bound.status, 302);
  assert.equal(bound.headers.get('location'), '/app?minecraft_link_error=link_failed');

  const second = await startMinecraftLink();
  const withoutSession = await fetch(second.callbackUrl, { headers: { Cookie: second.cookie }, redirect: 'manual' });
  assert.equal(withoutSession.status, 401);
});

test('account-merge OAuth proof requires the originating browser and session', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const registration = await fetch(`${server.origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.origin },
    body: JSON.stringify({ username: 'merge_oauth_user', password: 'Long-oauth-test-passphrase!' })
  });
  const sessionCookie = registration.headers.getSetCookie().find(value => value.startsWith('mc_session=')).split(';', 1)[0];
  const start = await fetch(`${server.origin}/api/accounts/merge/target-oauth/start`, {
    method: 'POST',
    headers: { Cookie: sessionCookie, 'Content-Type': 'application/json', Origin: server.origin },
    body: JSON.stringify({ provider: 'microsoft' })
  });
  assert.equal(start.status, 200);
  const state = new URL((await start.json()).authorizeUrl).searchParams.get('state');
  const stateCookie = start.headers.getSetCookie().find(value => value.startsWith('mc_oauth_state=')).split(';', 1)[0];
  const callbackUrl = `${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(state)}&code=approved-test-code`;

  const unbound = await fetch(callbackUrl, { headers: { Cookie: sessionCookie }, redirect: 'manual' });
  assert.equal(unbound.status, 400);
  const verified = await fetch(callbackUrl, { headers: { Cookie: `${sessionCookie}; ${stateCookie}` }, redirect: 'manual' });
  assert.equal(verified.status, 302);
  assert.equal(verified.headers.get('location'), '/app#merge-error=target-proof-failed');
});

test('native OAuth return is bound to PKCE and exchanges once for the app session', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { verifier, clientState, oauthState, cookie } = await beginNativeMicrosoftSignIn(server.origin);
  const callback = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(oauthState)}&code=approved-test-code`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(callback.status, 302);
  const deepLink = new URL(callback.headers.get('location'));
  assert.equal(deepLink.protocol, 'minecord:');
  assert.equal(deepLink.hostname, 'oauth');
  assert.equal(deepLink.pathname, '/complete');
  assert.equal(deepLink.searchParams.get('state'), clientState);
  const code = deepLink.searchParams.get('code');
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!callback.headers.getSetCookie().some(value => value.startsWith('mc_session=')));

  async function exchange(requestVerifier, requestState = clientState) {
    return fetch(`${server.origin}/api/auth/native/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.origin },
      body: JSON.stringify({ code, state: requestState, verifier: requestVerifier })
    });
  }

  assert.equal((await exchange(crypto.randomBytes(32).toString('base64url'))).status, 401);
  assert.equal((await exchange(verifier, crypto.randomBytes(32).toString('base64url'))).status, 401);
  const exchanged = await exchange(verifier);
  assert.equal(exchanged.status, 200);
  assert.match(exchanged.headers.get('cache-control') || '', /no-store/i);
  const sessionCookie = exchanged.headers.getSetCookie().find(value => value.startsWith('mc_session='))?.split(';', 1)[0];
  assert.ok(sessionCookie);
  assert.equal((await (await fetch(`${server.origin}/api/auth/me`, { headers: { Cookie: sessionCookie } })).json()).user.displayName, 'OAuth Test Player');
  assert.equal((await exchange(verifier)).status, 401);
});

test('native OAuth cancellation returns only a correlated safe error link', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const { clientState, oauthState, cookie } = await beginNativeMicrosoftSignIn(server.origin);
  const callback = await fetch(`${server.origin}/auth/microsoft/callback?state=${encodeURIComponent(oauthState)}&error=access_denied`, {
    headers: { Cookie: cookie },
    redirect: 'manual'
  });
  assert.equal(callback.status, 302);
  const deepLink = new URL(callback.headers.get('location'));
  assert.equal(deepLink.protocol, 'minecord:');
  assert.equal(deepLink.hostname, 'oauth');
  assert.equal(deepLink.pathname, '/error');
  assert.equal(deepLink.searchParams.get('state'), clientState);
  assert.equal(deepLink.searchParams.get('error'), 'cancelled');
  assert.equal(deepLink.searchParams.has('code'), false);
});

test('standalone OAuth isolates its return scheme and browser page from older apps', async t => {
  const files = createTestFiles();
  const server = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(server.child);
    rmSync(files.directory, { recursive: true, force: true });
  });

  const cap = await fetch(server.origin + '/api/auth/native/capabilities');
  assert.equal(cap.status, 200);
  assert.deepEqual(await cap.json(), { standaloneBrowserSignIn: true, standaloneMinecraftPresence: true });
  assert.match(cap.headers.get('cache-control'), /no-store/);
  const ignored = await fetch(server.origin + '/auth/microsoft?native=1&native_client=https://elsewhere.test', {redirect:'manual'});
  assert.equal(ignored.status, 400);
  assert.equal(ignored.headers.get('location'), null);

  for (const cancelled of [false, true]) {
    const { verifier, clientState, oauthState, cookie } = await beginNativeMicrosoftSignIn(server.origin, 'standalone');
    const callback = await fetch(server.origin + '/auth/microsoft/callback?' + new URLSearchParams({
      state: oauthState,
      ...(cancelled ? {error: 'access_denied'} : {code: 'approved-test-code'})
    }), {headers:{Cookie:cookie}, redirect:'manual'});
    assert.equal(callback.status, 200);
    assert.equal(callback.headers.get('location'), null);
    assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
    assert.match(callback.headers.get('cache-control'), /no-store/);
    assert.match(callback.headers.get('content-security-policy'), /default-src 'none'/);
    assert.ok(!callback.headers.getSetCookie().some(value => value.startsWith('mc_session=')));
    const html = await callback.text();
    assert.match(html, /Open MineCord/);
    assert.doesNotMatch(html, /<script|elsewhere\.test/i);
    const link = new URL(html.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&'));
    assert.equal(link.protocol, 'com.onrender.minecord-8vg2:');
    assert.equal(link.hostname, 'oauth');
    assert.equal(link.searchParams.get('state'), clientState);
    if (cancelled) {
      assert.equal(link.pathname, '/error');
      assert.equal(link.searchParams.get('error'), 'cancelled');
      assert.equal(link.searchParams.has('code'), false);
      continue;
    }
    assert.equal(link.pathname, '/complete');
    const code = link.searchParams.get('code');
    assert.match(code, /^[A-Za-z0-9_-]{43}$/);
    const exchange = (v) => fetch(server.origin + '/api/auth/native/exchange', {
      method:'POST',
      headers:{'Content-Type':'application/json', Origin:server.origin},
      body:JSON.stringify({code,state:clientState,verifier:v})
    });
    assert.equal((await exchange(crypto.randomBytes(32).toString('base64url'))).status, 401);
    assert.equal((await exchange(verifier)).status, 200);
    assert.equal((await exchange(verifier)).status, 401);
  }
});

test('OAuth onboarding requires a unique handle and friends can find it after restart', async t => {
  const files = createTestFiles();
  let running = await startServer(files.databaseFile, files.preloadFile);
  t.after(async () => {
    await stopServer(running.child);
    rmSync(files.directory, { recursive: true, force: true });
  });
  const register = await fetch(running.origin + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: running.origin },
    body: JSON.stringify({ username: 'Taken_Name', password: 'long-test-password!' })
  });
  assert.equal(register.status, 201);
  const peerCookie = register.headers.getSetCookie().find(value => value.startsWith('mc_session=')).split(';', 1)[0];
  const post = (session, body) => fetch(running.origin + '/api/onboarding/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: session, Origin: running.origin },
    body: JSON.stringify(body)
  });
  assert.equal((await post(peerCookie, { acceptedGuidelines: true, username: 'Different_Name' })).status, 400);
  assert.equal((await post(peerCookie, { acceptedGuidelines: true, username: 'Taken_Name' })).status, 200);
  const { state, cookie } = await beginMicrosoftSignIn(running.origin);
  const callback = await fetch(running.origin + '/auth/microsoft/callback?state=' + encodeURIComponent(state) + '&code=approved-test-code', {
    headers: { Cookie: cookie }, redirect: 'manual'
  });
  const session = callback.headers.getSetCookie().find(value => value.startsWith('mc_session=')).split(';', 1)[0];
  const me = async () => (await (await fetch(running.origin + '/api/auth/me', { headers: { Cookie: session } })).json()).user;
  const original = await me();
  assert.equal(original.canChooseOnboardingUsername, true);
  for (const username of ['', 'two words', 'constructor', 'a'.repeat(25)]) {
    assert.equal((await post(session, { acceptedGuidelines: true, username })).status, 400);
  }
  const duplicate = await post(session, { acceptedGuidelines: true, username: 'TAKEN_name' });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).code, 'username_taken');
  assert.equal((await me()).requiresGuidelines, true);
  const finished = await post(session, { acceptedGuidelines: true, username: 'Block_Friend' });
  assert.equal(finished.status, 200);
  const chosen = (await finished.json()).user;
  assert.equal(chosen.username, 'Block_Friend');
  assert.equal(chosen.displayName, 'Block_Friend');
  assert.equal(chosen.id, original.id);
  assert.equal(chosen.requiresGuidelines, false);
  const repeated = await post(session, { acceptedGuidelines: true, username: 'Different_Name' });
  assert.equal(repeated.status, 409);
  assert.equal((await repeated.json()).code, 'onboarding_complete');
  await stopServer(running.child);
  running = await startServer(files.databaseFile, files.preloadFile);
  assert.equal((await me()).username, 'Block_Friend');
  assert.equal((await me()).id, original.id);

  const { WebSocket } = require('ws');
  const socket = new WebSocket(running.origin.replace('http:', 'ws:'), { headers: { Cookie: peerCookie } });
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const result = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Friend request did not return')), 3500);
    socket.on('message', value => {
      const message = JSON.parse(value);
      if (message.type === 'error' || (message.type === 'friend_status' && message.user === 'Block_Friend')) {
        clearTimeout(timer);
        resolve(message);
      }
    });
  });
  socket.send(JSON.stringify({ type: 'friend_request', to: 'block_friend' }));
  assert.equal((await result).status, 'pending');
  socket.terminate();
});
