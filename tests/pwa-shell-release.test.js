'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { buildManifest } = require('../scripts/build-pwa-shell.js');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'public');
const manifestPath = path.join(source, 'pwa-shell-release.js');

test('checked-in MineCord PWA release lists and hashes all public shell assets', () => {
  assert.equal(
    fs.readFileSync(manifestPath, 'utf8'),
    buildManifest(source),
    'Run node scripts/build-pwa-shell.js after editing shell assets'
  );
});

test('web build emits a verified PWA manifest into the package output', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-pwa-build-'));
  try {
    const dist = path.join(temporary, 'web');
    const result = spawnSync(process.execPath, ['scripts/build-web.js'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, MINECORD_WEB_BUILD_DIR: dist }
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(dist, 'pwa-shell-release.js'), 'utf8'), buildManifest(dist));
    assert.equal(fs.readFileSync(manifestPath, 'utf8'), buildManifest(source));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test('the Express app-shell route and static serving produce the expected anonymous payloads', async t => {
  const express = require('express');
  const { once } = require('node:events');
  const { createHash } = require('node:crypto');
  const vm = require('node:vm');
  const context = { self: {} };
  vm.runInNewContext(fs.readFileSync(manifestPath, 'utf8'), context);
  const { assets } = context.self.MineCordShellRelease;
  const app = express();
  // Exercise the same route and static middleware used by the real server,
  // without storing an account, creating a session, or visiting production.
  app.get('/app', (_req, res) => res.sendFile(path.join(source, 'index.html')));
  app.use(express.static(source));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  await Promise.all(Object.entries(assets).map(async ([route, specification]) => {
    const response = await fetch(origin + route, { credentials: 'omit', redirect: 'error' });
    assert.equal(response.status, 200, route);
    const mime = response.headers.get('content-type')?.split(';')[0];
    assert.ok(specification.mime.includes(mime), `${route} served unexpected MIME ${mime}`);
    const digest = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
    assert.equal(digest, specification.sha256, route);
    assert.equal(response.headers.has('set-cookie'), false, route);
  }));
});
