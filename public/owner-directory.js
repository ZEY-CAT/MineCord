(() => {
  'use strict';

  const safeText = value => typeof value === 'string' ? value.trim().slice(0, 96) : '';
  const fold = value => safeText(value).normalize('NFKC').toLowerCase();
  function directoryRows(entries) {
    return (Array.isArray(entries) ? entries : []).flatMap(entry => {
      const username = safeText(entry?.username);
      return username ? [{
        username,
        displayName: safeText(entry.displayName) || username,
        role: safeText(entry.roleLabel) || 'Member',
        title: safeText(entry.title)
      }] : [];
    });
  }

  function searchRows(rows, query) {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    const index = row => fold(row.username) + ' ' + fold(row.displayName);
    return rows.filter(row => terms.every(term => index(row).includes(term)));
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { directoryRows, searchRows };
  if (typeof document === 'undefined' || document.getElementById('minecordOwnerDirectory')) return;
  const mount = document.querySelector('#settingsPanelAccount .settingsAccountLayout');
  const settings = document.getElementById('settingsModal');
  if (!mount || !settings) return;

  const account = () => typeof me !== 'undefined' && me?.role === 'app_owner' ? me?.id || null : null;
  const card = document.createElement('details');
  card.id = 'minecordOwnerDirectory';
  card.className = 'settingsGroup mcOwnerDirectory';
  card.hidden = true;
  card.innerHTML = `
    <summary>App Owner: member directory</summary>
    <p class="muted">Look up MineCord accounts by username or display name. Results show only public profile names, titles, and account roles.</p>
    <form role="search">
      <label for="minecordOwnerDirectoryQuery">Search accounts</label>
      <input id="minecordOwnerDirectoryQuery" type="search" maxlength="96" autocomplete="off" placeholder="Username or display name">
    </form>
    <p data-directory-status role="status"></p>
    <ul aria-label="Matching members" data-directory-list></ul>
    <nav aria-label="Member directory pages" data-directory-pages hidden>
      <button type="button" data-directory-previous>Previous</button>
      <span data-directory-page></span>
      <button type="button" data-directory-next>Next</button>
    </nav>`;
  mount.append(card);

  const shortcuts = [
    { anchor: 'tipsNav', id: 'ownerMembersNav', mobile: false },
    { anchor: 'drawerTipsNav', id: 'drawerOwnerMembersNav', mobile: true }
  ].flatMap(({ anchor, id, mobile }) => {
    const host = document.getElementById(anchor);
    if (!host) return [];
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'navItem mcOwnerMembersNav';
    button.hidden = true;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', settings.id);
    button.innerHTML = '<svg class="uiIcon" aria-hidden="true"><use href="#icon-users"></use></svg><span>Members</span>';
    button.addEventListener('click', () => {
      if (!account()) return;
      if (mobile && typeof window.closeDrawer === 'function') window.closeDrawer('side');
      document.getElementById('profileBtn')?.click();
      const section = document.getElementById('settingsCategory');
      if (section) {
        section.value = 'account';
        section.dispatchEvent(new Event('change'));
      }
      card.open = true;
      requestAnimationFrame(() => {
        card.scrollIntoView({ block: 'nearest' });
        query.focus({ preventScroll: true });
      });
    });
    host.after(button);
    return [button];
  });

  const form = card.querySelector('form');
  const query = card.querySelector('input');
  const status = card.querySelector('[data-directory-status]');
  const list = card.querySelector('[data-directory-list]');
  const pages = card.querySelector('[data-directory-pages]');
  const page = card.querySelector('[data-directory-page]');
  const previous = card.querySelector('[data-directory-previous]');
  const next = card.querySelector('[data-directory-next]');
  const pageSize = 25;
  let data = null;
  let request = null;
  let actor = null;
  let offset = 0;

  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function reset() {
    request?.abort();
    request = null;
    data = null;
    actor = null;
    offset = 0;
    query.value = '';
    status.textContent = '';
    list.replaceChildren();
    pages.hidden = true;
  }

  function render() {
    if (!data || account() !== actor || !card.open || settings.classList.contains('hidden')) return;
    const matching = searchRows(data, query.value);
    const totalPages = Math.max(1, Math.ceil(matching.length / pageSize));
    offset = Math.min(offset, totalPages - 1);
    status.textContent = matching.length ? matching.length + (matching.length === 1 ? ' account found.' : ' accounts found.') :
      (query.value.trim() ? 'No accounts match that search.' : 'No accounts to show.');
    list.replaceChildren(...matching.slice(offset * pageSize, (offset + 1) * pageSize).map(row => {
      const item = document.createElement('li');
      const name = text('strong', row.displayName);
      const metadata = text('span', '@' + row.username + ' · ' + row.role, 'muted');
      const details = document.createElement('div');
      details.append(name, metadata);
      if (row.title) details.append(text('span', row.title, 'mcOwnerDirectoryTitle'));
      const initials = text('span', [...row.displayName].slice(0, 2).join('').toUpperCase(), 'mcOwnerDirectoryAvatar');
      initials.setAttribute('aria-hidden', 'true');
      item.append(initials, details);
      return item;
    }));
    pages.hidden = totalPages < 2;
    page.textContent = 'Page ' + (offset + 1) + ' of ' + totalPages;
    previous.disabled = offset === 0;
    next.disabled = offset + 1 >= totalPages;
  }

  async function load() {
    reset();
    const requestedAs = account();
    if (!requestedAs || !card.open || settings.classList.contains('hidden')) return;
    actor = requestedAs;
    const controller = new AbortController();
    request = controller;
    status.textContent = 'Loading accounts…';
    try {
      const response = await fetch('/api/admin/users?view=directory', {
        cache: 'no-store', credentials: 'same-origin', signal: controller.signal
      });
      if (!response.ok) throw new Error('Unavailable');
      const result = await response.json();
      if (controller.signal.aborted || request !== controller || actor !== account() ||
          !card.open || settings.classList.contains('hidden')) return;
      data = directoryRows(result.users);
      render();
    } catch {
      if (request === controller && !controller.signal.aborted && actor === account() &&
          card.open && !settings.classList.contains('hidden')) {
        status.textContent = 'Could not load the directory. Close and reopen this panel to retry.';
      }
    }
  }

  function sync() {
    const active = account();
    card.hidden = !active;
    for (const shortcut of shortcuts) shortcut.hidden = !active;
    if (!active || (actor && actor !== active) || settings.classList.contains('hidden')) {
      card.open = false;
      reset();
    }
  }

  card.addEventListener('toggle', () => card.open ? void load() : reset());
  form.addEventListener('submit', event => event.preventDefault());
  query.addEventListener('input', () => { offset = 0; render(); });
  previous.addEventListener('click', () => { if (offset > 0) offset--; render(); });
  next.addEventListener('click', () => { offset++; render(); });
  new MutationObserver(sync).observe(settings, { attributeFilter: ['class', 'hidden'] });
  const original = window.handle;
  if (typeof original === 'function') window.handle = function (message) {
    const result = original.apply(this, arguments);
    if (message?.type === 'ready' || message?.type === 'profile') sync();
    return result;
  };
  sync();
})();
