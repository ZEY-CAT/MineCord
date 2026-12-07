const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const read = file => readFileSync(join(__dirname, '../public', file), 'utf8');

test('landing does not imply previews are signed and retains public release and web options', () => {
  const html = read('landing.html');
  assert.doesNotMatch(html, /all downloads are minisign-verified/i);
  assert.match(html, /Signing and availability vary by build/);
  assert.match(html, /href="\/download"/);
  assert.match(html, /href="\/app"/);
  assert.match(html, /github\.com\/ZEY-CAT\/MineCord\/releases\/latest/);
});

test('download page separates static preview links from the published release asset grid', () => {
  const html = read('download.html');
  const options = html.match(/<section id="downloadOptions"[\s\S]*?<\/section>/)?.[0];
  const preview = options?.match(/<article[^>]*id="standalonePreview"[\s\S]*?<\/article>/)?.[0];
  assert.match(preview, /Windows, macOS, Linux, and Android/);
  assert.match(preview, /Desktop packages are unsigned and the Android APK is a debug build/);
  assert.match(preview, /standalone-preview\.yml\?query=branch%3Afeature%2Fminecord-client-next/);
  assert.match(options, /standalone-ios-device-tester\.yml\?query=branch%3Afeature%2Fminecord-client-next/);
  assert.doesNotMatch(options, /actions\/runs\/\d+|actions\/artifacts\/\d+/);
  assert.match(html, /<section id="downloadGrid" class="grid" aria-labelledby="publishedBuilds"/);
  assert.match(html, /GitHub release shown:/);
});
