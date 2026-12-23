#!/usr/bin/env node
'use strict';

// Verify independent approval evidence for the exact bytes intended for stable publication.
// Native signature checks and device tests happen at the review boundary, not in this program.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { verifyAppInstaller } = require('../apps/standalone/tool/windows-updates/release-assets');

const HEX = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const VERSION = /^[1-9]\d{0,4}\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;
function requireThat(condition, reason) { if (!condition) throw new Error(reason); }
function plain(value) { return value && Object.getPrototypeOf(value) === Object.prototype; }
function exactKeys(value, keys) {
  return plain(value) && Object.keys(value).sort().join('\n') === [...keys].sort().join('\n');
}

function requirements(v) {
  const deb = 'apt/pool/main/m/minecord-desktop/minecord-desktop_' + v + '-1_amd64.deb';
  const d = 'apt/dists/minecord/';
  return {
    windows: {
      files: ['MineCord-Standalone-Windows-x64-' + v + '.msix', 'MineCord-Standalone-Windows-x64.appinstaller'],
      checks: ['trusted-timestamped-package-and-canonical-feed', 'same-publisher-real-windows-upgrade', 'tamper-rejected-no-trust-override'],
    },
    android: {
      files: ['MineCord-Android.apk', 'MineCord-Android-update.json'],
      checks: ['pinned-release-apk-and-independent-catalog-signatures', 'same-signer-real-device-upgrade-and-consent', 'tamper-rejected'],
    },
    macos: {
      files: ['MineCord-macOS-universal-' + v + '.zip', 'MineCord-macOS-appcast.xml'],
      checks: ['developer-id-notarization-and-pinned-sparkle-signatures', 'same-channel-real-intel-upgrade', 'same-channel-real-apple-silicon-upgrade', 'tamper-rejected'],
    },
    linux: {
      files: [deb, 'apt/minecord-archive-keyring.gpg', d + 'InRelease', d + 'Release', d + 'Release.gpg', d + 'main/binary-amd64/Packages', d + 'main/binary-amd64/Packages.gz'],
      checks: ['pinned-apt-signer-and-index-to-package-hashes', 'real-ubuntu-24-04-amd64-timer-upgrade-app-only', 'tamper-rejected'],
    },
    web: {
      files: ['web/index.html', 'web/sw.js', 'web/manifest.json', 'web/pwa-updates.js', 'web/pwa-updates.css'],
      checks: ['installed-pwa-real-upgrade-safe-restart', 'ios-and-ipados-safari-web-only'],
    },
  };
}

