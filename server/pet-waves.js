'use strict';

function createPetWaves({getUser, canonicalUsername, isAcceptedFriend, notify, now = Date.now}) {
  const senders = new Map();
  const recipients = new Map();
  let pruneAt = 0;
  function limited(map, key, current, interval) {
    const previous = map.get(key);
    if (previous !== undefined && previous > current) return true;
    map.set(key, current + interval);
    return false;
  }
  return function wave(from, requested) {
    if (typeof requested !== 'string' || requested.length > 32) return;
    const to = canonicalUsername(requested);
    const sender = getUser(from), recipient = getUser(to);
    if (!sender || !recipient || from === to || !isAcceptedFriend(from, to)) return;
    const current = now();
    if (current >= pruneAt) {
      for (const map of [senders, recipients]) {
        for (const [key, expires] of map) if (expires <= current) map.delete(key);
      }
      pruneAt = current + 60_000;
    }
    // Apply sender limits to all valid friend waves, even those not delivered.
    if (limited(senders, sender.id, current, 30_000)) return;
    if (recipient.companionPreferences?.friendWavesEnabled !== true) return;
    if (limited(recipients, recipient.id, current, 30_000)) return;
    notify(to, {type: 'pet_wave', from});
  };
}

module.exports = {createPetWaves};
