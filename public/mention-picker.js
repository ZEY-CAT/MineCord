'use strict';

(function () {
  const reserved = new Set(['all', 'everyone', 'here']);
  const eligible = /^[a-z0-9_-]{3,24}$/i;
  function mentionAt(value, caret) {
    if (!Number.isInteger(caret)) return null;
    const match = /(^|[^\p{L}\p{N}_.@-])@([a-z0-9_-]{0,24})$/iu.exec(value.slice(0, caret));
    if (!match) return null;
    const start = caret - match[2].length - 1;
    const suffix = /^[a-z0-9_-]*/i.exec(value.slice(caret))[0];
    const end = caret + suffix.length;
    if (end - start > 25 || /^[\p{L}\p{N}@]/u.test(value.slice(end))) return null;
    return { start, end, query: match[2].toLowerCase() };
  }

  function matches(members, profiles, self, query) {
    const seen = new Set();
    return members.flatMap(username => {
      if (typeof username !== 'string' || !eligible.test(username)) return [];
      const handle = username.toLowerCase();
      if (handle === self?.toLowerCase() || reserved.has(handle) || seen.has(handle)) return [];
      seen.add(handle);
      const display = Object.hasOwn(profiles, username) && typeof profiles[username]?.displayName === 'string'
        ? profiles[username].displayName : username;
      if (!handle.includes(query) && !display.toLowerCase().includes(query)) return [];
      return [{ username, display, prefix: handle.startsWith(query) }];
    }).sort((a, b) => Number(b.prefix) - Number(a.prefix) || a.display.localeCompare(b.display));
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { mentionAt, matches };
  if (typeof document === 'undefined') return;
  const input = document.getElementById('messageInput');
  const form = document.getElementById('composer');
  if (!input || !form || document.getElementById('mcMentionPicker')) return;
  const list = document.createElement('div');
  list.id = 'mcMentionPicker';
  list.className = 'mcMentionPicker';
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Matching server members');
  form.prepend(list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let candidates = [], cursor = -1, openFor = null;
  function channelKey() {
    return me?.id && currentServer?.id && currentChannel?.type === 'text' && !currentDM && !currentGroupDm && !form.hidden
      ? JSON.stringify([me.id, currentServer.id, currentChannel.id]) : null;
  }
  function close() {
    if (list.hidden) return;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren();
    candidates = [];
    cursor = -1;
    openFor = null;
  }
  function choose(index) {
    const selection = candidates[index];
    const at = input.selectionStart === input.selectionEnd && mentionAt(input.value, input.selectionStart);
    if (!selection || !at || openFor !== channelKey()) return close();
    const space = /^\s/u.test(input.value.slice(at.end)) ? '' : ' ';
    input.setRangeText('@' + selection.username + space, at.start, at.end, 'end');
    close();
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function update() {
    const key = channelKey();
    if (!key || document.activeElement !== input) return close();
    const token = input.selectionStart === input.selectionEnd && mentionAt(input.value, input.selectionStart);
    if (!token) return close();
    const members = Array.isArray(currentServer.members) ? currentServer.members : [];
    const profiles = typeof serverMemberProfiles === 'object' && serverMemberProfiles ? serverMemberProfiles : {};
    candidates = matches(members, profiles, me.username, token.query);
    if (!candidates.length) return close();
    const fragment = document.createDocumentFragment();
    candidates.forEach(({ username, display }, index) => {
      const row = document.createElement('div');
      row.id = 'mcMentionOption-' + index;
      row.dataset.optionIndex = String(index);
      row.className = 'mcMentionOption';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      const name = document.createElement('span');
      name.textContent = display;
      const handle = document.createElement('span');
      handle.className = 'muted';
      handle.textContent = '@' + username;
      row.append(name, handle);
      fragment.append(row);
    });
    list.replaceChildren(fragment);
    list.scrollTop = 0;
    list.hidden = false;
    cursor = -1;
    openFor = key;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
  }
  function highlight(index) {
    list.children[cursor]?.setAttribute('aria-selected', 'false');
    cursor = index;
    const row = list.children[index];
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    const top = row.offsetTop, bottom = top + row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  list.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.target.closest('[data-option-index]')) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const row = event.target.closest('[data-option-index]');
    if (row) choose(Number(row.dataset.optionIndex));
  });
  input.addEventListener('input', event => { if (!event.isComposing) update(); });
  input.addEventListener('compositionend', update);
  input.addEventListener('click', update);
  let blurTimer;
  input.addEventListener('blur', () => { blurTimer = setTimeout(close, 130); });
  input.addEventListener('focus', () => clearTimeout(blurTimer));
  input.addEventListener('keydown', event => {
    if (list.hidden || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (openFor !== channelKey()) return close();
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowDown') highlight(Math.min(cursor + 1, candidates.length - 1));
    else if (event.key === 'ArrowUp') highlight(cursor < 0 ? candidates.length - 1 : Math.max(cursor - 1, 0));
    else if ((event.key === 'Enter' || event.key === 'Tab') && cursor >= 0) choose(cursor);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  form.addEventListener('submit', close, { capture: true });
  document.addEventListener('pointerdown', event => {
    if (event.target !== input && !list.contains(event.target)) close();
  }, { capture: true });
  const detectNavigation = () => { if (openFor && openFor !== channelKey()) close(); };
  const observer = new MutationObserver(detectNavigation);
  observer.observe(form, { attributes: true, attributeFilter: ['hidden'] });
  const title = document.getElementById('channelTitle');
  if (title) observer.observe(title, { subtree: true, childList: true, characterData: true });
})();
