const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const javaUuid = '0123456789abcdef0123456789abcdef';
const xboxId = '2533274791381930';

async function setup(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'minecord-minecraft-provider-'));
  const preload = path.join(directory, 'provider.cjs');
  writeFileSync(preload, `
    const requests = require('node:fs');
    global.fetch = async (input, options) => {
      const url = new URL(String(input));
      const headers = new Headers(options.headers);
      const response = (body, status = 200) => Response.json(body, { status });
      if (url.href === 'https://login.live.com/oauth20_token.srf') {
        const data = new URLSearchParams(options.body);
        return data.get('scope') === 'XboxLive.signin offline_access'
          ? response({ access_token: data.get('code') })
          : response({}, 401);
      }
      if (url.href === 'https://user.auth.xboxlive.com/user/authenticate') {
        return response({ Token: JSON.parse(options.body).Properties.RpsTicket });
      }
      if (url.href === 'https://xsts.auth.xboxlive.com/xsts/authorize') {
        const payload = JSON.parse(options.body);
        const token = payload.Properties.UserTokens[0];
        if (!['http://xboxlive.com', 'rp://api.minecraftservices.com/'].includes(payload.RelyingParty)) return response({}, 401);
        return response({ Token: token, DisplayClaims: { xui: [{ xid: '${xboxId}', uhs: 'fixture-user-hash' }] } });
      }
      if (url.origin === 'https://profile.xboxlive.com') {
        const body = options.body ? JSON.parse(options.body) : {};
        const valid = url.pathname === '/users/batch/profile/settings' && options.method === 'POST'
          && headers.get('authorization')?.startsWith('XBL3.0 x=fixture-user-hash;')
          && headers.get('x-xbl-contract-version') === '2'
          && headers.get('content-type') === 'application/json'
          && JSON.stringify(body) === '{"userIds":["${xboxId}"],"settings":["Gamertag"]}';
        requests.appendFileSync(process.env.FIXTURE_PROVIDER_LOG, valid ? 'profile-contract-ok\\n' : 'profile-contract-rejected\\n');
        if (!valid) return response({}, 401);
        const correct = { id: '${xboxId}', settings: [{ id: 'Gamertag', value: 'Fixture Gamer' }] };
        const different = { id: '2533274791381931', settings: [{ id: 'Gamertag', value: 'Different Gamer' }] };
        return response({ profileUsers: headers.get('authorization').endsWith('fixture-xuid-mismatch') ? [different] : [different, correct] });
      }
      if (url.href === 'https://api.minecraftservices.com/authentication/login_with_xbox') {
        return JSON.parse(options.body).identityToken === 'XBL3.0 x=fixture-user-hash;d=fixture-java'
          ? response({ access_token: 'synthetic-java-token' })
          : response({}, 401);
      }
      if (url.href === 'https://api.minecraftservices.com/minecraft/profile') {
        return headers.get('authorization') === 'Bearer synthetic-java-token'
          ? response({ id: '${javaUuid}', name: 'FixtureJava' })
          : response({}, 401);
      }
      throw new Error('Unexpected external request inside the provider fixture.');
    };
  `);
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const requests = path.join(directory, 'provider.log');
  const child = spawn(process.execPath, ['--require', preload, 'server/server.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(port), APP_URL: origin, DATABASE_URL: path.join(directory, 'test.sqlite'),
      MICROSOFT_CLIENT_ID: 'fixture-client-id', MICROSOFT_CLIENT_SECRET: 'fixture-no-real-secret',
      MICROSOFT_CALLBACK_URL: `${origin}/auth/microsoft/callback`,
      APP_OWNER_USER_ID: '', APP_OWNER_USERNAME: '', METERED_SECRET_KEY: '', FIXTURE_PROVIDER_LOG: requests,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let errorLog = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errorLog += chunk; });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  for (let tries = 0; tries < 50 && child.exitCode === null; tries++) {
    const status = await fetch(`${origin}/api/config`).catch(() => null);
    if (status?.ok) return { origin, requests };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Minecraft provider test server did not start: ' + errorLog);
}

function cookieFor(response, name) {
  return response.headers.getSetCookie().find(value => value.startsWith(`${name}=`))?.split(';', 1)[0];
}

async function register(origin, username) {
  const response = await fetch(`${origin}/api/auth/register`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'A long synthetic passphrase.' }),
  });
  assert.ok(response.ok, 'local registration should succeed');
  const cookie = cookieFor(response, 'mc_session');
  assert.ok(cookie);
  return cookie;
}

async function link(origin, cookie, edition, code) {
  const start = await fetch(`${origin}/auth/${edition}/link`, { redirect: 'manual', headers: { Cookie: cookie } });
  assert.equal(start.status, 302);
  const provider = new URL(start.headers.get('location'));
  assert.equal(provider.origin, 'https://login.live.com');
  assert.equal(provider.searchParams.get('scope'), 'XboxLive.signin offline_access');
  assert.equal(provider.searchParams.get('prompt'), 'select_account');
  const state = provider.searchParams.get('state');
  const bound = cookieFor(start, 'mc_oauth_state');
  assert.ok(state && bound);
  return fetch(`${origin}/auth/microsoft/callback?${new URLSearchParams({ state, code })}`, {
    redirect: 'manual', headers: { Cookie: `${cookie}; ${bound}` },
  });
}

test('Java and Xbox OAuth callbacks link provider-verified profiles through the actual HTTP routes', async t => {
  const { origin, requests } = await setup(t);
  const cookie = await register(origin, 'fixture_minecraft');
  const java = await link(origin, cookie, 'minecraft', 'fixture-java');
  assert.equal(java.headers.get('location'), '/app?minecraft_link=success');
  const xbox = await link(origin, cookie, 'bedrock', 'fixture-xbox');
  assert.equal(readFileSync(requests, 'utf8').trim(), 'profile-contract-ok');
  assert.equal(xbox.headers.get('location'), '/app?bedrock_link=success');
  const state = await fetch(`${origin}/api/games/accounts`, { headers: { Cookie: cookie } });
  assert.equal(state.status, 200);
  const { accounts } = await state.json();
  const javaAccount = accounts.find(a => a.edition === 'java');
  const bedrockAccount = accounts.find(a => a.edition === 'bedrock');
  assert.equal(javaAccount.username, 'FixtureJava');
  assert.equal(javaAccount.verified, true);
  assert.equal(bedrockAccount.username, 'Fixture Gamer');
  assert.equal(bedrockAccount.xuid, xboxId);
  assert.equal(bedrockAccount.verified, true);

  const other = await register(origin, 'fixture_bedrock');
  const duplicate = await link(origin, other, 'bedrock', 'fixture-xbox');
  assert.equal(duplicate.headers.get('location'), '/app?bedrock_link_error=already_linked');
  const mismatch = await link(origin, other, 'bedrock', 'fixture-xuid-mismatch');
  assert.equal(mismatch.headers.get('location'), '/app?bedrock_link_error=no_gamertag');
  const otherState = await fetch(`${origin}/api/games/accounts`, { headers: { Cookie: other } });
  assert.equal((await otherState.json()).accounts.some(a => a.edition === 'bedrock'), false);
});
