const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mergeRoutes, sessionHash } = require('../server/account-merge');
const { buildAuthorizationUrl } = require('../server/account-links');

test('GitHub asks the user to pick a provider account during either merge proof without changing normal sign-in', async t => {
  const priorId = process.env.GITHUB_CLIENT_ID;
  const priorSecret = process.env.GITHUB_CLIENT_SECRET;
  const priorGoogleId = process.env.GOOGLE_CLIENT_ID;
  const priorGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = 'fixture-google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'fixture-google-secret';
  process.env.GITHUB_CLIENT_ID = 'fixture-github-client';
  process.env.GITHUB_CLIENT_SECRET = 'fixture-github-secret';
  t.after(() => {
    if (priorGoogleId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = priorGoogleId;
    if (priorGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = priorGoogleSecret;
    if (priorId === undefined) delete process.env.GITHUB_CLIENT_ID; else process.env.GITHUB_CLIENT_ID = priorId;
    if (priorSecret === undefined) delete process.env.GITHUB_CLIENT_SECRET; else process.env.GITHUB_CLIENT_SECRET = priorSecret;
  });
  const target = { username: 'keep_account', id: 'target', oauthAccounts: [{ provider: 'github', id: 'github-target' }] };
  const source = { username: 'other_account', id: 'source', oauthAccounts: [{ provider: 'github', id: 'github-source' }] };
  const owner = { username: 'owner_account', id: 'owner' };
  const data = { users: { [target.username]: target, [source.username]: source, [owner.username]: owner } };
  const routes = new Map();
  const states = new Map();
  const cookieBindings = [];
  let nextState = 0, chosenIdentity = 'github-source';
  const origin = () => 'http://127.0.0.1:4173';
  const redirectUri = (provider = 'github') => origin() + '/auth/' + provider + '/callback';
  const database = {
    createOAuthState: (state, value) => states.set(state, value),
    getOAuthState: state => states.get(state),
    consumeOAuthState: state => { const value = states.get(state); states.delete(state); return value; }
  };
  mergeRoutes({
    post: (pattern, _auth, handle) => routes.set(pattern, handle),
    get: () => {},
    use: (pattern, handle) => routes.set(pattern, handle)
  }, {
    data, database, ownerUserId: owner.id, save: () => {},
    originAllowed: () => true, createId: () => `state-${++nextState}`,
    oauthOrigin: origin, oauthRedirectUri: redirectUri, oauthRedirectUriForState: redirectUri,
    bindBrowserToOAuthState: (_res, provider, state) => cookieBindings.push({ provider, state }),
    hasBrowserOAuthState: (req, provider, key) => req.params.provider === provider && req.cookies?.proof === key,
    clearBrowserOAuthState: () => {},
    authUser: req => req.minecordUser, buildAuthorizationUrl,
    fetchIdentity: async () => ({ id: chosenIdentity }),
  });
  function response() {
    return {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      send(body) { this.body = body; return this; },
      redirect(location) { this.location = location; return this; }
    };
  }
  const req = { minecordUser: target, headers: { cookie: 'mc_session=fixture_session' } };
  const targetStart = routes.get('/api/accounts/merge/target-oauth/start');
  const sourceStart = routes.get('/api/accounts/merge/source-oauth/start');
  const callback = routes.get('/auth/:provider/callback');
  function begin(handler, body = {}) {
    const output = response();
    handler({ ...req, body: { provider: 'github', ...body } }, output);
    return output;
  }
  function providerState(result) {
    const url = new URL(result.body.authorizeUrl);
    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('prompt'), 'select_account');
    assert.equal(url.searchParams.get('client_id'), 'fixture-github-client');
    assert.equal(url.searchParams.get('redirect_uri'), redirectUri());
    const state = url.searchParams.get('state');
    assert.deepEqual(cookieBindings.at(-1), { provider: 'github', state });
    return state;
  }
  async function returnWith(state, params = {}) {
    const output = response();
    await callback({ ...req, params: { provider: 'github' }, query: { state, code: 'fixture-code' }, cookies: { proof: state }, ...params }, output, () => assert.fail('Unexpected callback passthrough'));
    return output;
  }
  const ordinarySignIn = new URL(buildAuthorizationUrl('github', 'ordinary', redirectUri()));
  assert.equal(ordinarySignIn.searchParams.has('prompt'), false);
  assert.equal(begin(sourceStart, { username: source.username }).statusCode, 401);
  const wrongState = providerState(begin(targetStart));
  assert.equal((await returnWith(wrongState)).location, '/app#merge-error=target-proof-failed');
  assert.equal(data.mergeProofs[sessionHash(req)], undefined);
  const boundState = providerState(begin(targetStart));
  assert.equal((await returnWith(boundState, { cookies: {} })).statusCode, 400);
  chosenIdentity = 'github-target';
  assert.equal((await returnWith(boundState)).location, '/app#merge-target-verified');
  assert.equal(data.mergeProofs[sessionHash(req)]?.userId, target.id);
  assert.equal(begin(sourceStart, { username: owner.username }).statusCode, 400);
  const sourceState = providerState(begin(sourceStart, { username: source.username }));
  assert.equal((await returnWith(sourceState)).location, '/app#merge-error=source-proof-failed');
  chosenIdentity = 'github-source';
  const goodSource = providerState(begin(sourceStart, { username: source.username }));
  assert.match((await returnWith(goodSource)).location, /^\/app#merge-preview=/);
  assert.equal(data.users[source.username], source, 'proof never changes or merges either user');

  target.role = 'app_owner';
  source.oauthAccounts.push({ provider: 'google', id: 'google-source' });
  chosenIdentity = 'github-target';
  const ownerProof = providerState(begin(targetStart));
  assert.equal((await returnWith(ownerProof)).location, '/app#merge-target-verified');
  const googleSource = () => {
    const url = new URL(begin(sourceStart, { username: source.username, provider: 'google' }).body.authorizeUrl);
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('prompt'), 'select_account');
    assert.equal(url.searchParams.get('redirect_uri'), redirectUri('google'));
    return url.searchParams.get('state');
  };
  const googleCallback = (state, overrides = {}) => returnWith(state, { params: { provider: 'google' }, ...overrides });
  chosenIdentity = 'different-google';
  assert.equal((await googleCallback(googleSource())).location, '/app#merge-error=source-proof-failed');
  chosenIdentity = 'google-source';
  assert.equal((await googleCallback(googleSource(), { headers: { cookie: 'mc_session=different_session' } })).statusCode, 401);
  const verified = await googleCallback(googleSource());
  assert.match(verified.location, /^\/app#merge-preview=/);
  assert.equal(Object.values(data.mergePreviews).at(-1).summary.ownerDestination, true);
  assert.equal(Object.values(data.mergePreviews).at(-1).summary.counts.linkedIdentities, 0);
  assert.equal(data.users[source.username], source);
});
