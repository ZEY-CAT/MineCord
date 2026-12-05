(() => {
  'use strict';

  const panel = document.querySelector('#settingsPanelAccount .settingsAccountLayout');
  const modal = document.getElementById('settingsModal');
  if (!panel || !modal) return;
  const section = document.createElement('section');
  section.className = 'settingsGroup';
  section.setAttribute('aria-labelledby', 'mcDirectPrivacyHeading');
  section.innerHTML = `<h3 id="mcDirectPrivacyHeading">Messaging privacy</h3>
    <label class="row" style="align-items:flex-start"><input type="checkbox" id="mcDisableNonFriendDMs" checked disabled>
      <span>Disable DMs from non-friends</span>
    </label>
    <p class="muted">On by default. Turn this off to let someone sharing a server with you start a DM without a friend request. You can reply while you share a server. Turning this on again stops new shared-server DMs to you. Friend DMs are unaffected unless you block someone. The App Owner’s trusted-contact permissions are managed separately.</p>
    <label class="row" style="align-items:flex-start"><input type="checkbox" id="mcDisableIncomingFriends" disabled>
      <span>Disable incoming friend requests</span>
    </label>
    <p class="muted">Stops new incoming requests. You can still send requests, manage pending requests, and keep your existing friends.</p>
    <form id="mcDmBlockForm" class="row" style="flex-wrap:wrap">
      <input id="mcDmBlockUsername" type="text" autocomplete="off" required maxlength="32" aria-label="MineCord username to block" placeholder="MineCord username">
      <button type="submit" id="mcDmBlockSubmit" disabled>Block DMs</button>
    </form>
    <ul id="mcDmBlockList" aria-label="Blocked direct messages"></ul>
    <p id="mcDmPrivacyStatus" role="status"></p>`;
  panel.append(section);

  const checkbox = section.querySelector('#mcDisableNonFriendDMs');
  const disableFriends = section.querySelector('#mcDisableIncomingFriends');
  const blockForm = section.querySelector('#mcDmBlockForm');
  const blockUsername = section.querySelector('#mcDmBlockUsername');
  const blockSubmit = section.querySelector('#mcDmBlockSubmit');
  const blockList = section.querySelector('#mcDmBlockList');
  const status = section.querySelector('#mcDmPrivacyStatus');
  let requestVersion = 0, account = null, busy = false;

  async function request(action, body) {
    const options = { cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (body !== undefined) Object.assign(options, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const res = await fetch('/api/direct-messages/' + action, options);
    const value = await res.json();
    if (!res.ok) throw new Error(value.error || 'Could not update this setting.');
    return value;
  }

  function renderBlocks(blockedUsers) {
    const rows = blockedUsers.map(username => {
      const row = document.createElement('li');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = username;
      const unblock = document.createElement('button');
      unblock.type = 'button';
      unblock.textContent = 'Unblock DMs';
      unblock.setAttribute('aria-label', 'Unblock DMs with ' + username);
      unblock.addEventListener('click', () => void setBlock(username, false));
      row.append(name, unblock);
      return row;
    });
    blockList.replaceChildren(...rows);
  }

  function setBusy(value) {
    busy = checkbox.disabled = disableFriends.disabled = blockSubmit.disabled = value;
  }

  async function loadPrivacy() {
    if (!me?.id) return;
    const version = ++requestVersion;
    account = me.id;
    setBusy(true);
    checkbox.checked = true;
    disableFriends.checked = false;
    blockUsername.value = '';
    renderBlocks([]);
    status.textContent = 'Loading messaging settings…';
    try {
      const data = await request('privacy');
      if (version !== requestVersion || me?.id !== account) return;
      checkbox.checked = data.allowSharedServerDMs !== true;
      disableFriends.checked = data.disableIncomingFriendRequests === true;
      renderBlocks(data.blockedUsers || []);
      status.textContent = '';
      setBusy(false);
    } catch (error) {
      if (version === requestVersion && me?.id === account) status.textContent = 'Could not load messaging settings. Reopen Settings to retry.';
    }
  }

  function bindPreference(input, field, invert = false) {
    input.addEventListener('change', async () => {
      if (busy || me?.id !== account) return;
      const version = requestVersion;
      const requested = input.checked;
      setBusy(true);
      try {
        const data = await request('privacy', { [field]: invert ? !requested : requested });
        if (version !== requestVersion || me?.id !== account) return;
        input.checked = invert ? data[field] !== true : data[field] === true;
        status.textContent = 'Messaging preference saved.';
      } catch (error) {
        if (version === requestVersion && me?.id === account) {
          input.checked = !requested;
          status.textContent = error.message;
        }
      } finally {
        if (version === requestVersion && me?.id === account) setBusy(false);
      }
    });
  }
  bindPreference(checkbox, 'allowSharedServerDMs', true);
  bindPreference(disableFriends, 'disableIncomingFriendRequests');

  async function setBlock(username, blocked) {
    if (busy || !username || me?.id !== account) return;
    const version = requestVersion;
    setBusy(true);
    try {
      const data = await request('block', { username, blocked });
      if (version !== requestVersion || me?.id !== account) return;
      renderBlocks(data.blockedUsers || []);
      if (blocked) blockUsername.value = '';
      status.textContent = blocked ? 'Direct messages blocked.' : 'Direct messages unblocked.';
    } catch (error) {
      if (version === requestVersion && me?.id === account) status.textContent = error.message;
    } finally {
      if (version === requestVersion && me?.id === account) setBusy(false);
    }
  }
  blockForm.addEventListener('submit', event => {
    event.preventDefault();
    void setBlock(blockUsername.value.trim(), true);
  });
  let wasOpen = false;
  const observeModal = () => {
    const open = !modal.classList.contains('hidden');
    if (open && !wasOpen) void loadPrivacy();
    wasOpen = open;
  };
  new MutationObserver(observeModal).observe(modal, { attributes: true, attributeFilter: ['class'] });
  observeModal();
  // OAuth return may open Settings before the socket reports the signed-in account.
  const previousHandle = window.handle;
  window.handle = function (event) {
    const result = previousHandle.call(this, event);
    if (event?.type === 'ready' && wasOpen && me?.id && me.id !== account) void loadPrivacy();
    return result;
  };

  const openKnownDM = openDM;
  let openRequest = 0;
  openDM = function (username) {
    const version = ++openRequest, user = me?.id;
    if (!user || typeof username !== 'string' || !username || username === me.username) return;
    if (dmPeers.includes(username) || friendsList.includes(username)) return openKnownDM(username);
    const before = [currentServer?.id, currentChannel?.id, currentDM, currentGroupDm?.id];
    function stillCurrent() {
      return version === openRequest && me?.id === user &&
        [currentServer?.id, currentChannel?.id, currentDM, currentGroupDm?.id].every((v, i) => v === before[i]);
    }
    void request('check', { username }).then(data => {
      if (!stillCurrent()) return;
      if (data.allowed === true && typeof data.username === 'string') openKnownDM(data.username);
      else showAlert('You can message accepted friends or members of a shared server who allow DMs.', 'Direct messages');
    }).catch(() => {
      if (stillCurrent()) showAlert('Could not check this direct conversation. Try again.', 'Direct messages');
    });
  };
})();
