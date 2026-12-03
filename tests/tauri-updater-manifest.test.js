const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { generateManifest } = require('../scripts/generate-manifest');

const names = {
  'mincord-windows-tauri': 'MineCord_1.0.2_x64-setup.exe',
  'mincord-macos-x86_64-apple-darwin': 'MineCord Intel.app.tar.gz',
  'mincord-macos-aarch64-apple-darwin': 'MineCord Apple Silicon.app.tar.gz',
  'mincord-linux': 'MineCord_1.0.2_amd64.AppImage',
};
const sig = Buffer.from('pretend Tauri-produced signature').toString('base64');
function fixture(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-manifest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [folder, filename] of Object.entries({ ...names, ...overrides })) {
    const directory = path.join(root, folder, 'nested');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, filename), 'synthetic bundle, never installed');
    fs.writeFileSync(path.join(directory, filename + '.sig'), sig + '\n');
  }
  return root;
}

test('assembles all desktop targets without signing again or double-encoding', t => {
  const root = fixture(t);
  const result = generateManifest('1.0.2', 'Release notes', root, new Date('2026-12-03T00:00:00Z'));
  assert.equal(result.pub_date, '2026-12-03T00:00:00.000Z');
  assert.deepEqual(Object.keys(result.platforms), ['windows-x86_64', 'darwin-x86_64', 'darwin-aarch64', 'linux-x86_64']);
  assert.equal(result.platforms['darwin-aarch64'].signature, sig);
  assert.equal(result.platforms['darwin-x86_64'].url, 'https://github.com/ZEY-CAT/MineCord/releases/download/v1.0.2/MineCord%20Intel.app.tar.gz');
});

test('rejects unsigned or ambiguous platform assets and a missing platform', t => {
  const root = fixture(t);
  const directory = path.join(root, 'mincord-windows-tauri', 'nested');
  fs.unlinkSync(path.join(directory, names['mincord-windows-tauri'] + '.sig'));
  assert.throws(() => generateManifest('1.0.2', '', root), /Missing Tauri .sig for windows-x86_64/);
  fs.writeFileSync(path.join(directory, 'other_x64-setup.exe'), 'other bundle');
  assert.throws(() => generateManifest('1.0.2', '', root), /found 2/);
  fs.unlinkSync(path.join(directory, 'other_x64-setup.exe'));
  fs.unlinkSync(path.join(directory, names['mincord-windows-tauri']));
  assert.throws(() => generateManifest('1.0.2', '', root), /found 0/);
});

test('rejects conflicting GitHub asset names across Mac architectures', t => {
  const root = fixture(t, { 'mincord-macos-aarch64-apple-darwin': 'minecord intel.app.tar.gz' });
  assert.throws(() => generateManifest('1.0.2', '', root), /Duplicate release asset name/);
});

test('CLI refuses a mismatched version and never overwrites an existing feed', t => {
  const root = fixture(t);
  const script = path.resolve(__dirname, '../scripts/generate-manifest.js');
  const output = path.join(root, 'latest.json');
  const run = version => spawnSync(process.execPath, [script, version, '', root, output], { encoding: 'utf8' });
  assert.match(run('9.0.0').stderr, /must match package.json/);
  assert.equal(fs.existsSync(output), false);
  const version = require('../package.json').version;
  assert.equal(run(version).status, 0);
  const created = fs.readFileSync(output, 'utf8');
  assert.equal(JSON.parse(created).version, version);
  assert.equal(run(version).status, 1);
  assert.equal(fs.readFileSync(output, 'utf8'), created);
});
