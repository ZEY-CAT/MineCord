const { test } = require('node:test');
const assert = require('node:assert/strict');
const { waitForMineCord } = require('../desktop/startup');

const healthy = () => Response.json({ ok: true, service: 'minecord' });

test('startup never mistakes Render’s HTTP 200 loading HTML for the live app', async () => {
  let attempts = 0, time = 0;
  const messages = [];
  const result = await waitForMineCord('https://example.test/app', {
    request(url, options) {
      assert.equal(url.href, 'https://example.test/health');
      assert.equal(options.redirect, 'error');
      attempts++;
      if (attempts === 1) return new Response('<title>Render</title>', { headers: { 'content-type': 'text/html' } });
      if (attempts === 2) return Response.json({ ok: true, service: 'other' });
      return healthy();
    },
    now: () => time,
    wait: async () => { time += 12000; },
    onWaiting: status => messages.push(status)
  });
  assert.equal(result, true);
  assert.equal(attempts, 3);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /waking up/);
});

test('closing the startup window stops health polling', async () => {
  let tries = 0, closed = false;
  const result = await waitForMineCord('https://example.test', {
    async request() { tries++; throw new Error('offline'); },
    cancelled: () => closed,
    wait: async () => { closed = true; }
  });
  assert.equal(result, false);
  assert.equal(tries, 1);
});

test('legacy Electron installer includes the same local splash as Tauri', () => {
  assert.ok(require('../package.json').build.files.includes('src-tauri/splash/**'));
});
