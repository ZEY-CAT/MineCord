'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { assertRelease } = require('../scripts/verify-android-release');
const make = () => ({
  version: '1.1.0',
  badging: "package: name='com.minecord.app' versionCode='1100' versionName='1.1.0' platformBuildVersionName='14'",
  verification: 'Signer #1 certificate SHA-256 digest: e04278effcfa970af87953cd692bfe662ab2e37c9620e5295500726ca98a55a8',
  entries: ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'].map(abi => `lib/${abi}/libminecord_desktop_lib.so`).join('\n')
});
test('Android installer upgrades the existing signed app and includes all four architectures', () => {
  assert.deepEqual(assertRelease(make()), { applicationId: 'com.minecord.app', versionCode: 1100, version: '1.1.0' });
});
test('Android release gate rejects mismatched packages, versions, signers, and incomplete builds', () => {
  const ok = make();
  assert.throws(() => assertRelease({ ...ok, badging: ok.badging.replace('com.minecord.app', 'com.minecord.test') }), /application ID/);
  assert.throws(() => assertRelease({ ...ok, badging: ok.badging.replace('1100', '1001') }), /does not upgrade/);
  assert.throws(() => assertRelease({ ...ok, version: '1.1.1' }), /does not upgrade/);
  assert.throws(() => assertRelease({ ...ok, badging: ok.badging + '\napplication-debuggable\n' }), /debuggable/);
  assert.throws(() => assertRelease({ ...ok, verification: ok.verification.replace('e042', 'f042') }), /signer/);
  assert.throws(() => assertRelease({ ...ok, verification: ok.verification + '\n' + ok.verification.replace('#1', '#2') }), /signer/);
  assert.throws(() => assertRelease({ ...ok, entries: ok.entries.replace('x86_64/', 'mips/') }), /x86_64/);
});
