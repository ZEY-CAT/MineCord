'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { test } = require('node:test');

test('Android smoke accepts a late confirmed preview screen, not a timeout alone', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mc-android-smoke-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const apk = path.join(dir, 'app.apk');
  const body = 'synthetic APK fixture';
  writeFileSync(apk, body);
  for (const [name, script] of Object.entries({
    sleep: '#!/bin/bash\nexit 0\n',
    adb: '#!/bin/bash\n' + [
      'shift 2',
      'case "$*" in',
      '  get-state) echo device;;',
      '  "shell getprop "*) echo 1;;',
      '  "shell pm list packages "*) :;;',
      '  "install -t "*) echo Success;;',
      '  "shell am start "*) printf "Status: %s\\n" "$FIXTURE_START";;',
      '  "shell uiautomator dump "*) :;;',
      '  "shell cat "*) printf "%s\\n" "$FIXTURE_XML";;',
      '  "shell rm -f "*|"shell logcat "*) :;;',
      '  *) exit 97;;',
      'esac',
    ].join('\n'),
  })) writeFileSync(path.join(dir, name), script, { mode: 0o755 });
  const run = (status, xml) => spawnSync('bash', [
    'apps/standalone/tool/smoke-android-preview.sh', apk,
    createHash('sha256').update(body).digest('hex'), 'emulator-5554',
  ], { env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH,
    FIXTURE_START: status, FIXTURE_XML: xml }, encoding:'utf8' });
  const packageName = 'net.minecord.preview.minecord_standalone';
  const verified = '<node text="Sign in to MineCord" package="' + packageName + '" />';
  const late = run('timeout', verified);
  assert.equal(late.status, 0, late.stderr);
  assert.match(late.stdout, /launch timer expired/);
  assert.match(late.stdout, /sign-in screen rendered/);
  const unrelated = run('timeout', '<node package="' + packageName + '" text="Starting…"/><node package="com.other" text="Sign in to MineCord" />');
  assert.equal(unrelated.status, 1);
  assert.match(unrelated.stderr, /did not render/);
  const rejected = run('error', verified);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /did not confirm launch/);
});
