const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { sections } = require('../public/feature-roadmap');
test('roadmap separates available features from testing and browser prototypes', () => {
  assert.deepEqual(sections.map(section => section.kind), ['available', 'testing', 'prototype']);
  assert(sections[0].entries.every(entry => entry.target.startsWith('#') && entry.action));
  assert(sections[1].entries.every(entry => !entry.target));
  assert.match(sections[2].entries[0].text, /not a native console release/);
  assert(sections.every(section => section.entries.every(entry => entry.title && entry.text)));
});
test('loading the roadmap outside the signed-in workspace has no effect', () => {
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/feature-roadmap'), 'utf8'), {
    document: { getElementById: () => null, querySelector: () => null }
  });
});
