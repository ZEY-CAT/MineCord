'use strict';

// Private integration foundation. Nothing registers a production adapter or
// exposes these labels, calls, or results to the UI by importing this module.
const pending = Object.freeze({
  fastclient: 'awaiting-response',
  dawn: 'research',
  flarial: 'research'
});
const issued = new Set(['java', 'bedrock']);
const idPattern = /^[a-z][a-z0-9-]{0,31}$/;

function createClientAdapters(approved = []) {
  const adapters = new Map();
  for (const entry of approved) {
    if (!entry || typeof entry.id !== 'string' || !idPattern.test(entry.id) ||
        Object.hasOwn(pending, entry.id) || adapters.has(entry.id) ||
        !issued.has(entry.edition) || typeof entry.readActivity !== 'function') {
      throw new TypeError('Invalid or unapproved Minecraft client adapter');
    }
    adapters.set(entry.id, Object.freeze({
      edition: entry.edition,
      readActivity: entry.readActivity
    }));
  }
  return Object.freeze({
    async readActivity(id, { consent = false, signal } = {}) {
      const adapter = adapters.get(id);
      if (!adapter || consent !== true || signal?.aborted) return null;
      try {
        const result = await adapter.readActivity({ signal });
        if (result?.active !== true || signal?.aborted) return null;
        // Deliberately omit usernames, worlds, addresses, credentials, client
        // branding, and raw input. Privacy decisions for publication are separate.
        return { edition: adapter.edition, active: true };
      } catch {
        return null;
      }
    }
  });
}

module.exports = { createClientAdapters, pending };
