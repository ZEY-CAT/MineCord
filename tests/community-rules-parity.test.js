const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('standalone community rules match the public rules', () => {
  const page = read('public/community-rules.html');
  const screen = read('apps/standalone/lib/community_rules_screen.dart');
  const entries = [...page.matchAll(/<h2>([^<]+)<\/h2>\s*<p>([^<]+)<\/p>/g)];
  assert.equal(entries.length, 4);
  for (const [, title, description] of entries) {
    assert.ok(screen.includes(title), title);
    assert.ok(screen.includes(description), description);
  }
});
