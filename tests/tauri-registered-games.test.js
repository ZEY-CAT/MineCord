'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const native = readFileSync(join(__dirname, '../src-tauri/src/activity.rs'), 'utf8');
const mount = readFileSync(join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
const expected = new Map([
  ['roblox', 'RobloxPlayerBeta'],
  ['fortnite', 'FortniteClient-Win64-Shipping'],
  ['rocket-league', 'RocketLeague'],
  ['stardew-valley', 'Stardew Valley'],
  ['terraria', 'Terraria'],
  ['valorant', 'VALORANT-Win64-Shipping'],
  ['among-us', 'Among Us']
]);

test('Registered Games and Minecraft IPC mounted with hosted main-webview guards', () => {
  assert.equal((mount.match(/activity::detect_registered_games/g) || []).length, 2);
  assert.equal((mount.match(/activity::detect_minecraft_activity/g) || []).length, 2);
  assert.match(native, /detect_registered_games\([\s\S]*?require_hosted_main\(&main\)\?/);
  assert.match(native, /validate_registered_games\(&games\)\?;\s*if games\.is_empty\(\)/);
  assert.match(native, /url\.path\(\) == "\/app"/);
});

test('Windows process names are a fixed allowlist, never accepted from the caller or returned', () => {
  const ps = native.match(/const REGISTERED_QUERY: &str = r#"([\s\S]*?)"#;/)?.[1];
  assert.ok(ps);
  const actual = new Map([...ps.matchAll(/^\s*'([^']+)' = '([^']+)'$/gm)].map(([, id, exe]) => [id, exe]));
  assert.deepEqual(actual, expected);
  assert.match(ps, /Get-Process -Name \(\$catalog\[\$id\]\)/);
  assert.match(ps, /Write-Output \$id/);
  assert.match(ps, /GetCurrentProcess\(\)\.SessionId/);
  assert.match(ps, /\$_\.SessionId -eq \$session/);
  assert.doesNotMatch(ps, /MainWindowTitle|CommandLine|Invoke-Expression|Set-ExecutionPolicy/);
  assert.match(native, /run_query\(REGISTERED_QUERY, &games\.join\(","\)\)/);
  assert.match(native, /env\("MINECORD_REGISTERED_GAME_IDS", registered_ids\)/);
  assert.match(native, /requested\.iter\(\)\.any\(\|expected\| expected == id\)/);
});
