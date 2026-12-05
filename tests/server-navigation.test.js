'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { iconSource, initials, canDelete } = require('../public/server-navigation.js');

test('official server icons are pinned, and custom servers need safe HTTPS URLs', () => {
  assert.equal(iconSource({ id: 'minecord-official', icon: 'https://attacker.example/image' }), '/icons/minecord-icon.svg?v=white-cube-v1');
  assert.equal(iconSource({ id: 'minecord-nitro' }), '/icons/minecord-nitro.svg');
  assert.equal(iconSource({ name: 'MineCord Nitro' }), '');
  assert.equal(iconSource({ id: '__proto__', icon: 'https://example.com/picture.png' }), 'https://example.com/picture.png');
  for (const icon of ['javascript:alert(1)', 'data:image/png,x', 'https://user:password@example.com/a', 'http://example.com/a', '//example.com/a']) assert.equal(iconSource({icon}), '');
  assert.equal(initials('  Sky block hideout  '), 'SB');
  assert.equal(initials(''), 'MC');
});

test('server and channel navigation uses buttons cloned into the mobile drawer', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<button[^>]*data-server-nav/);
  assert.match(html, /<button[^>]*data-channel-nav/);
  assert.match(html, /#servers \[data-server-nav\],#drawerServers \[data-server-nav\]/);
  assert.match(html, /#channels \[data-channel-nav\],#drawerChannels \[data-channel-nav\]/);
  assert.match(html, /referrerpolicy="no-referrer"/);
  assert.match(html, /\['text','Text Channels','hash'\],\['voice','Voice Channels','call'\]/);
});


test('Delete Server is visible only to the server owner and never for protected communities', () => {
  const server = { id: 'srv-custom', owner: 'owner', coOwner: 'other' };
  assert.equal(canDelete(server, 'owner'), true);
  assert.equal(canDelete(server, 'other'), false);
  assert.equal(canDelete(server, undefined), false);
  for (const id of ['minecord-official', 'minecord-nitro']) assert.equal(canDelete({ ...server, id }, 'owner'), false);
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /id="serverSettingsDelete">Delete Server/);
  assert.match(html, /if\(!confirmed\|\|currentServer\?\.id!==s\.id/);
});
