'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, verify } = require('node:crypto');
const { makeCatalog, inspectApk } = require('../scripts/android-standalone-update');

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pin = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const apk = {packageName: 'net.minecord.standalone', versionCode: 412, version: '1.1.0', size: 5000, sha256: '9'.repeat(64)};

test('Android catalog signs exact bytes; changing any field invalidates the signature', () => {
  const envelope = makeCatalog(apk, keys.privateKey, pin);
  const payload = Buffer.from(envelope.payload, 'base64url');
  const sig = Buffer.from(envelope.signature, 'base64url');
  assert.deepEqual(JSON.parse(payload), {schema: 1, ...apk});
  assert.equal(verify('RSA-SHA256', payload, keys.publicKey, sig), true);
  const changed = Buffer.from(payload.toString().replace('1.1.0', '1.2.0'));
  assert.equal(verify('RSA-SHA256', changed, keys.publicKey, sig), false);
});

test('rejects wrong update key, preview identity, invalid versions and oversized artifacts', () => {
  assert.throws(() => makeCatalog(apk, keys.privateKey, 'untrusted-key'), /pinned/);
  assert.throws(() => makeCatalog({...apk, packageName: 'net.minecord.preview'}, keys.privateKey, pin), /distribution package/);
  assert.throws(() => makeCatalog({...apk, version: '1.1.0-rc.1'}, keys.privateKey, pin), /stable version/);
  assert.throws(() => makeCatalog({...apk, versionCode: 0}, keys.privateKey, pin), /version code/);
  assert.throws(() => makeCatalog({...apk, size: 1e9}, keys.privateKey, pin), /size/);
});

test('release catalog preflight requires the APK signed by the trusted certificate and same app ID', () => {
  const badging = "package: name='net.minecord.standalone' versionCode='412' versionName='1.1.0' platformBuildVersionName='16'";
  const trusted = 'a'.repeat(64);
  const evidence = 'Verifies\nVerified using v2 scheme (APK Signature Scheme v2): true\nSigner #1 certificate SHA-256 digest: ' + trusted;
  assert.deepEqual(inspectApk(badging, evidence, trusted), { packageName: apk.packageName, versionCode: apk.versionCode, version: apk.version });
  assert.throws(() => inspectApk(badging, evidence, 'b'.repeat(64)), /trusted release certificate/);
  assert.throws(() => inspectApk(badging.replace('net.minecord.standalone', 'other'), evidence, trusted), /package identity/);
  assert.throws(() => inspectApk(badging, evidence.replace('true', 'false'), trusted), /signature verification/);
});
