'use strict';

// Sparkle 2.10.1 direct-distribution assets. Only public EdDSA keys enter this
// verifier. The caller supplies signatures from the protected Sparkle tool.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const appcastName = 'MineCord-macOS-appcast.xml';
const releases = 'https://github.com/ZEY-CAT/MineCord/releases';
const feed = releases + '/latest/download/' + appcastName;
const versionPattern = /^[1-9]\d{0,3}\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const buildPattern = /^[1-9]\d{0,15}$/;
const maxArchive = 384 * 1024 * 1024;
const maxFeed = 64 * 1024;
const footer = Buffer.from('<!-- sparkle-signatures:\n', 'ascii');
const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');

function decodeBase64(value, length, label) {
  assert(typeof value === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(value), `Invalid ${label}.`);
  const decoded = Buffer.from(value, 'base64');
  assert(decoded.length === length && decoded.toString('base64') === value, `Invalid ${label}.`);
  return decoded;
}

function useKey(value) {
  const raw = decodeBase64(value, 32, 'pinned Sparkle Ed25519 public key');
  assert(raw.some(byte => byte > 0), 'The pinned Sparkle key is not valid.');
  return crypto.createPublicKey({ key: Buffer.concat([spkiPrefix, raw]), format: 'der', type: 'spki' });
}

function assertVersion(version, build) {
  assert(typeof version === 'string' && versionPattern.test(version), 'Use an approved stable version at least 1.0.0.');
  assert(typeof build === 'string' && buildPattern.test(build), 'CFBundleVersion must be a positive canonical build number.');
}

function archiveName(version) {
  assert(typeof version === 'string' && versionPattern.test(version), 'Invalid stable release version.');
  return 'MineCord-macOS-universal-' + version + '.zip';
}

function readRegular(file, limit) {
  const before = fs.lstatSync(file);
  assert(before.isFile() && before.size > 0 && before.size <= limit, 'Missing, linked or oversized update artifact.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    assert(opened.isFile() && opened.dev === before.dev && opened.ino === before.ino && opened.size === before.size,
      'Update artifact changed before reading.');
    const content = Buffer.alloc(opened.size);
    let count = 0;
    while (count < content.length) {
      const read = fs.readSync(fd, content, count, content.length - count, count);
      if (read === 0) break;
      count += read;
    }
    const after = fs.fstatSync(fd);
    assert(count === opened.size && after.size === opened.size && opened.mtimeMs === after.mtimeMs && opened.ctimeMs === after.ctimeMs,
      'Update artifact changed while reading.');
    return content;
  } finally { fs.closeSync(fd); }
}

function validateArchive({ file, version, signature, publicKey }) {
  assert.equal(path.basename(file), archiveName(version), 'Zip name does not match the intended tagged release.');
  const content = readRegular(file, maxArchive);
  assert(content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'Expected a nonempty ZIP archive.');
  assert(crypto.verify(null, content, useKey(publicKey), decodeBase64(signature, 64, 'ZIP Ed25519 signature')),
    'The ZIP was not signed by the public key embedded in the app.');
  return { size: content.length, sha256: crypto.createHash('sha256').update(content).digest('hex') };
}

