'use strict';

// MineCord-Android.apk from public v1.0.2: com.minecord.app, versionCode 1001.
// The certificate fingerprint is public, and pins compatibility with existing sideloads.
const EXPECTED_APP_ID = 'com.minecord.app';
const LAST_PUBLIC_VERSION_CODE = 1001;
const EXPECTED_SIGNER = 'e04278effcfa970af87953cd692bfe662ab2e37c9620e5295500726ca98a55a8';
const EXPECTED_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

function assertRelease({ version, badging, verification, entries }) {
  const pkg = badging.match(/^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m);
  if (!pkg || pkg[1] !== EXPECTED_APP_ID) throw new Error('Wrong Android application ID.');
  if (pkg[3] !== version || Number(pkg[2]) <= LAST_PUBLIC_VERSION_CODE) {
    throw new Error('Android release version does not upgrade public v1.0.2.');
  }
  if (/^application-debuggable\s*$/m.test(badging)) throw new Error('Android APK is debuggable.');
  const certs = [...verification.matchAll(/^Signer #[0-9]+ certificate SHA-256 digest:\s*([a-f0-9]{64})\s*$/gim)]
    .map(([, digest]) => digest.toLowerCase());
  if (certs.length !== 1 || certs[0] !== EXPECTED_SIGNER) {
    throw new Error('APK signer does not match the public MineCord Android release.');
  }
  const files = new Set(entries.split(/\r?\n/));
  for (const abi of EXPECTED_ABIS) {
    if (!files.has(`lib/${abi}/libminecord_desktop_lib.so`)) throw new Error(`APK does not include ${abi}.`);
  }
  return { applicationId: pkg[1], versionCode: Number(pkg[2]), version: pkg[3] };
}

if (require.main === module) {
  const { execFileSync } = require('node:child_process');
  const { join } = require('node:path');
  const [apk, sdkTools, version] = process.argv.slice(2);
  if (!apk || !sdkTools || !/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('Expected APK, Android build-tools directory, and stable version.');
  const run = (program, args) => execFileSync(program, args, { encoding: 'utf8', timeout: 30000 });
  const result = assertRelease({
    version,
    badging: run(join(sdkTools, 'aapt'), ['dump', 'badging', apk]),
    verification: run(join(sdkTools, 'apksigner'), ['verify', '--verbose', '--print-certs', apk]),
    entries: run('unzip', ['-Z1', apk])
  });
  console.log(`Verified Android APK ${result.applicationId} ${result.version} (${result.versionCode}) with the existing release signer.`);
}

module.exports = { assertRelease };
