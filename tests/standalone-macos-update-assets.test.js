'use strict';

const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assets = require('../apps/standalone/macos/tools/update_assets');

function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pin = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
  const signature = data => sign(null, data, privateKey).toString('base64');
  return {
    pin,
    signature,
    feed(body) {
      return Buffer.concat([body, Buffer.from(`<!-- sparkle-signatures:\nedSignature: ${signature(body)}\nlength: ${body.length}\n-->\n`)]);
    },
  };
}

test('exact staged macOS ZIP bytes must match the pinned signature', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'minecord-zip-fixture-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  // Verification is independent of Apple notarization/archive extraction.
  const payload = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('synthetic payload')]);
  const f = fixture();
  const file = path.join(tmp, assets.archiveName('1.1.0'));
  fs.writeFileSync(file, payload);
  const input = { file, version: '1.1.0', signature: f.signature(payload), publicKey: f.pin };
  assert.equal(assets.validateArchive(input).size, payload.length);
  assert.throws(() => assets.validateArchive({ ...input, publicKey: fixture().pin }), /not signed/);
  fs.appendFileSync(file, 'tampered');
  assert.throws(() => assets.validateArchive(input), /not signed/);
});

test('signed appcast rejects tampering, replay, and a foreign channel even when signed', () => {
  const f = fixture();
  const body = assets.appcastBody({ version: '1.1.0', build: '10', archiveSignature: f.signature(Buffer.from('zip')), size: 24 });
  const signed = f.feed(body);
  assert.deepEqual(assets.verifiedFeedContents(signed, f.pin), body);
  const changed = Buffer.from(signed);
  changed[18] ^= 1;
  assert.throws(() => assets.verifiedFeedContents(changed, f.pin), /not signed/);
  assert.doesNotThrow(() => assets.nextAfter(signed, { publicKey: f.pin, version: '1.1.1', build: '11' }));
  assert.throws(() => assets.nextAfter(signed, { publicKey: f.pin, version: '1.1.1', build: '10' }), /must strictly increase/);
  assert.throws(() => assets.nextAfter(signed, { publicKey: f.pin, version: '1.1.0', build: '11' }), /must strictly increase/);
  const foreign = f.feed(Buffer.from(body.toString().replace('ZEY-CAT/MineCord', 'example/Other')));
  assert.throws(() => assets.nextAfter(foreign, { publicKey: f.pin, version: '1.1.1', build: '11' }), /not the canonical/);
});
