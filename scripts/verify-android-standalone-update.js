'use strict';

// Verify the two existing stable artifacts after production signing without
// touching the installed app, signing keys, servers, or release API.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { constants, lstatSync, readFileSync } = require('node:fs');
const { open } = require('node:fs/promises');
const { basename, join } = require('node:path');
const { inspectApk } = require('./android-standalone-update');

const maxApk = 384 * 1024 * 1024;
const stableVersion = /^[1-9]\d{0,3}\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const hashShape = /^[a-f0-9]{64}$/;

function fields(value, expected, name) {
  assert(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)),
  `Unexpected ${name} schema.`);
}

function base64url(value, limit, label) {
  assert(typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value), `Invalid ${label}.`);
  const bytes = Buffer.from(value, 'base64url');
  assert(bytes.length <= limit && bytes.toString('base64url') === value, `Invalid ${label}.`);
  return bytes;
}

function verifyCatalog(bytes, pinnedPublicKey) {
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 16 * 1024, 'Invalid stable Android catalog file size.');
  assert(typeof pinnedPublicKey === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(pinnedPublicKey) &&
      pinnedPublicKey.length <= 2048, 'An independently pinned Android catalog public key is required.');
  const der = Buffer.from(pinnedPublicKey, 'base64');
  assert.equal(der.toString('base64'), pinnedPublicKey, 'The trusted key is not canonical base64 DER SPKI.');
  const key = createPublicKey({ key: der, type: 'spki', format: 'der' });
  const modulus = key.asymmetricKeyDetails?.modulusLength;
  assert(key.asymmetricKeyType === 'rsa' && Number.isInteger(modulus) && modulus >= 2048 && modulus <= 4096 &&
    key.export({ type: 'spki', format: 'der' }).equals(der), 'Invalid trusted RSA catalog key.');

  const catalog = JSON.parse(bytes.toString('utf8'));
  fields(catalog, ['payload', 'signature'], 'stable Android catalog');
  assert(Buffer.from(JSON.stringify(catalog) + '\n').equals(bytes), 'Stable Android catalog must use its canonical syntax.');
  const payloadBytes = base64url(catalog.payload, 4096, 'catalog payload');
  const signature = base64url(catalog.signature, 512, 'catalog signature');
  assert(signature.length === Math.ceil(modulus / 8) &&
    verify('RSA-SHA256', payloadBytes, key, signature), 'The stable Android catalog signature is not trusted.');
  const payload = JSON.parse(payloadBytes.toString('utf8'));
  fields(payload, ['schema', 'packageName', 'version', 'versionCode', 'size', 'sha256'], 'stable Android catalog payload');
  assert(Buffer.from(JSON.stringify(payload)).equals(payloadBytes), 'The signed Android catalog payload is not canonical.');
  assert(payload.schema === 1 && payload.packageName === 'net.minecord.standalone' &&
    typeof payload.version === 'string' && stableVersion.test(payload.version) &&
    Number.isSafeInteger(payload.versionCode) && payload.versionCode > 0 && payload.versionCode <= 2100000000 &&
    Number.isSafeInteger(payload.size) && payload.size > 0 && payload.size <= maxApk &&
    typeof payload.sha256 === 'string' && hashShape.test(payload.sha256), 'Invalid stable Android catalog payload.');
  return payload;
}

async function apkDigest(file, payload) {
  const listed = lstatSync(file);
  assert(listed.isFile() && listed.size === payload.size, 'Staged APK is missing, linked or the wrong size.');
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const before = await handle.stat();
    assert(before.isFile() && before.size === listed.size && before.dev === listed.dev && before.ino === listed.ino,
      'Staged APK changed before reading.');
    const hash = createHash('sha256');
    let count = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      count += chunk.length;
      assert(count <= payload.size, 'Staged APK grew while hashing.');
      hash.update(chunk);
    }
    const after = await handle.stat();
    assert(count === payload.size && after.size === before.size && after.mtimeMs === before.mtimeMs &&
      after.ctimeMs === before.ctimeMs && hash.digest('hex') === payload.sha256,
    'Staged APK does not match the verified signed catalog.');
  } finally { await handle.close(); }
}

async function main(args) {
  assert(args.length === 5, 'Usage: verify-android-standalone-update.js STABLE_APK SIGNED_CATALOG SDK_BUILD_TOOLS EXPECTED_VERSION PREVIOUS_VERSION_CODE');
  const [apk, catalog, sdk, version, previousCode] = args;
  assert(basename(apk) === 'MineCord-Android.apk' && basename(catalog) === 'MineCord-Android-update.json',
    'Use the exact stable standalone filenames.');
  assert(stableVersion.test(version) && /^(0|[1-9]\d{0,9})$/.test(previousCode) &&
    Number(previousCode) < 2100000000, 'Specify the approved stable version and previous Android build number.');
  assert(lstatSync(catalog).isFile() && lstatSync(catalog).size <= 16 * 1024, 'Missing, linked or oversized catalog file.');
  const payload = verifyCatalog(readFileSync(catalog), process.env.MINECORD_ANDROID_UPDATE_PUBLIC_KEY_B64);
  assert(payload.version === version && payload.versionCode > Number(previousCode),
    'The catalog does not describe the approved strictly increasing Android release.');
  const fingerprint = process.env.MINECORD_ANDROID_APK_SIGNER_SHA256;
  assert(typeof fingerprint === 'string' && hashShape.test(fingerprint),
    'Specify the existing approved APK signer certificate SHA-256 fingerprint.');
  await apkDigest(apk, payload);
  const options = { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 };
  const badging = execFileSync(join(sdk, 'aapt2' + (process.platform === 'win32' ? '.exe' : '')),
    ['dump', 'badging', apk], options).replaceAll('\r', '');
  const verification = execFileSync('java', ['-jar', join(sdk, 'lib', 'apksigner.jar'),
    'verify', '--verbose', '--print-certs', apk], options).replaceAll('\r', '');
  const native = inspectApk(badging, verification, fingerprint);
  assert(native.version === version && native.versionCode === payload.versionCode &&
    native.packageName === payload.packageName && !/^application-debuggable$/m.test(badging),
    'Stable APK native identity, version or release mode differs from the signed catalog.');
  await apkDigest(apk, payload);
  process.stdout.write(`Verified signed Android update ${version} (versionCode ${payload.versionCode}), SHA-256 ${payload.sha256}. Nothing published.\n`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`Android release preflight refused: ${error.message}\n`);
    process.exitCode = 1;
  });
}
module.exports = { verifyCatalog };
