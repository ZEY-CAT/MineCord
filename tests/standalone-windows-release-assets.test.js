'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const release = require('../apps/standalone/tool/windows-updates/release-assets');

const from = (version, overrides = {}) => release.makeReleaseAssets({
  version, pubspec: 'name: standalone\nversion: ' + version + '+3\n',
  publisher: 'CN=MineCord Example, O=A & B Games, C=US', firstRelease: true, ...overrides,
});

test('produces a distinct MSIX identity, unchanged stable App Installer URL and versioned immutable package URL', () => {
  const base = from('1.0.0');
  const next = from('1.0.1', { firstRelease: false, previous: base.plan });
  assert.equal(base.plan.name, 'ZEYCAT.MineCord.Standalone');
  assert.equal(base.plan.appInstallerUrl, 'https://github.com/ZEY-CAT/MineCord/releases/latest/download/MineCord-Standalone-Windows-x64.appinstaller');
  assert.equal(next.plan.appInstallerUrl, base.plan.appInstallerUrl);
  assert.equal(next.plan.packageUrl, 'https://github.com/ZEY-CAT/MineCord/releases/download/v1.0.1/MineCord-Standalone-Windows-x64-1.0.1.msix');
  assert.notEqual(base.packageAsset, next.packageAsset);
  assert.match(next.packageManifest, /Publisher="CN=MineCord Example, O=A &amp; B Games, C=US" Version="1.0.1.0"/);
  assert.match(next.appInstaller, /<MainPackage Name="ZEYCAT\.MineCord\.Standalone" Publisher="CN=MineCord Example, O=A &amp; B Games, C=US" Version="1.0.1.0"/);
  assert.match(next.appInstaller, /<OnLaunch HoursBetweenUpdateChecks="0" ShowPrompt="false" UpdateBlocksActivation="false"\/>/);
  assert.doesNotMatch(next.appInstaller, /ForceUpdateFromAnyVersion|AutomaticBackgroundTask|localhost|minecord-8vg2/);
  assert.doesNotMatch(next.packageManifest, /com\.minecord\.app|Set-MineCordBrowserSignIn|<Extensions>/);
});

test('rejects rollback, no version movement, previous identity changes and mismatched built versions', () => {
  const base = from('1.5.0');
  const previous = base.plan;
  assert.throws(() => from('1.5.0', { firstRelease: false, previous }), /strictly increase/);
  assert.throws(() => from('1.4.1', { firstRelease: false, previous }), /strictly increase/);
  assert.throws(() => from('1.6.0', { firstRelease: false }), /Previous release identity/);
  assert.throws(() => from('1.6.0', { previous }), /first release must not/);
  for (const field of ['publisher', 'name', 'architecture', 'appInstallerUrl', 'packageUrl', 'packageVersion']) {
    assert.throws(() => from('1.6.0', { firstRelease: false, previous: { ...previous, [field]: 'different' } }));
  }
  assert.throws(() => from('1.6.0', { firstRelease: false, previous, pubspec: 'version: 1.6.1+4\n' }), /exact built/);
  assert.throws(() => from('1.6.0', { firstRelease: false, previous, pubspec: 'version: 1.6.0\nversion: 1.6.0\n' }), /exact built/);
});

test('refuses unstable/non-canonical versions, fixture subjects and XML control characters', () => {
  for (const version of ['0.1.0','01.2.3','1.0.3-beta.1','1.0.2+3','1.65536.0','v1.0.1','1.0.2.0']) {
    assert.throws(() => from(version));
  }
  for (const publisher of ['CN=fixture', 'CN=Self-signed', 'CN=\rFake', ' made up ']) {
    assert.throws(() => from('1.0.1', { publisher }));
  }
});

test('asset renderer is file-only, produces exactly three files and does not overwrite', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-release-assets-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const script = path.join(__dirname, '..', 'apps/standalone/tool/windows-updates/release-assets.js');
  const pubspec = path.join(root, 'pubspec.yaml');
  const output = path.join(root, 'first');
  fs.writeFileSync(pubspec, 'version: 1.0.0+1\n');
  const args = [script,'1.0.0',pubspec,'CN=Example MineCord Publisher',output,'--first-release'];
  assert.equal(spawnSync(process.execPath, args).status, 0);
  assert.deepEqual(fs.readdirSync(output).sort(), ['AppxManifest.xml', 'MineCord-Standalone-Windows-x64-update-identity.json', 'MineCord-Standalone-Windows-x64.appinstaller']);
  assert.notEqual(spawnSync(process.execPath, args).status, 0);
  const plan = JSON.parse(fs.readFileSync(path.join(output, release.planAsset), 'utf8'));
  assert.equal(plan.releaseVersion, '1.0.0');
  assert.equal(plan.publisher, 'CN=Example MineCord Publisher');
});
