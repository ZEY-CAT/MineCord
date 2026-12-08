'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { statSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { inspectApk } = require('./android-standalone-update');

const APP = 'net.minecord.standalone';
const MARKER = 'minecord_upgrade_probe.txt';

function inspectPair(oldApk, newApk, trustedFingerprint, inspect, debugProbe) {
  const pair = [oldApk, newApk].map(apk => {
    const { badging, verification } = inspect(apk);
    const info = inspectApk(badging, verification, trustedFingerprint);
    assert.ok(Number.isInteger(info.versionCode) && info.versionCode > 0 &&
      info.versionCode <= 2_100_000_000, 'Invalid Android version code');
    assert.equal(/^application-debuggable\s*$/m.test(badging), debugProbe,
      debugProbe ? 'Synthetic data probe requires two debuggable APKs' :
        'Release rehearsal requires two non-debuggable APKs');
    return info;
  });
  assert.ok(pair[1].versionCode > pair[0].versionCode, 'Upgrade version must be strictly newer');
  return pair;
}

function installedIdentity(dump) {
  const match = pattern => dump.match(pattern)?.[1];
  const version = match(/^\s*versionCode=(\d+)\b/m);
  const uid = match(/^\s*(?:userId|appId)=(\d+)\s*$/m);
  const installTime = match(/^\s*firstInstallTime=(.*\S)\s*$/m);
  assert.ok(version && uid && installTime, 'Android did not report a complete installed identity');
  return { versionCode: Number(version), uid, installTime };
}

function rehearse({ oldApk, newApk, serial, trustedFingerprint, inspect, adb, debugProbe = false }) {
  assert.match(serial, /^emulator-\d{4,6}$/, 'Use a dedicated disposable emulator serial');
  assert.match(trustedFingerprint, /^[a-f0-9]{64}$/, 'Pin the approved APK certificate SHA-256');
  const [before, after] = inspectPair(oldApk, newApk, trustedFingerprint, inspect, debugProbe);
  const call = (...args) => adb(serial, args).trim();
  assert.equal(call('get-state'), 'device', 'Emulator must be connected and authorized');
  assert.equal(call('shell', 'getprop', 'ro.kernel.qemu'), '1', 'Device is not an Android emulator');
  assert.equal(call('shell', 'getprop', 'sys.boot_completed'), '1', 'Emulator is not fully booted');
  assert.equal(call('shell', 'pm', 'list', 'users').split(/\r?\n/)
    .filter(line => /UserInfo\{\d+:/.test(line)).length, 1, 'Use a single-user disposable emulator');
  assert.equal(call('shell', 'am', 'get-current-user'), '0', 'Use an emulator in its owner profile');
  const packages = call('shell', 'pm', 'list', 'packages', '-u', '--user', '0', APP);
  const listed = packages ? packages.split(/\r?\n/) : [];
  assert.ok(listed.every(line => /^package:[a-zA-Z0-9_.]+$/.test(line)),
    'Android package state could not be checked');
  assert.ok(!listed.includes('package:' + APP),
    'MineCord already exists on this emulator; use a fresh disposable snapshot');
  assert.match(call('install', oldApk), /^Success$/m, 'Baseline APK installation failed');
  const initial = installedIdentity(call('shell', 'dumpsys', 'package', APP));
  assert.equal(initial.versionCode, before.versionCode, 'Baseline install version mismatch');
  let token;
  if (debugProbe) {
    // Fixed package and filename; transmit the random marker over stdin.
    token = randomBytes(24).toString('hex');
    adb(serial, ['shell', '-T', 'run-as', APP, 'tee', MARKER], token);
    assert.equal(call('shell', 'run-as', APP, 'cat', MARKER), token, 'Could not create the sandbox marker');
  }
  // Replacement only: never clear storage, allow downgrades, or uninstall on failure.
  assert.match(call('install', '-r', newApk), /^Success$/m, 'Android rejected the replacement');
  const installed = installedIdentity(call('shell', 'dumpsys', 'package', APP));
  assert.deepEqual(installed, { ...initial, versionCode: after.versionCode },
    'Android did not preserve the original installed identity');
  if (debugProbe) assert.equal(call('shell', 'run-as', APP, 'cat', MARKER), token,
    'App sandbox marker was not preserved');
  return { previousVersion: before.versionCode, newVersion: after.versionCode, sandboxMarkerPreserved: debugProbe };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const [serial, oldFile, newFile, sdkDir, mode] = args;
    assert.ok((args.length === 4 || (args.length === 5 && mode === '--synthetic-debug-probe')) &&
      serial && oldFile && newFile && sdkDir,
    'Usage: node scripts/test-android-standalone-upgrade.js EMULATOR_SERIAL OLD_APK NEW_APK ANDROID_SDK_ROOT [--synthetic-debug-probe]');
    const sdk = resolve(sdkDir);
    const oldApk = resolve(oldFile), newApk = resolve(newFile);
    for (const file of [oldApk, newApk]) {
      const stat = statSync(file);
      assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 384 * 1024 * 1024, 'Unsupported APK file');
    }
    const buildToolsVersion = process.env.MINECORD_ANDROID_BUILD_TOOLS_VERSION || '35.0.0';
    assert.match(buildToolsVersion, /^\d+\.\d+\.\d+$/, 'Invalid Android build-tools version');
    const tools = join(sdk, 'build-tools', buildToolsVersion);
    const ext = process.platform === 'win32' ? '.exe' : '';
    const run = (program, values, timeout = 90_000, input) => execFileSync(program, values, {
      encoding: 'utf8', timeout, input, maxBuffer: 4 * 1024 * 1024,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    }).replaceAll('\r', '');
    const summary = rehearse({ serial, oldApk, newApk,
      trustedFingerprint: process.env.MINECORD_ANDROID_APK_SIGNER_SHA256 || '',
      debugProbe: mode === '--synthetic-debug-probe',
      inspect: apk => ({
        badging: run(join(tools, 'aapt2' + ext), ['dump', 'badging', apk]),
        verification: run('java', ['-jar', join(tools, 'lib', 'apksigner.jar'), 'verify', '--verbose', '--print-certs', apk]),
      }),
      adb: (target, values, input) => run(join(sdk, 'platform-tools', 'adb' + ext),
        ['-s', target, ...values], 240_000, input),
    });
    console.log(JSON.stringify(summary));
    if (!summary.sandboxMarkerPreserved) console.log('Replacement verified; app-level data and updater UI still require separate testing.');
  } catch (error) {
    // Tool output may include private input paths. Print only our validation message or a generic tool failure.
    console.error('Android upgrade rehearsal failed: ' + (error.code === 'ERR_ASSERTION'
      ? (error.message.split('\n')[0]) : 'an SDK/device command failed or an input file was inaccessible'));
    process.exitCode = 1;
  }
}

module.exports = { inspectPair, installedIdentity, rehearse };