function regular(root, relative, max = Infinity) {
  let target = root;
  const components = relative.split('/');
  components.forEach((part, i) => {
    target = path.join(target, part);
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    requireThat(st && !st.isSymbolicLink() &&
      (i === components.length - 1 ? st.isFile() && st.size > 0 && st.size <= max : st.isDirectory()),
    'Missing or disallowed regular file: ' + relative);
  });
  return target;
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function gate({ stage, evidence, commit, version, keys }) {
  requireThat(COMMIT.test(commit), 'Pass the independently approved full source commit.');
  requireThat(VERSION.test(version) && version.split('.').every(n => +n <= 65535), 'Expected a stable version from 1.0.0 with no preview suffix.');
  const platforms = requirements(version);
  requireThat(exactKeys(keys, Object.keys(platforms)), 'Need independently provisioned reviewer SPKI pins for Windows, Android, macOS, Linux and web.');
  const pins = Object.values(keys);
  requireThat(pins.every(pin => typeof pin === 'string' && HEX.test(pin)),
    'Every reviewer Ed25519 public-key pin must be a lowercase SHA-256 digest.');
  requireThat(new Set(pins).size === pins.length,
    'Each platform must have a distinct reviewer Ed25519 key; do not reuse a signing key across platforms.');
  const failures = [];
  try {
    verifyAppInstaller(fs.readFileSync(regular(stage, 'MineCord-Standalone-Windows-x64.appinstaller', 16384)), version);
  } catch (error) { failures.push('windows: ' + error.message); }
  const exactFiles = new Set(Object.values(platforms).flatMap(p => p.files));
  const index = 'apt/dists/minecord/main/binary-amd64/';
  for (const name of ['Packages', 'Packages.gz']) {
    try {
      const hash = await sha256(regular(stage, index + name));
      const byHash = index + 'by-hash/SHA256/' + hash;
      exactFiles.add(byHash);
      requireThat(await sha256(regular(stage, byHash)) === hash, 'APT by-hash object does not match ' + name);
    } catch (error) { failures.push('linux: ' + error.message); }
  }
  try {
    const release = fs.readFileSync(regular(stage, 'apt/dists/minecord/Release', 65536), 'utf8');
    const valid = [...release.matchAll(/^Valid-Until: (.+)$/gm)];
    requireThat(valid.length === 1 && Date.parse(valid[0][1]) > Date.now(), 'APT Release metadata is expired or lacks Valid-Until.');
  } catch (error) { failures.push('linux: ' + error.message); }
  function stagedFiles(dir, base = '') {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base + ent.name;
      if (ent.isDirectory() && [...exactFiles].some(file => file.startsWith(rel + '/'))) {
        stagedFiles(path.join(dir, ent.name), rel + '/');
      } else if (!ent.isFile() || !exactFiles.has(rel)) {
        failures.push('Unexpected staged entry: ' + JSON.stringify(rel) + ' (use only a dedicated verified publication subset)');
      }
    }
  }
  stagedFiles(stage);
  for (const [platform, requirements] of Object.entries(platforms)) {
    const report = message => failures.push(platform + ': ' + message);
    const actual = new Map();
    for (const name of requirements.files) {
      try { actual.set(name, await sha256(regular(stage, name))); }
      catch (error) { report(error.message); }
    }
    try {
      const pem = fs.readFileSync(regular(evidence, platform + '.pub.pem', 8192));
      requireThat(/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(pem.toString('ascii')),
        'Expected a reviewer public key only.');
      const key = createPublicKey(pem);
      requireThat(key.asymmetricKeyType === 'ed25519' &&
        createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex') === keys[platform],
      'Reviewer key does not match the protected Ed25519 pin.');
      const receipt = fs.readFileSync(regular(evidence, platform + '.json', 65536));
      const signature = fs.readFileSync(regular(evidence, platform + '.sig', 64));
      requireThat(signature.length === 64 && verify(null, receipt, key, signature), 'Reviewer signature invalid.');
      const signed = JSON.parse(receipt.toString('utf8'));
      requireThat(Buffer.from(JSON.stringify(signed) + '\n').equals(receipt), 'Receipt must be unambiguous compact JSON followed by LF.');
      requireThat(exactKeys(signed, ['schema', 'repository', 'channel', 'platform', 'commit', 'tag', 'checks', 'artifacts']) &&
        signed.schema === 1 && signed.repository === 'ZEY-CAT/MineCord' && signed.channel === 'standalone-stable' &&
        signed.platform === platform && signed.commit === commit && signed.tag === 'v' + version,
      'Receipt is not for this exact MineCord stable candidate.');
      requireThat(exactKeys(signed.checks, requirements.checks) && Object.values(signed.checks).every(value => value === 'pass'),
        'Missing or failed signed evidence: ' + requirements.checks.join(', '));
      requireThat(exactKeys(signed.artifacts, requirements.files), 'Signed artifact set does not match the stable publication subset.');
      for (const [name, hash] of Object.entries(signed.artifacts)) {
        requireThat(typeof hash === 'string' && HEX.test(hash) && actual.get(name) === hash,
          'Signed artifact digest mismatch or missing file: ' + name);
      }
    } catch (error) { report(error.message); }
  }
  return failures;
}

async function main() {
  const [commit, version, stage, evidence, pins, ...extra] = process.argv.slice(2);
  requireThat(pins && extra.length === 0, 'Usage: verify-standalone-stable-release.js APPROVED_COMMIT VERSION STAGE EVIDENCE PROTECTED_PINS_JSON');
  requireThat(COMMIT.test(commit || '') && VERSION.test(version || ''), 'Supply an exact approved source commit and stable version.');
  const repo = path.resolve(__dirname, '..');
  const pubspec = execFileSync('git', ['-C', repo, 'show', commit + ':apps/standalone/pubspec.yaml'], { encoding: 'utf8' });
  const versions = [...pubspec.matchAll(/^version:[ \t]*(\S+?)[ \t]*(?:#[^\r\n]*)?\r?$/gm)];
  requireThat(versions.length === 1 && new RegExp('^' + version.replaceAll('.', '\\.') + '(?:\\+[1-9][0-9]*)?$').test(versions[0][1]),
    'Approved commit pubspec is not this exact stable version (currently ' + (versions[0]?.[1] || 'unknown') + ').');
  const keys = JSON.parse(fs.readFileSync(pins, 'utf8'));
  const failures = await gate({ stage: fs.realpathSync(stage), evidence: fs.realpathSync(evidence), commit, version, keys });
  requireThat(!failures.length, 'STABLE BLOCKED:\n- ' + failures.join('\n- '));
  process.stdout.write('Stable evidence and staged bytes match the approved candidate. No publishing or native verification performed.\n');
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
else module.exports = { gate, requirements };
