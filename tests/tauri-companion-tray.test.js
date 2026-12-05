'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const read = file => readFileSync(join(__dirname, '..', 'src-tauri', file), 'utf8');
const lib = read('src/lib.rs');
const tray = read('src/companion_tray.rs');

test('Windows companion only hides an opted-in window with a recoverable tray and an actual overlay', () => {
  assert.match(read('Cargo.toml'), /\[target\.'cfg\(windows\)'\.dependencies\]\s+tauri = \{ version = "2", features = \["tray-icon"\] \}/);
  assert.match(lib, /#\[cfg\(windows\)\]\s+if let tauri::WindowEvent::CloseRequested/);
  assert.match(lib, /background_ready\(\)\s+&& app\.get_webview_window\("companion"\)\.is_some\(\)\s+&& window\.hide\(\)\.is_ok\(\)\s*\{\s*api\.prevent_close\(\)/);
  assert.match(tray, /BACK[G]ROUND_READY\.store\(true, Ordering::Release\)/);
  assert.match(tray, /default_window_icon\(\)\.ok_or\(/);
  assert.match(lib, /window\.show\(\)\.map_err[^\n]+\s+#\[cfg\(windows\)\]\s+if let Err\(error\) = companion_tray::enable/);
});

test('tray restores MineCord, exits, and does not survive disabling or navigating away', () => {
  assert.match(tray, /"Show MineCord"/);
  assert.match(tray, /main\.show\(\);\s+let _ = main\.unminimize\(\);\s+let _ = main\.set_focus\(\);/);
  assert.match(tray, /"Quit MineCord"/);
  assert.match(tray, /close_overlay\(app\);\s+app\.exit\(0\);/);
  assert.match(tray, /overlay\.close\(\)/);
  assert.match(lib, /if !visible \{\s+#\[cfg\(windows\)\]\s+companion_tray::disable\(&app\)/);
  assert.match(lib, /on_page_load\([\s\S]*?payload\.url\(\)\.path\(\) != "\/app"[\s\S]*?companion_tray::close_overlay/);
});

test('transparent overlay remains click-through and bottom-right position subtracts its size', () => {
  assert.match(lib, /work\.size\.width\.saturating_sub\(width\)\.saturating_sub\(padding\)/);
  assert.match(lib, /work\.size\.height\.saturating_sub\(height\)\.saturating_sub\(padding\)/);
  assert.match(lib, /\.transparent\(true\)/);
  assert.match(lib, /\.always_on_top\(true\)/);
  assert.match(lib, /set_ignore_cursor_events\(true\)/);
  assert.match(lib, /\.on_navigation\(\|url\| url\.as_str\(\) == ADDRESS\)/);
});
