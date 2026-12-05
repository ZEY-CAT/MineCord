'use strict';
(() => {
  const officialIcons = Object.freeze({
    'minecord-official': '/icons/minecord-icon.svg?v=white-cube-v1',
    'minecord-nitro': '/icons/minecord-nitro.svg'
  });

  function iconSource(server) {
    if (Object.hasOwn(officialIcons, server?.id)) return officialIcons[server.id];
    if (typeof server?.icon !== 'string' || server.icon.length > 500) return '';
    try {
      const url = new URL(server.icon);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  function canDelete(server, username) {
    return Boolean(username && server?.id && server.owner === username && !Object.hasOwn(officialIcons, server.id));
  }

  function initials(name) {
    return (String(name || '').trim().split(/\s+/u).filter(Boolean).slice(0, 2)
      .map(part => [...part][0]).join('').toUpperCase() || 'MC').slice(0, 4);
  }

  if (typeof module === 'object' && module.exports) module.exports = { iconSource, initials, canDelete };
  if (typeof window === 'object') window.MineCordServerNavigation = Object.freeze({ iconSource, initials, canDelete });
})();
