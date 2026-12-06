'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const fixture = require('../apps/standalone/tool/windows-updates/fixture');

const descriptor = {
  name: fixture.name, publisher: fixture.publisher, version: fixture.nextVersion, architecture: 'x64',
  url: fixture.origin + '/next.msix', bytes: 1024, sha256: 'a'.repeat(64),
};

test('standalone MSIX fixture manifests have one publisher/identity and no legacy updater protocol', () => {
  const old = fixture.generateManifest(fixture.baseVersion);
  const next = fixture.generateManifest(fixture.nextVersion);
  assert.equal(old.replace(fixture.baseVersion, fixture.nextVersion), next);
  assert.match(next, /<Identity Name="MineCord\.Standalone\.UpdateFixture" Publisher="CN=MineCord Standalone Update Fixture"/);
  assert.match(next, /Executable="minecord_standalone\.exe" EntryPoint="Windows\.FullTrustApplication"/);
  assert.match(next, /<TargetDeviceFamily Name="Windows\.Desktop"/);
  assert.doesNotMatch(next, /com\.minecord\.app|onrender|AppInstaller|<Extensions>/);
  assert.throws(() => fixture.generateManifest('1.1.0.0'), /disposable fixture/);
});

test('MSIX fixture update input binds version, publisher, architecture, address, size and digest', () => {
  assert.deepEqual(fixture.validateFeed(descriptor), descriptor);
  const invalid = [
    { version: fixture.baseVersion }, { version: '89.9.9.9' }, { version: '90.0.01.0' },
    { version: '90.0.65536.0' }, { version: '90.0.2.0' }, { name: 'MineCord' },
    { publisher: 'CN=Other' }, { architecture: 'arm64' },
    { url: 'http://localhost:48661/next.msix' }, { url: 'https://localhost:48661/next.msix?changed' },
    { url: 'https://localhost:48661@outside.invalid/next.msix' }, { url: 'https://localhost:48661/../next.msix' },
    { sha256: 'a'.repeat(63) }, { bytes: 0 }, { bytes: 513 * 1024 * 1024 }, { ignored: true },
  ];
  for (const changed of invalid) assert.throws(() => fixture.validateFeed({ ...descriptor, ...changed }));
  assert.throws(() => fixture.validateFeed(descriptor, fixture.baseVersion), /exact approved/);
  assert.equal(fixture.isNewer('90.10.0.0', '90.9.0.0'), true);
});

test('fixture checks downloaded package length and SHA-256, including a one-byte tamper', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-msix-byte-probe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'fixture.msix');
  const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('synthetic fixture')]);
  fs.writeFileSync(target, bytes);
  const feed = fixture.feedForPackage(target);
  assert.equal(feed.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
  fixture.verifyDownload(feed, target);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(target, bytes);
  assert.throws(() => fixture.verifyDownload(feed, target), /Downloaded hash differs/);
  fs.appendFileSync(target, 'x');
  assert.throws(() => fixture.verifyDownload(feed, target), /Downloaded size differs/);
  fs.writeFileSync(target, 'Not a package');
  assert.throws(() => fixture.feedForPackage(target), /packaged MSIX/);
});

test('feed CLI refuses to run without the hosted test environment markers', () => {
  const script = path.join(__dirname, '../apps/standalone/tool/windows-updates/fixture.js');
  const result = spawnSync(process.execPath, [script, 'serve'], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'false' } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /disposable GitHub-hosted Windows runner/);
});
