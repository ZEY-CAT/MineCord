'use strict';

const maxPings = 5;
const reserved = new Set(['everyone', 'here', 'all']);

function mentionedUsers(text, { sender, resolve, canNotify }) {
  const seen = new Set();
  const recipients = new Set();
  // Avoid matching email addresses, @@escaped names, or a prefix of a
  // longer handle. Resolve real account usernames, never display names.
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_.@-])@([a-z0-9_-]{3,24})(?![\p{L}\p{N}_@-])/giu)) {
    const handle = match[1].toLowerCase();
    if (reserved.has(handle) || seen.has(handle)) continue;
    seen.add(handle);
    const user = resolve(handle);
    if (!user || user === sender || !canNotify(user)) continue;
    recipients.add(user);
    if (recipients.size >= maxPings) break;
  }
  return recipients;
}

module.exports = { mentionedUsers };