function appcastBody({ version, build, archiveSignature, size }) {
  assertVersion(version, build);
  decodeBase64(archiveSignature, 64, 'ZIP Ed25519 signature');
  assert(Number.isSafeInteger(size) && size > 4 && size <= maxArchive, 'Invalid ZIP byte count.');
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>MineCord for macOS</title>
    <link>${feed}</link>
    <item>
      <title>MineCord ${version}</title>
      <sparkle:version>${build}</sparkle:version>
      <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>12.0</sparkle:minimumSystemVersion>
      <enclosure url="${releases}/download/v${version}/${archiveName(version)}" type="application/octet-stream" sparkle:edSignature="${archiveSignature}" length="${size}"/>
    </item>
  </channel>
</rss>
`, 'utf8');
}

function verifiedFeedContents(data, publicKey) {
  assert(Buffer.isBuffer(data) && data.length > footer.length && data.length <= maxFeed, 'Invalid signed appcast size.');
  const offset = data.indexOf(footer);
  assert(offset > 0 && offset === data.lastIndexOf(footer), 'Expected one signed Sparkle appcast footer.');
  const match = /^<!-- sparkle-signatures:\nedSignature: ([A-Za-z0-9+/]+={0,2})\nlength: ([1-9]\d{0,5})\n-->\n$/.exec(data.subarray(offset).toString('ascii'));
  assert(match && Number(match[2]) === offset, 'Sparkle appcast signature length does not match its contents.');
  const body = data.subarray(0, offset);
  assert(crypto.verify(null, body, useKey(publicKey), decodeBase64(match[1], 64, 'appcast Ed25519 signature')),
    'The appcast was not signed by the public key embedded in the app.');
  return body;
}

function nextAfter(previousData, { publicKey, version, build }) {
  assertVersion(version, build);
  const previous = verifiedFeedContents(previousData, publicKey);
  const prior = previous.toString('utf8');
  const field = (expression, label) => {
    const matches = [...prior.matchAll(expression)];
    assert(matches.length === 1, `Expected one ${label} in the previous canonical appcast.`);
    return matches[0][1];
  };
  const oldVersion = field(/<sparkle:shortVersionString>([^<]+)<\/sparkle:shortVersionString>/g, 'release version');
  const oldBuild = field(/<sparkle:version>([^<]+)<\/sparkle:version>/g, 'build number');
  const previousSig = field(/sparkle:edSignature="([^"]+)"/g, 'archive signature');
  const previousLength = field(/\blength="([1-9]\d*)"/g, 'archive size');
  assert(previous.equals(appcastBody({ version: oldVersion, build: oldBuild, archiveSignature: previousSig, size: Number(previousLength) })),
    'The previous feed is not the canonical MineCord macOS release channel.');
  const nextParts = version.split('.').map(Number);
  const oldParts = oldVersion.split('.').map(Number);
  const firstChange = nextParts.findIndex((value, i) => value !== oldParts[i]);
  assert(firstChange >= 0 && nextParts[firstChange] > oldParts[firstChange] && BigInt(build) > BigInt(oldBuild),
    'Both the display version and Sparkle build number must strictly increase.');
}

function main(args) {
  assert(args.length === 9, 'Expected generate/verify, archive, appcast, version, build, public key, signature file, previous appcast or --first-release, and approved feed URL.');
  const [action, archive, appcast, version, build, publicKey, signatureFile, previousPath, approvedFeed] = args;
  assert(approvedFeed === feed && path.basename(appcast) === appcastName, 'Appcast must use the unchanged canonical MineCord feed.');
  assertVersion(version, build);
  const archiveSignature = readRegular(signatureFile, 256).toString('ascii').replace(/\n$/, '');
  if (previousPath !== '--first-release') nextAfter(readRegular(previousPath, maxFeed), { publicKey, version, build });
  const { size, sha256 } = validateArchive({ file: archive, version, signature: archiveSignature, publicKey });
  const body = appcastBody({ version, build, archiveSignature, size });
  if (action === 'generate') fs.writeFileSync(appcast, body, { flag: 'wx', mode: 0o644 });
  else if (action === 'verify') {
    assert(verifiedFeedContents(readRegular(appcast, maxFeed), publicKey).equals(body),
      'Signed appcast does not describe exactly the staged MineCord update.');
    process.stdout.write(`Verified ZIP and signed Sparkle appcast for MineCord ${version} (build ${build}); ZIP SHA-256 ${sha256}. Nothing published.\n`);
  } else throw new Error('Expected generate or verify.');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`macOS updater asset refused: ${error.message}\n`); process.exitCode = 1; }
}
module.exports = { appcastBody, archiveName, feed, nextAfter, validateArchive, verifiedFeedContents };
