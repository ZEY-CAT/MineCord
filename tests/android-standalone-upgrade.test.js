'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rehearse } = require('../scripts/test-android-standalone-upgrade');

const pin = 'a'.repeat(64);
function fixture(opts = {}) {
  const commands = [];
  let versionCode, marker;
  const run = () => rehearse({
    serial: opts.serial || 'emulator-5554',
    oldApk: '/tmp/old.apk',
    newApk: '/tmp/new.apk',
    trustedFingerprint: pin,
    debugProbe: !!opts.debugProbe,
    inspect: apk => {
      const old = apk.endsWith('/old.apk');
      const code = old ? 100 : opts.newCode ?? 101;
      const signer = old ? pin : opts.newSigner || pin;
      const pkg = old ? opts.oldPackage || 'net.minecord.standalone' : 'net.minecord.standalone';
      return {
        badging: `package: name='${pkg}' versionCode='${code}' versionName='1.0.0'` +
          (opts.debug || (opts.debugProbe && !opts.noDebug) ? '\napplication-debuggable' : ''),
        verification: 'Verified using v2 scheme (APK Signature Scheme v2): true\n' +
          `Signer #1 certificate SHA-256 digest: ${signer}\n` +
          (!old && opts.multiSigner ? `Signer #2 certificate SHA-256 digest: ${'c'.repeat(64)}\n` : ''),
      };
    },
    adb: (serial, args, input) => {
      assert.equal(serial, 'emulator-5554');
      commands.push(args);
      if (args[0] === 'get-state') return 'device\n';
      if (args[1] === 'getprop') return args[2] === 'ro.kernel.qemu' && opts.noEmulator ? '0' : '1';
      if (args[1] === 'pm' && args[3] === 'users') return 'Users:\n  UserInfo{0:Owner:13} running';
      if (args[1] === 'am') return '0';
      if (args[1] === 'pm') return opts.installedState || '';
      if (args[0] === 'install') {
        if (args[1] === '-r' && opts.rejectReplacement) return 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]';
        versionCode = args[1] === '-r' ? 101 : 100;
        return 'Performing Streamed Install\nSuccess';
      }
      if (args[1] === 'dumpsys') {
        const timestamp = versionCode === 101 && opts.recreated ? '02' : '01';
        return `    appId=10201\n    versionCode=${versionCode} minSdk=24 targetSdk=35\n    firstInstallTime=2026-12-${timestamp} 00:00:00`;
      }
      if (args[1] === '-T') {
        assert.deepEqual(args.slice(2), ['run-as', 'net.minecord.standalone', 'tee', 'minecord_upgrade_probe.txt']);
        assert.match(input, /^[a-f0-9]{48}$/);
        marker = input;
        return marker;
      }
      if (args[1] === 'run-as') {
        assert.deepEqual(args.slice(3), ['cat', 'minecord_upgrade_probe.txt']);
        return versionCode === 101 && opts.lostData ? '' : marker;
      }
      throw Error('Unexpected Android tool call');
    },
  });
  return { commands, run };
}

test('replacement installs both pinned APKs and checks unchanged first installation and application identity', () => {
  const { run, commands } = fixture();
  assert.deepEqual(run(), {
    previousVersion: 100, newVersion: 101, sandboxMarkerPreserved: false,
  });
  assert.deepEqual(commands.filter(x => x[0] === 'install'),
    [['install', '/tmp/old.apk'], ['install', '-r', '/tmp/new.apk']]);
  assert.ok(!commands.some(x => x.includes('uninstall') || x.includes('clear') || x.includes('-d')));
});

test('synthetic debug mode verifies an app-private marker survived the replacement', () => {
  assert.equal(fixture({ debugProbe: true }).run().sandboxMarkerPreserved, true);
  assert.throws(fixture({ debugProbe: true, lostData: true }).run, /sandbox marker was not preserved/);
});

test('wrong package, missing/multiple signer pins, rollback and wrong debug mode never contact the device', () => {
  for (const opts of [{oldPackage: 'com.minecord.app'}, {newSigner: 'b'.repeat(64)}, {multiSigner: true},
    {newCode: 100}, {newCode: 99}, {debug: true}, {debugProbe: true, noDebug: true}]) {
    const { run, commands } = fixture(opts);
    assert.throws(run);
    assert.deepEqual(commands, []);
  }
});

test('physical serials, untrusted emulator signal, existing install and broken package lookup are rejected', () => {
  for (const opts of [{serial: 'RFD1TEST'}, {noEmulator: true},
    {installedState: 'package:net.minecord.standalone'}, {installedState: 'Unexpected command output'}]) {
    const { run, commands } = fixture(opts);
    assert.throws(run);
    assert.ok(!commands.some(x => x[0] === 'install'));
  }
});

test('replacement error or re-created package fails without clearing or uninstalling the baseline', () => {
  for (const opts of [{ rejectReplacement: true }, { recreated: true }]) {
    const { run, commands } = fixture(opts);
    assert.throws(run);
    assert.ok(!commands.some(x => x.includes('uninstall') || x.includes('clear') || x.includes('-d')));
  }
});
