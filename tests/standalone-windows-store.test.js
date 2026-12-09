'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { PNG } = require('pngjs');
const script = require.resolve('../apps/standalone/tool/windows-store/package.js');
const { manifest, packageVersion, packVerified } = require(script);

const identity = {
  name: 'Example.MineCord',
  publisher: 'CN="P&Q"',
  publisherDisplayName: 'P & Q <Studio>',
};

test('Store identity is explicit, valid, escaped and separate from validation identity', () => {
  const xml = manifest({ identity, flutterVersion: '1.1.0+506' });
  assert.match(xml, /Name="Example.MineCord" Publisher="CN=&quot;P&amp;Q&quot;" Version="1.1.0.0" ProcessorArchitecture="x64"/);
  assert.match(xml, /P &amp; Q &lt;Studio&gt;/);
  assert.match(xml, /Windows\.FullTrustApplication/);
  assert.match(xml, /Microsoft\.VCLibs\.140\.00\.UWPDesktop/);
  assert.doesNotMatch(xml, /appinstaller|discord|webview/i);
  assert.throws(() => manifest({ flutterVersion: '1.1.0' }), /Partner Center/);
  assert.throws(() => manifest({ identity: { ...identity, name: 'zeycat.minecord.standalone' }, flutterVersion: '1.1.0' }), /direct-download/);
  assert.throws(() => manifest({ identity: { ...identity, name: 'MineCord.StoreValidationFixture' }, flutterVersion: '1.1.0' }), /fixture-only/);
  assert.throws(() => manifest({ identity: { ...identity, publisher: 'CN=A, OID.2.25.311729368913984317654407730594956997722=1' }, flutterVersion: '1.1.0' }), /fixture-only/);
  assert.throws(() => packageVersion('0.1.0+1', false), /nonzero major/);
  assert.throws(() => packageVersion('1.2.65536+1', false), /16 bits/);
  assert.equal(packageVersion('0.1.0+1', true), '0.1.0.0');
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-store-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const release = path.join(root, 'Windows Flutter Release');
  const staging = path.join(root, 'Store staging');
  fs.mkdirSync(path.join(release, 'data/flutter_assets'), { recursive: true });
  const pe = Buffer.alloc(100);
  pe.write('MZ');
  pe.writeUInt32LE(0x40, 0x3c);
  pe.writeUInt32LE(0x4550, 0x40);
  pe.writeUInt16LE(0x8664, 0x44);
  for (const file of ['minecord_standalone.exe', 'flutter_windows.dll', 'flutter_webrtc_plugin.dll']) {
    fs.writeFileSync(path.join(release, file), pe);
  }
  for (const file of ['data/app.so', 'data/icudtl.dat', 'data/flutter_assets/AssetManifest.bin', 'BROWSER_SIGN_IN.md',
    'Set-MineCordBrowserSignIn.ps1', '.env', 'private.pfx']) {
    fs.writeFileSync(path.join(release, file), 'fixture');
  }
  const run = (...args) => spawnSync(process.execPath, [script, release, staging, '--fixture', ...args], { encoding: 'utf8' });
  return { release, staging, run };
}

test('documented CLI stages a native x64 validation app and official Store-sized icons', t => {
  const { staging, run } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /not for submission/);
  assert.deepEqual(fs.readdirSync(staging).sort(), [
    'AppxManifest.xml', 'Assets', 'data', 'flutter_webrtc_plugin.dll',
    'flutter_windows.dll', 'minecord_standalone.exe',
  ]);
  const xml = fs.readFileSync(path.join(staging, 'AppxManifest.xml'), 'utf8');
  assert.match(xml, /MineCord\.StoreValidationFixture/);
  assert.doesNotMatch(xml, /DesktopAppInstaller|\.ps1/);
  for (const [file, size] of [['StoreLogo.png', 50], ['Square150x150Logo.png', 150], ['Square44x44Logo.png', 44]]) {
    const logo = PNG.sync.read(fs.readFileSync(path.join(staging, 'Assets', file)));
    assert.equal(logo.width, size);
    assert.equal(logo.height, size);
  }
  assert.equal(run().status, 1);
  assert.ok(fs.existsSync(path.join(staging, 'AppxManifest.xml')));
});

test('CLI rejects a wrong-architecture runner and copies no nested credentials', t => {
  const { release, staging, run } = fixture(t);
  const runner = path.join(release, 'minecord_standalone.exe');
  const valid = fs.readFileSync(runner);
  const wrong = Buffer.from(valid);
  wrong.writeUInt16LE(0xaa64, 0x44);
  fs.writeFileSync(runner, wrong);
  const wrongArchitecture = run();
  assert.equal(wrongArchitecture.status, 1);
  assert.match(wrongArchitecture.stderr, /Windows x64/);
  fs.writeFileSync(runner, valid);
  fs.writeFileSync(path.join(release, 'data/flutter_assets/signing.pfx'), 'fixture');
  const wrongContents = run();
  assert.equal(wrongContents.status, 1);
  assert.match(wrongContents.stderr, /Unexpected Windows package asset/);
  assert.equal(fs.existsSync(staging), false);
});

test('only a verified MakeAppx output becomes the final package; failures leave no candidate', t => {
  const { staging, run } = fixture(t);
  assert.equal(run().status, 0);
  const root = path.dirname(staging);
  const output = path.join(root, 'MineCordFixture.msix');
  const packed = Buffer.from('MSIX test double');
  const fakeMakeAppx = failure => (tool, operation, ...args) => {
    assert.equal(tool, 'test-makeappx');
    assert.ok(args.includes('/no'));
    assert.ok(!args.includes('/nv'));
    const packageFile = args[args.indexOf('/p') + 1];
    const directory = args[args.indexOf('/d') + 1];
    assert.notEqual(packageFile, output);
    if (operation === 'pack') {
      fs.writeFileSync(packageFile, packed);
      if (failure === 'pack') throw new Error('Pack failed');
    } else {
      assert.equal(operation, 'unpack');
      if (failure === 'unpack') throw new Error('Unpack failed');
      fs.cpSync(staging, directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'AppxBlockMap.xml'), 'footprint');
      if (failure === 'unexpected') fs.writeFileSync(path.join(directory, 'signing.pfx'), 'extra');
      if (failure === 'changed') fs.writeFileSync(path.join(directory, 'data', 'app.so'), 'changed');
    }
  };
  for (const [failure, error] of [['pack', /Pack failed/], ['unpack', /Unpack failed/],
    ['unexpected', /Unexpected MakeAppx payload/], ['changed', /payload mismatch/]]) {
    assert.throws(() => packVerified(staging, output, 'test-makeappx', fakeMakeAppx(failure)), error);
    assert.ok(!fs.existsSync(output));
    assert.ok(!fs.readdirSync(root).some(name => name.startsWith('.minecord-store-')));
  }
  assert.match(packVerified(staging, output, 'test-makeappx', fakeMakeAppx()), /^[a-f0-9]{64}$/);
  assert.deepEqual(fs.readFileSync(output), packed);
  assert.throws(() => packVerified(staging, output, 'test-makeappx', fakeMakeAppx()), { code: 'EEXIST' });
  assert.deepEqual(fs.readFileSync(output), packed);
});
