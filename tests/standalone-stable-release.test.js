'use strict';

const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const { gate, requirements } = require('../scripts/verify-standalone-stable-release');
const { makeReleaseAssets } = require('../apps/standalone/tool/windows-updates/release-assets');

const version = '1.2.3';
const canonicalWindows = makeReleaseAssets({
  version, pubspec: 'version: ' + version + '\n',
  publisher: 'CN=Example MineCord Publisher, O=A & B Games', firstRelease: true,
}).appInstaller;
const commit = 'a'.repeat(40);
const index = 'apt/dists/minecord/main/binary-amd64/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t, { sharedReviewer = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'minecord-stable-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stage = join(root, 'stage');
  const evidence = join(root, 'evidence');
  const keys = {};
  const signer = {};
  const receipts = {};
  const platforms = requirements(version);
  const shared = sharedReviewer && generateKeyPairSync('ed25519');
  function put(dir, name, data) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  function writeReceipt(platform) {
    const bytes = Buffer.from(JSON.stringify(receipts[platform]) + '\n');
    put(evidence, platform + '.json', bytes);
    put(evidence, platform + '.sig', sign(null, bytes, signer[platform]));
  }
  for (const [platform, {files, checks}] of Object.entries(platforms)) {
    const {publicKey, privateKey} = shared || generateKeyPairSync('ed25519');
    keys[platform] = sha(publicKey.export({ type: 'spki', format: 'der' }));
    put(evidence, platform + '.pub.pem', publicKey.export({ type: 'spki', format: 'pem' }));
    signer[platform] = privateKey;
    const artifacts = {};
    for (const name of files) {
      const data = name.endsWith('.appinstaller') ? canonicalWindows : name.endsWith('/Release')
        ? 'Origin: MineCord\nValid-Until: ' + new Date(Date.now() + 86400000).toUTCString() + '\n'
        : 'Synthetic, non-installable contents for ' + name;
      put(stage, name, data);
      artifacts[name] = sha(data);
      if (name === index + 'Packages' || name === index + 'Packages.gz') {
        put(stage, index + 'by-hash/SHA256/' + artifacts[name], data);
      }
    }
    receipts[platform] = {
      schema: 1, repository: 'ZEY-CAT/MineCord', channel: 'standalone-stable',
      platform, commit, tag: 'v' + version,
      checks: Object.fromEntries(checks.map(check => [check, 'pass'])),
      artifacts,
    };
    writeReceipt(platform);
  }
  return { run: () => gate({ stage, evidence, commit, version, keys }), keys, receipts,
    writeReceipt, replace: (name, data) => put(stage, name, data) };
}

test('stable gate accepts exact bytes signed by five independently pinned synthetic reviewers', async t => {
  assert.deepEqual(await fixture(t).run(), []);
});

test('valid signatures from one reviewer cannot satisfy multiple platform approvals', async t => {
  const { run, keys } = fixture(t, { sharedReviewer: true });
  assert.equal(new Set(Object.values(keys)).size, 1);
  await assert.rejects(run(), /Each platform must have a distinct reviewer/);
});

test('overriding a reviewer pin with another unique key fails that platform', async t => {
  const f = fixture(t);
  f.keys.android = sha(generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }));
  assert.match((await f.run()).join('\n'), /android: Reviewer key does not match/);
});

test('a valid reviewer signature cannot replay evidence for a different source commit', async t => {
  const f = fixture(t);
  f.receipts.macos.commit = 'b'.repeat(40);
  f.writeReceipt('macos');
  assert.match((await f.run()).join('\n'), /macos: Receipt is not for this exact MineCord stable candidate/);
});

test('stable gate rejects changes to staged payloads and content-addressed indexes', async t => {
  const f = fixture(t);
  const native = requirements(version).windows.files[0];
  const byHash = index + 'by-hash/SHA256/' + f.receipts.linux.artifacts[index + 'Packages.gz'];
  f.replace(native, 'altered installer');
  f.replace(byHash, 'altered APT index');
  f.replace('web/unapproved.js', 'unapproved asset');
  const failures = (await f.run()).join('\n');
  assert.match(failures, /windows: Signed artifact digest mismatch/);
  assert.match(failures, /linux: APT by-hash object does not match Packages.gz/);
  assert.match(failures, /Unexpected staged entry: "web\/unapproved.js"/);
});


test('even signed review receipts cannot authorize a broken Windows update descriptor', async t => {
  const f = fixture(t);
  const name = requirements(version).windows.files[1];
  for (const bad of [
    canonicalWindows.replace('releases/latest/download/', 'releases/download/v1.2.3/'),
    canonicalWindows.replace('releases/download/v1.2.3/', 'releases/download/v1.2.2/'),
    canonicalWindows.replace('Version="1.2.3.0"', 'Version="1.2.2.0"'),
    canonicalWindows.replace('UpdateBlocksActivation="false"', 'UpdateBlocksActivation="true"'),
    canonicalWindows.replace('</UpdateSettings>', '<ForceUpdateFromAnyVersion>true</ForceUpdateFromAnyVersion></UpdateSettings>'),
    canonicalWindows.replace('https://github.com/', 'https://example.invalid/'),
  ]) {
    f.replace(name, bad);
    f.receipts.windows.artifacts[name] = sha(bad);
    f.writeReceipt('windows');
    assert.match((await f.run()).join('\n'), /windows: .*canonical App Installer/);
  }
});
