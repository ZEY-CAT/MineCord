'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BASE_VERSION = '9.0.0';
const NEXT_VERSION = '9.0.1';
const ORIGIN = 'https://localhost:48751';
const TEST_IDENTIFIER = 'com.minecord.updater.fixture';
const TEST_BINARY = 'minecord-updater-fixture.exe';
const HOSTED_ORIGIN = 'https://minecord-8vg2.onrender.com';

function writeState(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

function tamper(bytes) {
  // Keep the PE header and original signature. The signed bytes must disagree.
  assert(bytes.length > 2);
  const corrupted = Buffer.from(bytes);
  corrupted[corrupted.length - 1] ^= 1;
  return corrupted;
}


function updateSource(directory, version) {
  assert([BASE_VERSION, NEXT_VERSION].includes(version), 'Fixture versions only.');
  assert(fs.existsSync(path.join(directory, '.minecord-updater-fixture')), 'Refusing to modify a checkout without a disposable fixture marker.');
  const edit = (file, transform) => {
    const target = path.join(directory, file);
    fs.writeFileSync(target, transform(fs.readFileSync(target, 'utf8')));
  };
  const json = fn => raw => JSON.stringify(fn(JSON.parse(raw)), null, 2) + '\n';
  edit('package.json', json(value => ({ ...value, version })));
  edit('src-tauri/tauri.conf.json', json(value => {
    value.identifier = TEST_IDENTIFIER;
    value.productName = 'MineCord Updater Fixture';
    value.mainBinaryName = TEST_BINARY.slice(0, -4);
    delete value.build.devUrl;
    value.app.security.capabilities = ['main-capability'];
    value.plugins['deep-link'].mobile = [];
    value.plugins['deep-link'].desktop.schemes = ['minecord-updater-fixture'];
    value.plugins.updater.endpoints = [];
    value.bundle.windows.nsis.startMenuFolder = 'MineCord Updater Fixture';
    return value;
  }));
  edit('src-tauri/capabilities/default.json', json(value => {
    value.remote.urls = [ORIGIN];
    value.windows = ['main'];
    value.permissions = ['core:default'];
    return value;
  }));
  edit('src-tauri/src/startup.rs', source => {
    assert.equal((source.match(/pub const HOSTED_APP: &str = "[^"]+";/g) || []).length, 1);
    return source.replace(/pub const HOSTED_APP: &str = "[^"]+";/, `pub const HOSTED_APP: &str = "${ORIGIN}/app";`);
  });
  edit('src-tauri/src/lib.rs', source => {
    // The production guarded invoke and navigation paths also check origin.
    // Rewrite only these two exact predicates in the disposable copy. Never
    // add a fixture bypass to the installed release executable.
    for (const comparison of ['==', '!=']) {
      const originGuard = `origin().ascii_serialization() ${comparison} "${HOSTED_ORIGIN}"`;
      const fixtureGuard = `origin().ascii_serialization() ${comparison} "${ORIGIN}"`;
      assert.equal(source.split(originGuard).length + source.split(fixtureGuard).length, 3,
        'Expected exactly one guarded desktop origin predicate.');
      source = source.replace(originGuard, fixtureGuard);
    }
    return source;
  });
}

function readFeed(installer, signatureFile = installer + '.sig') {
  const bytes = fs.readFileSync(installer);
  const signature = fs.readFileSync(signatureFile, 'utf8').trim();
  assert(bytes.subarray(0, 2).equals(Buffer.from('MZ')), 'Expected a Windows installer.');
  assert(signature && Buffer.from(signature, 'base64').toString('base64') === signature, 'Expected a nonempty Tauri signature.');
  assert.match(Buffer.from(signature, 'base64').toString('utf8'), /^untrusted comment: /);
  return { bytes, manifest: { version: NEXT_VERSION, notes: 'Test-only MineCord update', platforms: {
    'windows-x86_64': { signature, url: ORIGIN + '/fixture-next.exe' }
  } } };
}

function serve(pfxFile, installer, clientScript, phaseFile, countFile) {
  const { bytes, manifest } = readFeed(installer);
  const script = fs.readFileSync(clientScript);
  const corrupted = tamper(bytes);
  const downloads = { tampered: 0, valid: 0 };
  writeState(countFile, downloads);
  const app = '<!doctype html><html lang="en"><meta charset="utf-8"><title>MineCord updater fixture</title>' +
    '<h1>MineCord updater test fixture</h1><script src="/desktop-updater.js"></script></html>';
  const responses = new Map([
    ['/health', ['application/json', JSON.stringify({ ok: true, service: 'minecord' })]],
    ['/app', ['text/html; charset=utf-8', app]],
    ['/desktop-updater.js', ['text/javascript; charset=utf-8', script]],
    ['/latest.json', ['application/json', JSON.stringify(manifest)]]
  ]);
  return https.createServer({ pfx: fs.readFileSync(pfxFile), passphrase: process.env.MINECORD_FIXTURE_PFX_PASSWORD }, (req, res) => {
    let response = req.method === 'GET' && responses.get(req.url);
    if (req.method === 'GET' && req.url === '/fixture-next.exe') {
      const phase = fs.readFileSync(phaseFile, 'utf8').trim() === 'valid' ? 'valid' : 'tampered';
      downloads[phase]++;
      writeState(countFile, downloads);
      response = ['application/octet-stream', phase === 'valid' ? bytes : corrupted];
    }
    if (!response) { res.writeHead(404).end(); return; }
    const [type, body] = response;
    res.writeHead(200, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' }).end(body);
  }).listen(48751, '127.0.0.1');
}

async function exercise(executable, baseHash, nextHash, phaseFile, countFile) {
  assert.notEqual(baseHash, nextHash);
  const digest = () => crypto.createHash('sha256').update(fs.readFileSync(executable)).digest('hex');
  assert.equal(digest(), baseHash, 'Initial installed executable must match test version N.');
  const request = async (route, method = 'GET', value) => {
    const response = await fetch('http://127.0.0.1:48752' + route, {
      method, ...(value === undefined ? {} : { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(20000)
    });
    const result = await response.json();
    if (!response.ok || result.value?.error) throw new Error(result.value?.message || `WebDriver returned ${response.status}.`);
    return result.value;
  };
  const waitFor = async (probe, description, ms) => {
    const deadline = Date.now() + ms;
    let error;
    while (Date.now() < deadline) {
      try { const value = await probe(); if (value) return value; } catch (e) { error = e; }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`Timed out: ${description}${error ? ': ' + error.message : ''}`);
  };
  await waitFor(async () => (await request('/status'))?.ready === true, 'tauri-driver readiness', 30000);
  const session = await request('/session', 'POST', { capabilities: { alwaysMatch: {
    browserName: 'wry', 'tauri:options': { application: executable }
  } } });
  assert(session.sessionId, 'Expected a native WebDriver session.');
  const route = '/session/' + session.sessionId;
  const execute = script => request(route + '/execute/sync', 'POST', { script, args: [] });
  try {
    await waitFor(() => execute(`return location.href === '${ORIGIN}/app' &&
      document.querySelector('#minecordUpdateTitle')?.textContent.includes('${NEXT_VERSION}') &&
      !document.querySelector('#minecordDesktopUpdate')?.hidden;`), 'the real updater card offers version N+1', 90000);
    const readDownloads = () => JSON.parse(fs.readFileSync(countFile, 'utf8'));
    const clickInstall = async () => {
      const button = await request(route + '/element', 'POST', { using: 'css selector', value: '#minecordUpdateInstall' });
      const id = button['element-6066-11e4-a52e-4f735466cecf'];
      assert(id, 'Expected the real Install and restart control.');
      await request(route + '/element/' + id + '/click', 'POST', {});
    };
    const running = () => {
      const command = `Get-Process -Name 'minecord-updater-fixture' -ErrorAction SilentlyContinue |
        ForEach-Object { [string]$_.Id + '|' + $_.Path }`;
      return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' })
        .split(/\r?\n/).map(line => line.trim().split('|')).filter(([, installedPath]) => installedPath?.toLowerCase() === executable.toLowerCase())
        .map(([pid]) => pid);
    };
    assert.equal(digest(), baseHash, 'Offering an update must not rewrite version N.');
    assert.deepEqual(readDownloads(), { tampered: 0, valid: 0 }, 'Package must not be requested before user consent.');
    const basePids = running();
    assert.equal(basePids.length, 1, 'The original installed application must be running.');
    await clickInstall();
    await waitFor(() => execute(`return document.querySelector('#minecordUpdateInstall')?.textContent === 'Retry update' &&
      /not be downloaded or verified/.test(document.querySelector('#minecordUpdateText')?.textContent || '');`),
      'tampered installer rejected by the existing native updater', 90000);
    assert(readDownloads().tampered > 0, 'The test must actually supply tampered installer bytes.');
    assert.equal(digest(), baseHash, 'A signature failure may not replace the installed version.');
    assert.deepEqual(running(), basePids, 'The original app should keep running after a signature failure.');
    fs.writeFileSync(phaseFile, 'valid');
    await clickInstall();
    await waitFor(() => digest() === nextHash, 'installed executable changed to signed version N+1', 120000);
    assert(readDownloads().valid > 0, 'The exact signed package must be downloaded.');
    await waitFor(() => running().some(pid => !basePids.includes(pid)), 'new process for the updated installed executable', 30000);
    console.log(`Verified no pre-consent download, tamper rejection without replacing ${BASE_VERSION}, and signed NSIS upgrade/restart to ${NEXT_VERSION}.`);
  } finally {
    await request(route, 'DELETE').catch(() => {});
  }
}

if (require.main === module) {
  const [action, ...args] = process.argv.slice(2);
  Promise.resolve().then(async () => {
    assert.equal(process.platform, 'win32', 'Command requires an isolated Windows runner.');
    assert.equal(process.env.GITHUB_ACTIONS, 'true');
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
    if (action === 'prepare') {
      const relative = path.relative(fs.realpathSync(process.env.RUNNER_TEMP), fs.realpathSync(args[0]));
      assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative),
        'Fixture source must be inside the hosted runner temp directory.');
      return updateSource(...args);
    }
    if (action === 'serve') return serve(...args);
    if (action === 'exercise') return exercise(...args);
    throw new Error('Expected prepare, serve, or exercise.');
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { BASE_VERSION, NEXT_VERSION, ORIGIN, TEST_IDENTIFIER, TEST_BINARY, updateSource, readFeed, tamper };
