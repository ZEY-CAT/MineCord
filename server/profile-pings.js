'use strict';

const COOLDOWN_MS = 30_000;
const MAX_COOLDOWNS = 2048;

function createProfilePings({
  getUser, canonicalUsername, isAcceptedFriend, isAvailable, canPingOwner,
  isBlocked = () => false, notify, now = Date.now
}) {
  const outgoing = new Map();
  const incoming = new Map();
  let pruneAt = 0;
  return function ping(from, requested) {
    if (typeof requested !== 'string' || requested.length > 32) return false;
    const to = canonicalUsername(requested);
    if (!to || to === from) return false;
    const sender = getUser(from), recipient = getUser(to);
    if (!sender || !recipient || sender.isBot || recipient.isBot ||
        !isAcceptedFriend(from, to) || isBlocked(from, to) ||
        !canPingOwner(sender, recipient) || !isAvailable(recipient)) return false;

    const time = now();
    if (time >= pruneAt) {
      for (const map of [outgoing, incoming]) {
        for (const [key, expires] of map) if (expires <= time) map.delete(key);
      }
      pruneAt = time + COOLDOWN_MS;
    }
    if ((outgoing.get(sender.id) ?? -Infinity) > time ||
        (incoming.get(recipient.id) ?? -Infinity) > time ||
        outgoing.size >= MAX_COOLDOWNS || incoming.size >= MAX_COOLDOWNS) return false;

    outgoing.set(sender.id, time + COOLDOWN_MS);
    incoming.set(recipient.id, time + COOLDOWN_MS);
    notify(to, {type:'profile_ping', from});
    return true;
  };
}

module.exports = {createProfilePings};
