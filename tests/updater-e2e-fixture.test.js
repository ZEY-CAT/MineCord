const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fixture = require('../scripts/updater-e2e-fixture');

test('fixture rewrites only marked copies to the test identity, test versions and HTTPS loopback', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-updater-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const relative of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/src/startup.rs', 'src-tauri/src/lib.rs', 'src-tauri/capabilities/default.json']) {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', relative), file);
  }
  assert.throws(() => fixture.updateSource(dir, fixture.BASE_VERSION), /disposable fixture marker/);
  fs.writeFileSync(path.join(dir, '.minecord-updater-fixture'), '');
  assert.throws(() => fixture.updateSource(dir, '1.1.0'), /Fixture versions only/);
  for (const version of [fixture.BASE_VERSION, fixture.NEXT_VERSION]) {
    fixture.updateSource(dir, version);
    const read = filename => fs.readFileSync(path.join(dir, filename), 'utf8');
    assert.equal(JSON.parse(read('package.json')).version, version);
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    assert.equal(config.identifier, fixture.TEST_IDENTIFIER);
    assert.equal(config.mainBinaryName + '.exe', fixture.TEST_BINARY);
    assert.deepEqual(config.plugins['deep-link'].desktop.schemes, ['minecord-updater-fixture']);
    assert.deepEqual(config.plugins.updater.endpoints, []);
    assert.deepEqual(config.app.security.capabilities, ['main-capability']);
    assert.match(read('src-tauri/src/lib.rs'), /ascii_serialization\(\) == "https:\/\/localhost:48751"/);
    assert.match(read('src-tauri/src/lib.rs'), /ascii_serialization\(\) != "https:\/\/localhost:48751"/);

    assert.deepEqual(JSON.parse(read('src-tauri/capabilities/default.json')).remote.urls, [fixture.ORIGIN]);
    assert.match(read('src-tauri/src/startup.rs'), /HOSTED_APP: &str = "https:\/\/localhost:48751\/app"/);
  }
});

test('test-only feed points to the exact local signed package and rejects missing signatures', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-updater-feed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const installer = path.join(dir, 'fixture.exe');
  fs.writeFileSync(installer, 'MZ synthetic fixture, not a real executable');
  assert.throws(() => fixture.readFeed(installer), /ENOENT/);
  fs.writeFileSync(installer + '.sig', 'invalid');
  assert.throws(() => fixture.readFeed(installer), /signature/);
  const signature = Buffer.from('untrusted comment: structural fixture signature').toString('base64');
  fs.writeFileSync(installer + '.sig', signature);
  const { manifest } = fixture.readFeed(installer);
  assert.equal(manifest.version, fixture.NEXT_VERSION);
  assert.deepEqual(manifest.platforms, { 'windows-x86_64': { signature, url: fixture.ORIGIN + '/fixture-next.exe' } });
});

test('Tauri CLI fixture signing verifies cryptographically against the emitted loopback feed', { skip: !process.env.TAURI_FIXTURE_CLI }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-real-fixture-sig-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const keyfile = path.join(dir, 'throwaway.key');
  const installer = path.join(dir, 'fixture.exe');
  const password = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(installer, 'MZ synthetic fixture, not a real executable');
  const tauri = (...args) => execFileSync(process.execPath, [process.env.TAURI_FIXTURE_CLI, 'signer', ...args], { stdio: 'pipe' });
  tauri('generate', '--ci', '-p', password, '-w', keyfile);
  tauri('sign', '-f', keyfile, '-p', password, installer);
  const { bytes, manifest } = fixture.readFeed(installer);
  const unbox = value => Buffer.from(value, 'base64').toString('utf8').trim().split(/\r?\n/);
  const key = Buffer.from(unbox(fs.readFileSync(keyfile + '.pub', 'utf8'))[1], 'base64');
  const signature = Buffer.from(unbox(manifest.platforms['windows-x86_64'].signature)[1], 'base64');
  assert.deepEqual(key.subarray(2, 10), signature.subarray(2, 10));
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key.subarray(10)]), type:'spki', format:'der' });
  assert.equal(signature.subarray(0,2).toString(), 'ED');
  const message = crypto.createHash('blake2b512').update(bytes).digest();
  assert.equal(crypto.verify(null, message, publicKey, signature.subarray(10)), true);
  const corrupted = fixture.tamper(bytes);
  assert.notDeepEqual(corrupted, bytes);
  assert.deepEqual(corrupted.subarray(0, 2), bytes.subarray(0, 2));
  const tamperedMessage = crypto.createHash('blake2b512').update(corrupted).digest();
  assert.equal(crypto.verify(null, tamperedMessage, publicKey, signature.subarray(10)), false);
});
