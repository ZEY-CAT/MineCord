const fs = require('node:fs');
const path = require('node:path');
const HANDLE = /^[a-z0-9_-]{3,24}$/i;
const MAX_BYTES = 16 * 1024;

function parseFreeNitro(config) {
  if (!Array.isArray(config?.usernames) || config.usernames.length > 150) throw new Error('Invalid free Nitro list.');
  const names = new Set();
  for (const entry of config.usernames) {
    const name = typeof entry === 'string' ? entry.trim().toLowerCase() : '';
    if (!HANDLE.test(name) || names.has(name)) throw new Error('Invalid or duplicate username.');
    names.add(name);
  }
  return names;
}

function freeNitro({ filename = process.env.MINECORD_NITRO_FREE_FILE, blockedRoots = [path.resolve(__dirname, '..')], now = Date.now } = {}) {
  let names = new Set(), checkedUntil = -Infinity;
  function reload() {
    const time = now();
    if (time < checkedUntil) return;
    checkedUntil = time + 3000;
    names = new Set();
    let fd;
    try {
      if (!filename || !path.isAbsolute(filename)) return;
      const file = fs.realpathSync(filename);
      for (const root of blockedRoots) {
        const rel = path.relative(fs.realpathSync(root), file);
        if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) return;
      }
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0) | (fs.constants.O_NOFOLLOW || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_BYTES) return;
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length > MAX_BYTES) return;
      names = parseFreeNitro(JSON.parse(bytes.toString('utf8', 0, length).replace(/^\uFEFF/, '')));
    } catch { /* Missing or invalid config never grants membership. */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  return user => {
    if (!user || user.isBot || typeof user.username !== 'string') return false;
    reload();
    return names.has(user.username.toLowerCase());
  };
}

module.exports = { parseFreeNitro, freeNitro };
