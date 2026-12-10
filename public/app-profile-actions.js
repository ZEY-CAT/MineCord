(() => {
  'use strict';

  const overlay = document.createElement('dialog');
  overlay.className = 'mc-profile-actions';
  overlay.setAttribute('aria-labelledby', 'mc-actions-title');
  document.body.append(overlay);

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function button(label, run, className) {
    const el = node('button', className, label);
    el.type = 'button';
    el.addEventListener('click', event => {
      event.stopPropagation();
      run(el);
    });
    return el;
  }

  let opener;
  const liveControls = new WeakSet();
  overlay.addEventListener('close', () => {
    if (!overlay.open && opener?.isConnected && document.activeElement === document.body) opener.focus({preventScroll: true});
  });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  overlay.addEventListener('click', event => {
    if (event.target === overlay) overlay.close();
  });

  function showDialog(anchor, title, details, actions) {
    const heading = node('h2', '', title);
    heading.id = 'mc-actions-title';
    const close = button('✕', () => overlay.close(), 'mc-actions-close');
    close.setAttribute('aria-label', 'Close');
    const header = node('header');
    header.append(heading, close);
    const section = node('section');
    section.append(header);
    if (details) section.append(details);
    for (const action of actions) {
      const control = button(action.label, () => {
        // Switching from action list to profile keeps the same dialog and opener.
        if (action.keepOpen) return action.run();
        overlay.close();
        if (opener?.isConnected) opener.focus({preventScroll: true});
        action.run();
      }, 'mc-actions-item');
      if (action.danger) control.classList.add('mc-actions-danger');
      section.append(control);
    }
    overlay.replaceChildren(section);
    opener = anchor;
    if (!overlay.open) overlay.showModal();
    (section.querySelector('.mc-actions-item') || close).focus();
    const rect = anchor.getBoundingClientRect();
    const width = overlay.offsetWidth;
    const height = overlay.offsetHeight;
    const gap = 8;
    overlay.style.left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap)) + 'px';
    overlay.style.top = Math.max(gap, Math.min(
      rect.bottom + gap + height <= window.innerHeight ? rect.bottom + gap : rect.top - height - gap,
      window.innerHeight - height - gap
    )) + 'px';
  }

  function waveAction(username) {
    return {label: 'Send pet wave', run: () => {
      if (!send({type: 'pet_wave', to: username})) showAlert('Reconnect before sending a pet wave.', 'Pet wave');
    }};
  }

  let pingToast, pingToastTimer;
  function showPingNotice(text) {
    if (!pingToast) {
      pingToast = node('div', 'mc-pet-wave-toast mc-profile-ping-toast');
      pingToast.setAttribute('role', 'status');
      document.body.append(pingToast);
    }
    pingToast.textContent = text;
    clearTimeout(pingToastTimer);
    pingToastTimer = setTimeout(() => { pingToast.textContent = ''; }, 4500);
  }
  function pingAction(username) {
    return {label: 'Ping', run: async () => {
      try {
        const response = await fetch('/api/profile/ping', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({to: username})
        });
        const result = await response.json();
        if (!response.ok || result.ok !== true) throw new Error('Ping unavailable.');
        showPingNotice('Ping sent to @' + username + '.');
      } catch {
        showPingNotice('Ping unavailable. Try again later.');
      }
    }};
  }

  function profile(anchor, row, username) {
    const name = row.querySelector('.shopDisplayName, .meta .name')?.textContent.trim() || username;
    const details = node('div', 'mc-actions-profile');
    const displayedAvatar = row.querySelector('.avatar img');
    if (displayedAvatar) {
      const avatar = displayedAvatar.cloneNode();
      avatar.removeAttribute('id');
      avatar.alt = '';
      details.append(avatar);
    } else {
      details.append(node('span', 'mc-actions-initial', name[0]?.toUpperCase() || '?'));
    }
    const meta = node('div');
    meta.append(node('p', '', '@' + username));
    const status = row.querySelector('.friendState, .activityLine')?.textContent.trim();
    if (status) meta.append(node('p', '', status));
    details.append(meta);
    const actions = username === me?.username ? [] : [{label: 'Message', run: () => openDM(username)}];
    if (username !== me?.username && friendsList.includes(username)) {
      if (online.includes(username)) actions.push(pingAction(username));
      actions.push(waveAction(username));
    }
    const report = window.minecordProfileReportAction?.(username, anchor);
    if (report) actions.push({label: 'Report user', danger: true, run: report});
    showDialog(anchor, name, details, actions);
  }

  function menuControl(row, label, open) {
    const control = button('⋯', open, 'mc-actions-trigger');
    control.setAttribute('aria-haspopup', 'dialog');
    liveControls.add(control);
    control.setAttribute('aria-label', label);
    row.addEventListener('contextmenu', event => {
      if (event.defaultPrevented || event.target.closest('a, input, textarea, [contenteditable]')) return;
      event.preventDefault();
      open(control);
    });
    row.addEventListener('keydown', event => {
      if (event.defaultPrevented || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
      event.preventDefault();
      open(control);
    });
    return control;
  }

  function bindPerson(row) {
    const username = row.dataset.user;
    if (!username || row.querySelector('.mc-actions-trigger')) return;
    const remove = row.querySelector('.friendRemove');
    const drawer = row.closest('#drawerFriendList, #drawerPeople');
    if (drawer && username !== me?.username) {
      row.addEventListener('keydown', event => {
        if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        openDM(username);
      });
    }
    const display = anchor => profile(anchor, row, username);
    // Keep the row's original open-DM behavior; its adjacent button opens actions.
    row.append(menuControl(row, 'Actions for ' + username, anchor => {
      const actions = [{label: 'View profile', run: () => display(anchor), keepOpen: true}];
      if (username !== me?.username) actions.push({label: 'Message', run: () => openDM(username)});
      if (remove && username !== me?.username) actions.push(waveAction(username));
      if (remove) actions.push({label: 'Remove friend', run: () => {
        if (!drawer) return remove.click();
        // Drawer rows are HTML clones. Use the live friend's existing confirmation.
        const original = [...document.querySelectorAll('#friendList .friendRow[data-user]')]
          .find(item => item.dataset.user === username);
        original?.querySelector('.friendRemove')?.click();
      }, danger: true});
      showDialog(anchor, 'People actions', null, actions);
    }));
    if (remove) remove.hidden = true;
    return row;
    row.querySelector('.mc-actions-trigger').addEventListener('keydown', event => {
      // Old friend row Enter/Space handler opens a DM; let the nested button click instead.
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
  }

  function bindRenderedPeople(root) {
    root.querySelectorAll('.friendRow[data-user], .person[data-user]').forEach(bindPerson);
  }
  // The mobile drawer copies desktop markup and requires its own event handlers.
  for (const id of ['friendList', 'people', 'drawerFriendList', 'drawerPeople']) {
    const root = document.getElementById(id);
    if (!root) continue;
    bindRenderedPeople(root);
    new MutationObserver(() => {
      for (const cloned of root.querySelectorAll('.mc-actions-trigger')) if (!liveControls.has(cloned)) cloned.remove();
      bindRenderedPeople(root);
    }).observe(root, {childList: true, subtree: true});
  }

  let toast, toastTimer;
  const handlePrevious = handle;
  handle = function (message) {
    handlePrevious(message);
    if (message.type === 'profile_ping') {
      if (typeof message.from === 'string' && message.from) showPingNotice('@' + message.from + ' pinged you.');
      return;
    }
    if (message.type !== 'pet_wave' || typeof message.from !== 'string' || !message.from) return;
    if (!toast) {
      toast = node('div', 'mc-pet-wave-toast');
      toast.setAttribute('role', 'status');
      document.body.append(toast);
    }
    toast.textContent = message.from + ' sent you a pet wave!';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 4500);
    window.dispatchEvent(new CustomEvent('minecord:pet-wave', {detail: {from: message.from}}));
  };

  const createPrevious = createMessageRow;
  createMessageRow = function (message) {
    const row = createPrevious(message);
    const meta = row?.querySelector('.meta');
    if (!meta) return row;
    const username = !message.botName && message.from;
    const edit = row.querySelector('.msgEdit');
    const remove = row.querySelector('.msgDelete');
    const text = () => row.querySelector('.minecordMessageText')?.textContent || message.text || '';
    if (username) {
      const name = meta.querySelector('.name');
      if (name) {
        const trigger = button('', anchor => profile(anchor, row, username), 'mc-message-profile');
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.setAttribute('aria-label', 'View profile of ' + username);
        name.replaceWith(trigger);
        trigger.append(name);
      }
    }
    const canCopy = !!navigator.clipboard?.writeText && !!text();
    if (!username && !edit && !remove && !canCopy) return row;
    meta.append(menuControl(row, 'Message actions', anchor => {
      const actions = [];
      if (username) actions.push({label: 'View profile', run: () => profile(anchor, row, username), keepOpen: true});
      if (canCopy) actions.push({label: 'Copy text', run: () => navigator.clipboard.writeText(text()).catch(() => showAlert('Your browser did not allow copying this message.', 'Copy message'))});
      if (edit) actions.push({label: 'Edit message', run: () => edit.click()});
      if (remove) actions.push({label: 'Delete message', danger: true, run: async () => {
        if (await showConfirm('Delete this message for everyone?', 'Delete message') && row.isConnected) remove.click();
      }});
      showDialog(anchor, 'Message actions', null, actions);
    }));
    if (edit) edit.hidden = true;
    if (remove) remove.hidden = true;
    return row;
  };
})();
