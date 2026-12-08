(() => {
  'use strict';

  const normalize = value => String(value ?? '').toLowerCase().trim();
  const shorten = value => String(value || '').replace(/\s+/g, ' ').slice(0, 180);
  const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
  const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;
  const conversations = model => [
    ...[...new Set([...(model.peers || []), ...(model.friends || [])])]
      .filter(name => typeof name === 'string' && name && name !== model.me?.username)
      .map(id => ({ kind: 'dm', id, label: own(model.people, id)?.displayName || id,
        detail: '@' + id, unread: count(own(model.unread, id)), latest: own(model.latest, id) })),
    ...(model.groups || []).map(group => ({ kind: 'group', id: group.id, label: group.name,
      detail: 'Group chat', unread: count(own(model.groupUnread, group.id)),
      latest: own(model.groupLatest, group.id) }))
  ];

  function search(model, query) {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const rows = conversations(model);
    for (const server of model.servers || []) {
      // Opening a voice channel can start a call. Quick search never does that.
      const channels = (server.channels || []).filter(channel => channel.type === 'text');
      if (!channels.length) continue;
      rows.push({ kind: 'server', id: server.id, label: server.name, detail: 'Server' });
      for (const channel of channels) {
        rows.push({ kind: 'channel', id: channel.id, serverId: server.id, label: '#' + channel.name,
          detail: server.name });
      }
    }
    const phrase = terms.join(' ');
    return rows.map((row, order) => {
      if (!terms.length) return { ...row, rank: 0, order };
      const name = normalize(row.label);
      const words = name + ' ' + normalize(row.detail);
      if (terms.every(term => words.includes(term))) {
        return { ...row, rank: name.startsWith(phrase) ? 0 : 1, order };
      }
      const latest = row.latest?.text;
      if (latest == null) return null;
      const text = words + ' ' + normalize(latest);
      return terms.every(term => text.includes(term))
        ? { ...row, rank: 2, order, detail: shorten(latest) }
        : null;
    }).filter(Boolean).sort((a, b) => a.rank - b.rank || b.unread - a.unread || a.order - b.order).slice(0, 30);
  }

  const unreadConversations = model => conversations(model).filter(row => row.unread);

  function sortInbox(rows) {
    return rows.map(row => ({ row, at: new Date(row.latest?.at || row.latest?.time || 0).valueOf() || 0 }))
      .sort((a, b) => b.at - a.at).map(entry => entry.row);
  }

  const inbox = model => sortInbox(unreadConversations(model));

  if (typeof module !== 'undefined' && module.exports) module.exports = { search, inbox };
  if (typeof document === 'undefined') return;
  const root = document.getElementById('appInboxSearch');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = 'true';
  root.classList.add('mcQuickTools');

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function button(className, text) {
    const node = element('button', className, text);
    node.type = 'button';
    return node;
  }
  const searchButton = button('mcQuickTrigger mcQuickSearchTrigger');
  searchButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></svg><span>Search MineCord</span>';
  searchButton.setAttribute('aria-label', 'Search MineCord');
  searchButton.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
  const inboxButton = button('mcQuickTrigger');
  inboxButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 5h14l3 9v5H2v-5l3-9zM2 14h6l2 2h4l2-2h6"/></svg>';
  inboxButton.title = 'Inbox';
  const badge = element('span', 'mcQuickBadge');
  badge.setAttribute('aria-hidden', 'true');
  inboxButton.append(badge);
  root.append(searchButton, inboxButton);

  function dialog(id, title, trigger) {
    const node = element('dialog', 'mcQuickDialog');
    node.id = id;
    node.setAttribute('aria-labelledby', id + 'Title');
    const heading = element('h2', '', title);
    heading.id = id + 'Title';
    const head = element('header', 'mcQuickHead');
    const close = button('mcQuickClose', '×');
    close.setAttribute('aria-label', 'Close ' + title);
    close.addEventListener('click', () => node.close());
    head.append(heading, close);
    node.append(head);
    document.body.append(node);
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', id);
    node.addEventListener('click', event => { if (event.target === node) {
      const r = node.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) node.close();
    } });
    node.addEventListener('close', () => { if (!searchDialog.open && !inboxDialog.open) trigger.focus(); });
    return node;
  }

  const searchDialog = dialog('mcQuickSearch', 'Search MineCord', searchButton);
  const inboxDialog = dialog('mcQuickInbox', 'Inbox', inboxButton);
  const input = element('input', 'mcQuickQuery');
  input.type = 'search';
  input.autocomplete = 'off';
  input.maxLength = 120;
  input.placeholder = 'People, channels, and recent conversations';
  input.setAttribute('aria-label', 'Search MineCord');
  const status = element('p', 'mcQuickNote');
  status.setAttribute('role', 'status');
  const results = element('div', 'mcQuickResults');
  searchDialog.append(input, status, results);

  const inboxList = element('div', 'mcQuickResults');
  const callsList = element('div', 'mcQuickResults');
  callsList.setAttribute('aria-live', 'polite');
  inboxDialog.append(inboxList, element('h3', 'mcQuickSubhead', 'Missed calls'), callsList);
  let account = null;
  let callRequest = null;
  // Session-local and only from server-authenticated mention markers.
  const mentionScopes = new Map();

  function channelRowFor(scope, model) {
    if (typeof scope !== 'string') return null;
    const separator = scope.indexOf(':');
    if (separator < 1) return null;
    const server = model.servers.find(item => item.id === scope.slice(0, separator));
    const channel = server?.channels?.find(item => item.id === scope.slice(separator + 1) && item.type === 'text');
    return channel ? { kind: 'channel', id: channel.id, serverId: server.id,
      label: 'Mention in #' + channel.name, detail: server.name } : null;
  }

  function activeScope() {
    if (typeof currentServer === 'undefined' || typeof currentChannel === 'undefined' ||
        (typeof currentDM !== 'undefined' && currentDM) ||
        (typeof currentGroupDm !== 'undefined' && currentGroupDm) ||
        currentChannel?.type !== 'text') return null;
    if (document.getElementById('messages')?.hidden) return null;
    return currentServer ? currentServer.id + ':' + currentChannel.id : null;
  }

  function recordMention(message) {
    if (!account || message?.type !== 'message' || message.mentioned !== true) return;
    const scope = message.scope;
    if (!channelRowFor(scope, snapshot())) return;
    if (scope === activeScope() && document.visibilityState === 'visible' && document.hasFocus()) return;
    const last = mentionScopes.get(scope);
    if (last === message.item?.id) return;
    mentionScopes.delete(scope);
    mentionScopes.set(scope, message.item?.id);
    if (mentionScopes.size > 50) mentionScopes.delete(mentionScopes.keys().next().value);
    refresh();
  }

  function snapshot() {
    return {
      me: typeof me === 'undefined' ? null : me,
      peers: typeof dmPeers === 'undefined' ? [] : dmPeers,
      friends: typeof friendsList === 'undefined' ? [] : friendsList,
      people: typeof memberDirectory === 'undefined' ? {} : memberDirectory,
      unread: typeof unread === 'undefined' ? {} : unread,
      latest: typeof dmLastMessages === 'undefined' ? {} : dmLastMessages,
      groups: typeof groupDms === 'undefined' ? [] : groupDms,
      groupUnread: typeof groupUnread === 'undefined' ? {} : groupUnread,
      groupLatest: typeof groupLastMessages === 'undefined' ? {} : groupLastMessages,
      servers: typeof servers === 'undefined' ? [] : servers,
      invites: typeof pendingInvites === 'undefined' ? [] : pendingInvites
    };
  }

  function activate(row, source) {
    const latest = snapshot();
    if (!latest.me || account !== (latest.me.id || latest.me.username)) return;
    if (row.kind === 'dm' || row.kind === 'group') {
      if (!conversations(latest).some(item => item.kind === row.kind && item.id === row.id)) return;
      if (row.kind === 'dm') window.openDM?.(row.id);
      else window.openGroupDM?.(row.id);
    } else {
      const server = latest.servers.find(item => item.id === (row.serverId || row.id));
      if (!server?.channels?.some(channel => channel.type === 'text' &&
        (row.kind === 'server' || row.id === channel.id))) return;
      window.selectServer?.(server.id);
      if (row.kind === 'channel' && (typeof currentChannel === 'undefined' || currentChannel?.id !== row.id)) {
        window.selectChannel?.(row.id);
      }
    }
    if (row.kind === 'channel') mentionScopes.delete(row.serverId + ':' + row.id);
    source.close();
    refresh();
  }

  function rowButton(row, source, detail = row.detail) {
    const node = button('mcQuickRow');
    node.dataset.rowKey = row.kind + ':' + (row.serverId || '') + ':' + row.id;
    const copy = element('span', 'mcQuickCopy');
    copy.append(element('strong', '', row.label), element('small', '', detail));
    node.append(copy);
    if (row.unread) node.append(element('span', 'mcQuickChip', row.unread + ' unread'));
    node.addEventListener('click', () => activate(row, source));
    return node;
  }

  function renderSearch(model = snapshot()) {
    const rows = search(model, input.value);
    status.textContent = !input.value.trim() ? 'Jump to your chats or text channels.' :
      (rows.length ? rows.length + (rows.length === 1 ? ' result shown' : ' results shown') : 'No matching chats or text channels.');
    results.replaceChildren(...rows.map(row => rowButton(row, searchDialog)));
  }
  function renderInbox(model = snapshot(), unreadRows = unreadConversations(model)) {
    const focused = document.activeElement?.dataset.rowKey;
    const notifications = sortInbox(unreadRows);
    const rows = [...[...mentionScopes.keys()].reverse().map(scope => channelRowFor(scope, model)).filter(Boolean),
      ...notifications].map(row => rowButton(row, inboxDialog, row.detail));
    for (const invite of model.invites || []) {
      const item = element('div', 'mcQuickInvite');
      const copy = element('span', 'mcQuickCopy');
      copy.append(element('strong', '', invite.serverName || 'Server invitation'),
        element('small', '', 'Invitation from ' + (invite.from || 'a friend')));
      item.append(copy);
      for (const action of ['Accept', 'Decline']) {
        const control = button('mcQuickInviteAction', action);
        control.dataset.rowKey = 'invite:' + invite.code + ':' + action;
        control.setAttribute('aria-label', action + ' invitation to ' + (invite.serverName || 'server'));
        control.addEventListener('click', () => {
          const attribute = action === 'Accept' ? 'data-invite-accept' : 'data-invite-decline';
          const existing = Array.from(document.querySelectorAll('#pendingInviteList [' + attribute + ']'))
            .find(button => button.getAttribute(attribute) === invite.code);
          if (existing) existing.click();
          refresh();
        });
        item.append(control);
      }
      rows.push(item);
    }
    if (!rows.length) rows.push(element('p', 'mcQuickNote', 'No unread chats, mentions, or pending server invitations.'));
    inboxList.replaceChildren(...rows);
    if (focused) (Array.from(inboxList.querySelectorAll('[data-row-key]')).find(node => node.dataset.rowKey === focused) ||
      inboxDialog.querySelector('.mcQuickClose')).focus();
  }

  async function loadCalls() {
    callRequest?.abort();
    const requested = account;
    const controller = new AbortController();
    callRequest = controller;
    callsList.replaceChildren(element('p', 'mcQuickNote', 'Loading missed calls…'));
    try {
      const response = await fetch('/api/calls/missed', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Unavailable');
      const { calls } = await response.json();
      if (controller.signal.aborted || account !== requested || !inboxDialog.open) return;
      callsList.replaceChildren(...(calls || []).slice(0, 25).map(call => {
        const item = element('div', 'mcQuickCall');
        const date = new Date(call.at);
        item.append(element('strong', '', call.from),
          element('small', '', (call.mediaType === 'video' ? 'Video' : 'Voice') +
            ' call' + (Number.isNaN(date.valueOf()) ? '' : ' · ' + date.toLocaleString())));
        return item;
      }));
      if (!callsList.childElementCount) callsList.append(element('p', 'mcQuickNote', 'No missed calls.'));
    } catch {
      if (!controller.signal.aborted && account === requested && inboxDialog.open) {
        callsList.replaceChildren(element('p', 'mcQuickNote', 'Missed calls could not be loaded.'));
      }
    }
  }

  function refresh() {
    const model = snapshot();
    const next = model.me?.id || model.me?.username || null;
    if (next !== account) {
      account = next;
      mentionScopes.clear();
      callRequest?.abort();
      input.value = '';
      results.replaceChildren();
      inboxList.replaceChildren();
      callsList.replaceChildren();
      if (searchDialog.open) searchDialog.close();
      if (inboxDialog.open) inboxDialog.close();
    }
    root.hidden = !account;
    for (const scope of mentionScopes.keys()) {
      if (!channelRowFor(scope, model)) mentionScopes.delete(scope);
    }
    const unreadRows = account ? unreadConversations(model) : [];
    const total = account ? unreadRows.length + (model.invites || []).length + mentionScopes.size : 0;
    badge.hidden = !total;
    badge.textContent = total > 99 ? '99+' : String(total);
    inboxButton.setAttribute('aria-label', total ? 'Inbox, ' + total + ' items need attention' : 'Inbox');
    if (inboxDialog.open) renderInbox(model, unreadRows);
    if (searchDialog.open) {
      const focused = document.activeElement?.dataset.rowKey;
      renderSearch(model);
      if (focused) (Array.from(results.children).find(node => node.dataset.rowKey === focused) || input).focus();
    }
  }

  searchButton.addEventListener('click', () => {
    if (!account || searchDialog.open || inboxDialog.open) return;
    input.value = '';
    renderSearch();
    searchDialog.showModal();
    input.focus();
  });
  inboxButton.addEventListener('click', () => {
    if (!account || inboxDialog.open || searchDialog.open) return;
    renderInbox();
    inboxDialog.showModal();
    void loadCalls();
  });
  inboxDialog.addEventListener('close', () => {
    callRequest?.abort();
    callsList.replaceChildren();
  });
  input.addEventListener('input', () => renderSearch());
  searchDialog.addEventListener('keydown', event => {
    if (event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const rows = Array.from(results.children);
    if (!rows.length) return;
    const index = rows.indexOf(document.activeElement);
    if (event.key === 'Enter') {
      if (document.activeElement !== input) return;
      event.preventDefault();
      rows[0].click();
    } else if (index >= 0 || document.activeElement === input) {
      event.preventDefault();
      if (event.key === 'ArrowDown') rows[Math.min(rows.length - 1, index + 1)].focus();
      else if (index > 0) rows[index - 1].focus();
      else input.focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (!account || root.getClientRects().length === 0 || event.defaultPrevented || event.isComposing ||
      event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' ||
      document.querySelector('dialog[open], .modal:not(.hidden)')) return;
    event.preventDefault();
    searchButton.click();
  });

  const signals = new Set(['ready', 'dm', 'dm_unread', 'dm_history', 'group_dm_created', 'group_dm_updated',
    'group_dm_left', 'group_dm_message', 'group_dm_unread', 'friend_status', 'friend_invite',
    'friend_invite_declined', 'server_created', 'server_joined', 'server_removed', 'server_updated',
    'channel_created', 'channel_deleted']);
  function post(name, predicate) {
    const fn = window[name];
    if (typeof fn !== 'function') return;
    window[name] = function (...args) {
      const result = fn.apply(this, args);
      if (!predicate || predicate(...args)) refresh();
      return result;
    };
  }
  post('handle', message => {
    recordMention(message);
    return signals.has(message?.type);
  });
  post('selectChannel', () => {
    const scope = activeScope();
    if (scope) mentionScopes.delete(scope);
    return true;
  });
  for (const method of ['openDM', 'openGroupDM', 'renderPendingInvites']) post(method);
  refresh();
})();
