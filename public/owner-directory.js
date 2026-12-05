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
        title: safeText(entry.title),
        roleKey: safeText(entry.role),
        banned: entry.banned === true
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
    <p class="muted">Look up MineCord accounts by username or display name. Use Manage on an account to edit its public profile or change its access.</p>
    <form role="search">
      <label for="minecordOwnerDirectoryQuery">Search accounts</label>
      <input id="minecordOwnerDirectoryQuery" type="search" maxlength="96" autocomplete="off" placeholder="Username or display name">
    </form>
    <p data-directory-status role="status"></p>
    <p data-directory-notice role="status"></p>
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
  const notice = card.querySelector('[data-directory-notice]');
  const pages = card.querySelector('[data-directory-pages]');
  const page = card.querySelector('[data-directory-page]');
  const previous = card.querySelector('[data-directory-previous]');
  const next = card.querySelector('[data-directory-next]');
  const pageSize = 25;
  let data = null;
  let request = null;
  let actor = null;
  let offset = 0;
  let editor = null;
  let writePending = false;

  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function reset() {
    editor = null;
    notice.textContent = '';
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

  function openEditor(row, host, button) {
    if (writePending) return;
    editor?.close();
    notice.textContent = '';
    const panel = document.createElement('form');
    panel.className = 'mcOwnerMemberEditor';
    panel.setAttribute('aria-label', 'Manage @' + row.username);
    // Static form content only. All member values are assigned via DOM properties.
    panel.innerHTML = `
      <fieldset>
        <legend>Public profile</legend>
        <label>Display name <input name="displayName" required maxlength="32" autocomplete="off"></label>
        <label>Profile picture
          <select name="avatarAction">
            <option value="keep">Keep current picture</option>
            <option value="replace">Set a new picture</option>
            <option value="remove">Remove picture</option>
          </select>
        </label>
        <label data-avatar-url hidden>HTTPS image URL <input name="avatar" type="url" maxlength="500" disabled></label>
        <button type="submit" data-action="profile">Save profile</button>
      </fieldset>
      <fieldset>
        <legend>MineCord access</legend>
        <button type="submit" data-action="role"></button>
        <label data-ban-reason>Ban reason <input name="reason" maxlength="200" autocomplete="off" placeholder="Shown to this member"></label>
        <button type="submit" data-action="ban"></button>
      </fieldset>
      <p data-editor-error role="alert"></p>
      <button type="button" data-close-editor>Close</button>`;
    const name = panel.elements.displayName;
    const avatarAction = panel.elements.avatarAction;
    const avatar = panel.elements.avatar;
    const reason = panel.elements.reason;
    const roleButton = panel.querySelector('[data-action="role"]');
    const banButton = panel.querySelector('[data-action="ban"]');
    const errorBox = panel.querySelector('[data-editor-error]');
    const isAdmin = row.roleKey === 'administrator';
    const edit = { close() {
      if (editor === edit) editor = null;
      panel.remove();
      button.setAttribute('aria-expanded', 'false');
    } };
    editor = edit;
    name.value = row.displayName;
    roleButton.textContent = isAdmin ? 'Remove app admin' : 'Make app admin';
    banButton.textContent = row.banned ? 'Unban from MineCord' : 'Ban from MineCord';
    panel.querySelector('[data-ban-reason]').hidden = row.banned;
    avatarAction.addEventListener('change', () => {
      const replace = avatarAction.value === 'replace';
      avatar.disabled = !replace;
      avatar.required = replace;
      panel.querySelector('[data-avatar-url]').hidden = !replace;
    });
    panel.querySelector('[data-close-editor]').addEventListener('click', () => {
      edit.close();
      button.focus();
    });
    // Role and ban buttons should not trigger the profile form's validation.
    roleButton.formNoValidate = true;
    banButton.formNoValidate = true;
    panel.addEventListener('submit', async event => {
      event.preventDefault();
      if (writePending || editor !== edit || account() !== actor) return;
      const action = event.submitter?.dataset.action;
      const userPath = '/api/admin/users/' + encodeURIComponent(row.username);
      const target = '@' + row.username;
      let path, method, body, done;
      errorBox.textContent = '';
      if (action === 'profile') {
        path = userPath + '/profile';
        method = 'PATCH';
        body = {};
        if (name.value.trim() !== row.displayName) body.displayName = name.value;
        if (avatarAction.value === 'replace') body.avatar = avatar.value.trim();
        if (avatarAction.value === 'remove') body.avatar = '';
        if (!Object.keys(body).length) {
          errorBox.textContent = 'No profile changes to save.';
          return;
        }
        done = 'Profile saved for ' + target + '.';
      } else if (action === 'role') {
        if (!window.confirm(isAdmin ? 'Remove app admin from ' + target + ' and set their role to Member?' :
          'Give ' + target + ' app-wide administrator permissions?')) return;
        path = userPath + '/role';
        method = 'POST';
        body = { role: isAdmin ? 'member' : 'administrator' };
        done = isAdmin ? 'Removed app admin from ' + target + '.' : target + ' is now an app admin.';
      } else if (action === 'ban') {
        if (!row.banned && reason.value.trim().length < 3) {
          errorBox.textContent = 'Enter a ban reason of at least 3 characters.';
          reason.focus();
          return;
        }
        if (!window.confirm(row.banned ? 'Restore MineCord access for ' + target + '?' :
          'Ban ' + target + ' from all of MineCord until you unban them? They will be signed out.')) return;
        path = '/api/admin/bans' + (row.banned ? '/' + encodeURIComponent(row.username) : '');
        method = row.banned ? 'DELETE' : 'POST';
        if (!row.banned) body = { username: row.username, permanent: true, reason: reason.value };
        done = row.banned ? 'Unbanned ' + target + '.' : 'Banned ' + target + ' from MineCord.';
      } else return;
      writePending = true;
      const selectedActor = actor;
      const fields = [...panel.querySelectorAll('fieldset, [data-close-editor]')];
      fields.forEach(field => { field.disabled = true; });
      try {
        const response = await fetch(path, {
          method, credentials: 'same-origin', cache: 'no-store',
          ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
        });
        const result = await response.json().catch(() => ({}));
        if (account() !== selectedActor || actor !== selectedActor || !data || !card.open ||
            settings.classList.contains('hidden')) return;
        if (!response.ok || (!result.user && result.ok !== true)) {
          if (editor === edit) errorBox.textContent = result.error || 'Could not save this change. Try again.';
          return;
        }
        if (result.user) {
          const [updated] = directoryRows([{ ...result.user, title: row.title, banned: row.banned }]);
          if (updated?.username === row.username) Object.assign(row, updated);
        } else {
          row.banned = !row.banned;
        }
        notice.textContent = done;
        render(row.username);
      } catch {
        if (editor === edit) errorBox.textContent = 'Could not verify the change. Reopen Members to check before retrying.';
      } finally {
        writePending = false;
        fields.forEach(field => { field.disabled = false; });
      }
    });
    button.setAttribute('aria-expanded', 'true');
    host.append(panel);
    name.focus();
  }

  function render(focusUsername) {
    if (!data || account() !== actor || !card.open || settings.classList.contains('hidden')) return;
    editor?.close();
    let nextFocus = null;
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
      if (row.banned) details.append(text('span', 'Banned', 'mcOwnerDirectoryBan'));
      item.append(initials, details);
      if (row.roleKey !== 'app_owner') {
        const manage = text('button', 'Manage', 'mcOwnerDirectoryManage');
        manage.type = 'button';
        manage.setAttribute('aria-label', 'Manage @' + row.username);
        manage.setAttribute('aria-expanded', 'false');
        manage.addEventListener('click', () => {
          if (manage.getAttribute('aria-expanded') === 'true') editor?.close();
          else openEditor(row, item, manage);
        });
        details.append(manage);
        if (focusUsername === row.username) nextFocus = manage;
      }
      return item;
    }));
    pages.hidden = totalPages < 2;
    page.textContent = 'Page ' + (offset + 1) + ' of ' + totalPages;
    previous.disabled = offset === 0;
    next.disabled = offset + 1 >= totalPages;
    if (focusUsername) (nextFocus || query).focus({ preventScroll: true });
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
