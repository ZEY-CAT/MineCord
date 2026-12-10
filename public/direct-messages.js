(() => {
  'use strict';

  const panel = document.querySelector('#settingsPanelAccount .settingsAccountLayout');
  const modal = document.getElementById('settingsModal');
  if (!panel || !modal) return;
  const section = document.createElement('section');
  section.className = 'settingsGroup';
  section.setAttribute('aria-labelledby', 'mcDirectPrivacyHeading');
  section.innerHTML = `<h3 id="mcDirectPrivacyHeading">Messaging privacy</h3>
    <label class="row" style="align-items:flex-start"><input type="checkbox" id="mcDisableNonFriendDMs" disabled>
      <span>Disable DMs from non-friends</span>
    </label>
    <p class="muted">Off by default. Anyone who knows your exact MineCord username can start a DM. Turn this on to receive DMs only from accepted friends. Blocking someone stops DMs both ways.</p>
    <label class="row" style="align-items:flex-start"><input type="checkbox" id="mcDisableIncomingFriends" disabled>
      <span>Disable incoming friend requests</span>
    </label>
    <p class="muted">Stops new incoming requests. You can still send requests, manage pending requests, and keep your existing friends.</p>
    <form id="mcDmBlockForm" class="row" style="flex-wrap:wrap">
      <input id="mcDmBlockUsername" type="text" autocomplete="off" required maxlength="32" aria-label="MineCord username to block" placeholder="MineCord username">
      <button type="submit" id="mcDmBlockSubmit" disabled>Block DMs</button>
    </form>
    <ul id="mcDmBlockList" aria-label="Blocked direct messages"></ul>
    <div id="mcMuteControls" hidden>
      <h4>Muted people</h4>
      <p class="muted">Stop direct and group message alerts from someone. Their messages still arrive and appear as unread. This doesn’t mute calls or server channels.</p>
      <form id="mcMuteForm" class="row" style="flex-wrap:wrap">
        <input id="mcMuteUsername" type="text" autocomplete="off" required maxlength="32" aria-label="MineCord username to mute" placeholder="MineCord username">
        <button type="submit" id="mcMuteSubmit" disabled>Mute message alerts</button>
      </form>
      <ul id="mcMuteList" aria-label="Muted people"></ul>
    </div>
    <p id="mcDmPrivacyStatus" role="status"></p>`;
  panel.append(section);

  const checkbox = section.querySelector('#mcDisableNonFriendDMs');
  const disableFriends = section.querySelector('#mcDisableIncomingFriends');
  const blockForm = section.querySelector('#mcDmBlockForm');
  const blockUsername = section.querySelector('#mcDmBlockUsername');
  const blockSubmit = section.querySelector('#mcDmBlockSubmit');
  const blockList = section.querySelector('#mcDmBlockList');
  const muteControls = section.querySelector('#mcMuteControls');
  const muteForm = section.querySelector('#mcMuteForm');
  const muteUsername = section.querySelector('#mcMuteUsername');
  const muteSubmit = section.querySelector('#mcMuteSubmit');
  const muteList = section.querySelector('#mcMuteList');
  const status = section.querySelector('#mcDmPrivacyStatus');
  let requestVersion = 0, account = null, busy = false, loading = false, pendingRefresh = false;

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

  function renderUsers(values, list, action, onRemove) {
    list.replaceChildren(...(Array.isArray(values) ? values.filter(value => typeof value === 'string') : []).map(username => {
      const row = document.createElement('li');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = username;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action;
      button.setAttribute('aria-label', action + ' for ' + username);
      button.addEventListener('click', () => void onRemove(username, false));
      row.append(name, button);
      return row;
    }));
  }

  function applyPrivacy(data, changedAction = 'privacy') {
    if (!data || typeof data !== 'object') return;
    if (typeof data.allowSharedServerDMs === 'boolean') checkbox.checked = !data.allowSharedServerDMs;
    if (typeof data.disableIncomingFriendRequests === 'boolean') disableFriends.checked = data.disableIncomingFriendRequests;
    if (Array.isArray(data.blockedUsers) || changedAction === 'privacy') {
      renderUsers(data.blockedUsers, blockList, 'Unblock DMs', setBlock);
    }
    if (Array.isArray(data.mutedUsers) || changedAction === 'privacy') {
      muteControls.hidden = !Array.isArray(data.mutedUsers);
      renderUsers(data.mutedUsers, muteList, 'Unmute message alerts', setMute);
    }
  }

  function setBusy(value) {
    busy = checkbox.disabled = disableFriends.disabled = blockSubmit.disabled = muteSubmit.disabled = value;
    for (const button of [...blockList.querySelectorAll('button'), ...muteList.querySelectorAll('button')]) {
      button.disabled = value;
    }
  }

  function switchAccount(id) {
    if (account === id) return;
    account = id;
    requestVersion++;
    pendingRefresh = false;
    loading = false;
    checkbox.checked = disableFriends.checked = false;
    blockUsername.value = muteUsername.value = '';
    applyPrivacy({});
    setBusy(true);
  }

  function finish(version, keepDisabled = false) {
    if (version !== requestVersion || me?.id !== account) return;
    loading = false;
    setBusy(keepDisabled);
    if (pendingRefresh && wasOpen) {
      pendingRefresh = false;
      void loadPrivacy({ quiet: true });
    }
  }

  async function loadPrivacy({ quiet = false } = {}) {
    if (!me?.id) return;
    switchAccount(me.id);
    const version = ++requestVersion;
    loading = true;
    setBusy(true);
    if (!quiet) status.textContent = 'Loading messaging settings…';
    let succeeded = false;
    try {
      const data = await request('privacy');
      if (version !== requestVersion || me?.id !== account) return;
      applyPrivacy(data);
      if (!quiet) status.textContent = '';
      succeeded = true;
    } catch (error) {
      if (version === requestVersion && me?.id === account) {
        status.textContent = 'Could not load messaging settings. Reopen Settings to retry.';
      }
    } finally {
      finish(version, !succeeded && !quiet);
    }
  }

  function bindPreference(input, field, invert = false) {
    input.addEventListener('change', async () => {
      if (busy || me?.id !== account) return;
      const version = requestVersion;
      const requested = input.checked;
      loading = true;
      setBusy(true);
      try {
        const data = await request('privacy', { [field]: invert ? !requested : requested });
        if (version !== requestVersion || me?.id !== account) return;
        applyPrivacy(data, 'preferences');
        status.textContent = 'Messaging preference saved.';
      } catch (error) {
        if (version === requestVersion && me?.id === account) {
          input.checked = !requested;
          status.textContent = error.message;
        }
      } finally {
        finish(version);
      }
    });
  }
  bindPreference(checkbox, 'allowSharedServerDMs', true);
  bindPreference(disableFriends, 'disableIncomingFriendRequests');

  async function changeUser(action, username, active, input) {
    if (busy || !username || me?.id !== account) return;
    const version = requestVersion;
    loading = true;
    setBusy(true);
    const field = action === 'block' ? 'blocked' : 'muted';
    try {
      const data = await request(action, { username, [field]: active });
      if (version !== requestVersion || me?.id !== account) return;
      applyPrivacy(data, action);
      if (active) input.value = '';
      status.textContent = action === 'block'
        ? (active ? 'Direct messages blocked.' : 'Direct messages unblocked.')
        : (active ? 'Message alerts muted.' : 'Message alerts unmuted.');
    } catch (error) {
      if (version === requestVersion && me?.id === account) status.textContent = error.message;
    } finally {
      finish(version);
    }
  }
  const setBlock = (username, blocked) => changeUser('block', username, blocked, blockUsername);
  const setMute = (username, muted) => changeUser('mute', username, muted, muteUsername);
  muteForm.addEventListener('submit', event => {
    event.preventDefault();
    void setMute(muteUsername.value.trim(), true);
  });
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
    if (event?.type === 'ready' || event?.type === 'messaging_privacy_updated') {
      const differentAccount = account !== me?.id;
      if (me?.id) switchAccount(me.id);
      if (wasOpen && me?.id) {
        if (loading && !differentAccount) {
          pendingRefresh = true; // Let an in-flight mutation finish, then reconcile.
        } else if (event.messagingPrivacy && typeof event.messagingPrivacy === 'object') {
          applyPrivacy(event.messagingPrivacy);
          setBusy(false);
          status.textContent = '';
        } else if (event.type === 'ready' && differentAccount) {
          void loadPrivacy();
        }
      }
    }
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
      else showAlert('Check the exact MineCord username. Some accounts only accept DMs from friends.', 'Direct messages');
    }).catch(error => {
      if (stillCurrent()) showAlert(error.message || 'Could not check this direct conversation. Try again.', 'Direct messages');
    });
  };
})();
