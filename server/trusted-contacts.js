const fs = require('node:fs');
const path = require('node:path');
const HANDLE = /^[a-z0-9_\-]{3,24}$/i;
const HEX = /^#[0-9a-f]{6}$/i;
const MAX_BYTES = 64 * 1024;
const MAX_CONTACTS = 150;

function parseContacts(config) {
  if (!Array.isArray(config?.contacts) || config.contacts.length > MAX_CONTACTS) throw new Error('Invalid contacts.');
  const result = new Map();
  for (const contact of config.contacts) {
    const name = typeof contact?.username === 'string' ? contact.username.trim().toLowerCase() : '';
    if (!HANDLE.test(name) || result.has(name)) throw new Error('Invalid or duplicate username.');
    if (contact.color !== undefined && !HEX.test(contact.color)) throw new Error('Invalid hex color.');
    result.set(name, { color: contact.color?.toUpperCase() || null, canPickColor: contact.canPickColor !== false });
  }
  return result;
}

function trustedContacts({ data, ownerId, filename = process.env.MINECORD_TRUSTED_CONTACTS_FILE,
  blockedRoots = [path.resolve(__dirname, '..')], now = Date.now, notify, hasNitro = () => false }) {
  let listings = new Map(), checkedUntil = 0;
  const pingAt = new Map();
  let nitroAllowed = false, ownerLastPing = -Infinity;
  const owner = () => Object.values(data.users).find(user => user.id === ownerId);
  function load() {
    const time = now();
    if (time < checkedUntil) return listings;
    checkedUntil = time + 3000;
    listings = new Map(); // Fail closed on missing, malformed, or inaccessible files.
    nitroAllowed = false;
    let fd;
    try {
      if (!filename || !path.isAbsolute(filename) || !ownerId) return listings;
      const file = fs.realpathSync(filename);
      for (const root of blockedRoots) {
        if (!root) continue;
        const rel = path.relative(fs.realpathSync(root), file);
        if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) return listings;
      }
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_BYTES) return listings;
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length > MAX_BYTES) return listings;
      const config = JSON.parse(buffer.toString('utf8', 0, length).replace(/^\uFEFF/, ''));
      listings = parseContacts(config);
      nitroAllowed = config.allowNitroPings === true;
    } catch { /* Unconfigured grants never authorize an account or reveal a path. */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
    return listings;
  }
  function entry(user) {
    if (!user || user.isBot || user.id === ownerId) return null;
    return load().get(user.username.toLowerCase()) || null;
  }
  function canDM(left, right) {
    const a = Object.hasOwn(data.users,left) && data.users[left];
    const b = Object.hasOwn(data.users,right) && data.users[right];
    return Boolean(a && b && (a.id === ownerId && entry(b) || b.id === ownerId && entry(a)));
  }
  function nameColor(user) {
    const contact = entry(user);
    if (!contact) return null;
    const choice = contact.canPickColor && data.trustedContactColors?.[user.id];
    return typeof choice === 'string' && HEX.test(choice) ? choice : contact.color;
  }
  function nitroPingsEnabled() { load(); return nitroAllowed; }
  function ping(sender, server, text) {
    const admin = owner();
    if (!admin || !sender || sender.isBot || sender.id === ownerId || !server?.members?.includes(admin.username)) return;
    if (!entry(sender) && !(nitroPingsEnabled() && hasNitro(sender.id))) return;
    const handle = admin.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp('(^|[^a-z0-9_@-])@' + handle + '(?![a-z0-9_\\-])', 'i').test(text)) return;
    const time = now();
    if (time - ownerLastPing < 10000) return;
    if (pingAt.has(sender.id) && time - pingAt.get(sender.id) < 60000) return;
    if (pingAt.size >= MAX_CONTACTS) {
      for (const [id, at] of pingAt) if (time - at >= 60000) pingAt.delete(id);
    }
    if (pingAt.size >= MAX_CONTACTS) return;
    ownerLastPing = time;
    pingAt.set(sender.id, time);
    notify(admin.username, { type: 'trusted_owner_ping', from: sender.username, serverName: server.name });
  }
  return { canDM, entry, nameColor, ping, nitroPingsEnabled };
}

function mountTrustedContacts(app, { contacts, data, requireAuth, originAllowed, needsOnboarding, save, onColor }) {
  const route = '/api/profile/trusted-color';
  app.get(route, requireAuth, (req, res) => {
    const item = contacts.entry(req.minecordUser);
    res.set('Cache-Control', 'no-store').json({ available: Boolean(item?.canPickColor), color: contacts.nameColor(req.minecordUser) });
  });
  app.post(route, requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    const user = req.minecordUser;
    if (!contacts.entry(user)?.canPickColor || needsOnboarding(user)) return res.status(403).json({ error: 'This account cannot choose a color.' });
    const color = req.body?.color;
    if (color !== null && (typeof color !== 'string' || !HEX.test(color))) return res.status(400).json({ error: 'Enter a six-digit hex color.' });
    const before = data.trustedContactColors;
    data.trustedContactColors = { ...before };
    if (color === null) delete data.trustedContactColors[user.id];
    else data.trustedContactColors[user.id] = color.toUpperCase();
    try { save(); } catch (error) { data.trustedContactColors = before; throw error; }
    onColor?.(user);
    res.set('Cache-Control', 'no-store').json({ color: contacts.nameColor(user) });
  });
}

module.exports = { parseContacts, trustedContacts, mountTrustedContacts };
