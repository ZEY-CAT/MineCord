'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const { createReadStream, readFileSync, statSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');

const APP = 'net.minecord.standalone';
const MAX = 384 * 1024 * 1024;
const VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;
const HASH = /^[a-f0-9]{64}$/;

function makeCatalog({ packageName, version, versionCode, size, sha256 }, privateKey, trustedPublicKey) {
  assert.equal(packageName, APP, 'Not the standalone distribution package');
  assert.ok(typeof version === 'string' && VERSION.test(version), 'Use a stable version');
  assert.ok(Number.isInteger(versionCode) && versionCode > 0 && versionCode <= 2_100_000_000, 'Invalid version code');
  assert.ok(Number.isInteger(size) && size > 0 && size <= MAX, 'Invalid package size');
  assert.ok(typeof sha256 === 'string' && HASH.test(sha256), 'Invalid package digest');
  const pub = createPublicKey(privateKey);
  assert.equal(pub.asymmetricKeyType, 'rsa', 'Use RSA PKCS#1 catalog signing');
  assert.ok(pub.asymmetricKeyDetails.modulusLength >= 2048 && pub.asymmetricKeyDetails.modulusLength <= 4096, 'Unsupported key size');
  assert.equal(pub.export({ format: 'der', type: 'spki' }).toString('base64'), trustedPublicKey, 'Catalog key does not match the pinned public key');
  const payload = Buffer.from(JSON.stringify({schema: 1, packageName, version, versionCode, size, sha256}));
  const signature = sign('RSA-SHA256', payload, privateKey);
  assert.ok(verify('RSA-SHA256', payload, pub, signature));
  return { payload: payload.toString('base64url'), signature: signature.toString('base64url') };
}

function inspectApk(badging, verification, expectedFingerprint) {
  const info = badging.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m);
  assert.ok(info && info[1] === APP, 'Unexpected Android package identity');
  const fingerprints = [...verification.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$/gm)]
    .map(match => match[1].toLowerCase());
  assert.ok(typeof expectedFingerprint === 'string' && HASH.test(expectedFingerprint), 'Missing trusted APK signer fingerprint');
  assert.deepEqual(fingerprints, [expectedFingerprint], 'APK signer does not match the trusted release certificate');
  assert.match(verification, /Verified using v(?:2|3|3\.1) scheme[^\n]*: true/m, 'Missing APK signature verification');
  return { packageName: info[1], versionCode: Number(info[2]), version: info[3] };
}

async function writeCatalog({ apk, sdkBuildTools, keyFile, output, previousCode, trustedPublicKey, expectedFingerprint }) {
  assert.equal(basename(apk), 'MineCord-Android.apk', 'Use the canonical stable APK label');
  assert.equal(basename(output), 'MineCord-Android-update.json', 'Use the canonical catalog label');
  const file = statSync(apk);
  assert.ok(file.isFile() && file.size > 0 && file.size <= MAX, 'Unsupported APK file');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const run = (name, args) => execFileSync(join(sdkBuildTools, name), args, {
    encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024
  }).replaceAll('\r', '');
  const badging = run('aapt2' + suffix, ['dump', 'badging', apk]);
  // Use Java/JAR directly rather than invoking a Windows .bat shell wrapper.
  const { execFileSync: java } = require('node:child_process');
  const verification = java('java', ['-jar', join(sdkBuildTools, 'lib', 'apksigner.jar'),
    'verify', '--verbose', '--print-certs', apk], {
    encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024
  }).replaceAll('\r', '');
  const info = inspectApk(badging, verification, expectedFingerprint);
  assert.ok(Number.isInteger(previousCode) && previousCode >= 0 && info.versionCode > previousCode, 'Android version code did not increase');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(apk)) hash.update(chunk);
  const catalog = makeCatalog({ ...info, size: file.size, sha256: hash.digest('hex') },
    createPrivateKey(readFileSync(keyFile)), trustedPublicKey);
  writeFileSync(output, JSON.stringify(catalog) + '\n', {flag: 'wx'});
}

module.exports = { makeCatalog, inspectApk };
if (require.main === module) {
  const [apk, sdkBuildTools, keyFile, output, previous] = process.argv.slice(2);
  assert.ok(apk && sdkBuildTools && keyFile && output && /^\d+$/.test(previous || ''),
    'Usage: node scripts/android-standalone-update.js APK SDK_BUILD_TOOLS SIGNING_KEY_FILE OUTPUT PREVIOUS_VERSION_CODE');
  writeCatalog({
    apk, sdkBuildTools, keyFile, output, previousCode: Number(previous),
    trustedPublicKey: process.env.MINECORD_ANDROID_UPDATE_PUBLIC_KEY_B64,
    expectedFingerprint: process.env.MINECORD_ANDROID_APK_SIGNER_SHA256,
  }).catch(error => {
    process.stderr.write('Android release catalog rejected: ' + (error.code ? String(error.code) : error.message) + '\n');
    process.exitCode = 1;
  });
}
