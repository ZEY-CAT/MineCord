'use strict';

// Deterministic work counts, not hardware-sensitive wall-clock timing.
// Run: node scripts/measure-inbox-search.js [baseline Git revision]
const { execFileSync } = require('node:child_process');
const { runInNewContext } = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const revision = process.argv[2] || '7541af6';
if (!/^[a-f0-9]{7,40}$/i.test(revision)) throw new Error('Pass a Git commit hash.');
const source = execFileSync('git', ['show', revision + ':public/app-inbox-search.js'], {
  encoding: 'utf8', cwd: path.join(__dirname, '..')
});
const baseline = { exports: {} };
runInNewContext(source, { module: baseline });
const updated = require('../public/app-inbox-search');

function measure(api) {
  let normalizations = 0;
  let timestampReads = 0;
  const peers = Array.from({ length: 500 }, (_, i) => 'Friend ' + i);
  const unread = Object.fromEntries(peers.map(name => [name, 1]));
  const latest = Object.fromEntries(peers.map((name, i) => [name, {
    text: { toString() { normalizations++; return 'Join the world for a game'; } },
    get at() { timestampReads++; return (193 * i + 617) % 499 + 1; }
  }]));
  const model = { peers, unread, latest };
  const open = api.search(model, '').map(row => row.id);
  const openNormalizations = normalizations;
  const names = api.search(model, 'friend').map(row => row.id);
  const matchedNameNormalizations = normalizations - openNormalizations;
  const content = api.search(model, 'world').map(row => row.id);
  const sortedUnread = api.inbox(model).map(row => row.id);
  return { operations: { openNormalizations, matchedNameNormalizations, timestampReads },
    results: JSON.stringify({ open, names, content, sortedUnread }) };
}

const before = measure(baseline.exports);
const after = measure(updated);
assert.equal(after.results, before.results, 'Search rankings and Inbox ordering changed');
console.table({ baseline: before.operations, updated: after.operations });
