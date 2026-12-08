'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');

const root = path.resolve(__dirname, '..');

test('both MineCord font trees retain the matching SIL OFL notices', () => {
  for (const [font, notice, attribution] of [
    ['ibm-plex-sans-regular.ttf', 'OFL-IBM-Plex.txt', /IBM Corp.*Reserved Font Name "Plex"/],
    ['ibm-plex-sans-medium.ttf', 'OFL-IBM-Plex.txt', /IBM Corp.*Reserved Font Name "Plex"/],
    ['ibm-plex-sans-semibold.ttf', 'OFL-IBM-Plex.txt', /IBM Corp.*Reserved Font Name "Plex"/],
    ['vt323.ttf', 'OFL-VT323.txt', /VT323 Project Authors/],
  ]) {
    const file = (tree, name) => fs.readFileSync(path.join(root, tree, 'fonts', name));
    const license = file('public', notice);
    assert(file('public', font).equals(file('splash', font)));
    assert(license.equals(file('splash', notice)));
    assert.match(license.toString(), attribution);
    assert.match(license.toString(), /SIL OPEN FONT LICENSE Version 1\.1/i);
  }
});
