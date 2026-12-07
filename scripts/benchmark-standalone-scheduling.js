'use strict';

// Compare schedule counts from two actual source revisions, not CPU or FPS.
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const [baseline, candidate] = process.argv.slice(2);
for (const revision of [baseline, candidate]) assert.match(revision ?? '', /^[0-9a-f]{7,40}$/);
const read = (revision, file) => execFileSync('git', ['show', `${revision}:apps/standalone/lib/${file}`], { encoding: 'utf8' });
const before = read(baseline, 'main.dart');
const after = read(candidate, 'main.dart');
const interval = Number(/Timer\.periodic\(const Duration\(seconds: (\d+)\)/.exec(before)?.[1]);
assert(interval > 0 && /loadHistory\(selected!, quiet: true\)/.test(before));
assert(!/Timer\.periodic\(/.test(after));
assert.match(after, /chat_transport_reconnected/);
assert.match(after, /!client\.chatSocketReady/);
const policy = read(candidate, 'performance_policy.dart');
const intervals = [...policy.matchAll(/(performance|balanced|quality)\([\s\S]*?,\s*(\d+),?\s*\)/g)]
  .map(([, mode, ms]) => [mode, Number(ms)]);
assert.equal(intervals.length, 3);
const seconds = 120;
console.log(JSON.stringify({
  description: 'Deterministic scheduled work for a healthy quiet chat, not a hardware benchmark',
  windowSeconds: seconds,
  unsolicitedHistoryRequests: { baseline: Math.floor(seconds / interval), optimized: 0 },
  petScheduledUpdatesPerWindow: Object.fromEntries(intervals.map(([mode, ms]) => [mode, Math.floor(seconds * 1000 / ms)])),
  petScheduledUpdatesWhileHiddenOrReducedMotion: 0,
}, null, 2));
