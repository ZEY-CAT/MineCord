(() => {
  'use strict';

  const defaults = { enabled: false, messages: true, mentions: true, friendOnline: true, calls: true, invites: true, sound: false };
  let settings = { ...defaults };
  let accountId = 'guest';
  let previousOnline = null;

  function key() { return `minecord.notifications.v1.${accountId}`; }
  function save() {
    try { localStorage.setItem(key(), JSON.stringify(settings)); } catch {}
  }
  function load() {
    try { settings = { ...defaults, ...(JSON.parse(localStorage.getItem(key()) || 'null') || {}) }; }
    catch { settings = { ...defaults }; }
    for (const id of ['enabled', 'messages', 'mentions', 'friendOnline', 'calls', 'invites', 'sound']) {
      const checkbox = document.getElementById(`minecordNotification${id}`);
      if (checkbox) checkbox.checked = Boolean(settings[id]);
    }
  }
  function controls() {
    const panel = document.getElementById('settingsPanelAccount');
    if (!panel || document.getElementById('minecordNotificationSettings')) return;
    const section = document.createElement('section');
    section.id = 'minecordNotificationSettings';
    section.innerHTML = `<h3>Notifications</h3><p class="muted">Choose what MineCord may notify you about while it is running. Message previews stay private.</p><label class="row"><input id="minecordNotificationenabled" type="checkbox" style="width:auto;margin:0"> Device notifications</label><label class="row"><input id="minecordNotificationsound" type="checkbox" style="width:auto;margin:0"> Notification sounds (where supported)</label><label class="row"><input id="minecordNotificationmessages" type="checkbox" style="width:auto;margin:0"> New messages</label><label class="row"><input id="minecordNotificationmentions" type="checkbox" style="width:auto;margin:0"> Channel @mentions</label><label class="row"><input id="minecordNotificationfriendOnline" type="checkbox" style="width:auto;margin:0"> Friends coming online</label><label class="row"><input id="minecordNotificationcalls" type="checkbox" style="width:auto;margin:0"> Incoming and missed calls</label><label class="row"><input id="minecordNotificationinvites" type="checkbox" style="width:auto;margin:0"> Friend and server invitations</label><div id="minecordNotificationStatus" class="muted" role="status"></div>`;
    panel.append(section);
    const history = document.createElement('details');
    history.id = 'minecordMissedCalls';
    history.innerHTML = '<summary>Missed calls</summary><div role="status"></div>';
    section.append(history);
    history.addEventListener('toggle', async () => {
      const output = history.querySelector('[role="status"]');
      output.textContent = '';
      if (!history.open) return;
      const requestedAccount = accountId;
      output.textContent = 'Loading missed calls…';
      try {
        const response = await fetch('/api/calls/missed', { cache: 'no-store' });
        if (!response.ok) throw new Error('Unavailable');
        const { calls } = await response.json();
        if (requestedAccount !== accountId || !history.open) return;
        if (!calls.length) {
          output.textContent = 'No missed calls.';
          return;
        }
        const list = document.createElement('ul');
        for (const call of calls) {
          const row = document.createElement('li');
          row.textContent = `${call.from} · ${call.mediaType === 'video' ? 'Video' : 'Voice'} · ${new Date(call.at).toLocaleString()}`;
          list.append(row);
        }
        output.replaceChildren(list);
      } catch {
        if (requestedAccount === accountId && history.open) output.textContent = 'Could not load missed calls.';
      }
    });
    for (const id of ['enabled', 'messages', 'mentions', 'friendOnline', 'calls', 'invites', 'sound']) {
      document.getElementById(`minecordNotification${id}`).addEventListener('change', async event => {
        const changingAccount = accountId;
        const allowed = id !== 'enabled' || !event.target.checked || await requestNotificationPermission();
        if (changingAccount !== accountId) return;
        if (event.target.checked && !allowed) {
          event.target.checked = false;
          document.getElementById('minecordNotificationStatus').textContent = 'Allow notifications in your device settings to turn this on.';
          settings.enabled = false;
        } else {
          settings[id] = event.target.checked;
          document.getElementById('minecordNotificationStatus').textContent = settings.enabled ? 'Notification preferences saved.' : '';
        }
        save();
      });
    }
    load();
  }

  async function requestNotificationPermission() {
    const native = window.__TAURI__?.notification;
    try {
      if (native?.isPermissionGranted && native?.requestPermission) {
        if (await native.isPermissionGranted()) return true;
        return (await native.requestPermission()) === 'granted';
      }
      if (!('Notification' in window)) return false;
      if (Notification.permission === 'granted') return true;
      return (await Notification.requestPermission()) === 'granted';
    } catch { return false; }
  }

  function nativeVisible() {
    return document.visibilityState === 'visible' && document.hasFocus();
  }
  function currentOnlineUsers() {
    return typeof online !== 'undefined' && Array.isArray(online) ? online : [];
  }
  function currentFriends() {
    return typeof friendsList !== 'undefined' && Array.isArray(friendsList) ? friendsList : [];
  }
  function allowsNotification(account = accountId) {
    return account === accountId && settings.enabled && !nativeVisible()
      && (typeof me === 'undefined' || me?.manualPresence !== 'dnd');
  }

  async function notify(kind, body) {
    if (!allowsNotification()) return;
    if (kind === 'message' && !settings.messages) return;
    if (kind === 'mention' && !settings.mentions) return;
    if (kind === 'friendOnline' && !settings.friendOnline) return;
    if (kind === 'call' && !settings.calls) return;
    if (kind === 'invite' && !settings.invites) return;
    const notifiedAccount = accountId;
    const title = 'MineCord';
    const tag = `minecord-${kind}-${Date.now()}`;
    try {
      const native = window.__TAURI__?.notification;
      if (native?.isPermissionGranted && native?.sendNotification) {
        if (await native.isPermissionGranted() && allowsNotification(notifiedAccount)) {
          await native.sendNotification({ title, body, group: `minecord-${kind}`, silent: !settings.sound });
        }
      } else if ('Notification' in window && Notification.permission === 'granted') {
        const options = { body, tag, icon: '/icons/icon-192.png?v=white-cube-v1', badge: '/icons/notification-badge.png?v=white-cube-v1', silent: !settings.sound };
        const registration = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
        if (!allowsNotification(notifiedAccount)) return;
        if (registration?.active && registration.showNotification) {
          await registration.showNotification(title, options);
          return;
        }
        const notification = new Notification(title, options);
        notification.onclick = () => { window.focus(); notification.close(); };
      }
    } catch {}
  }

  controls();
  const settingsButton = document.getElementById('profileBtn');
  settingsButton?.addEventListener('click', () => { controls(); load(); });

  const originalHandle = typeof window.handle === 'function' ? window.handle : null;
  if (originalHandle) {
    window.handle = function (message) {
      const oldOnline = previousOnline || new Set(currentOnlineUsers());
      const result = originalHandle.apply(this, arguments);
      if (message?.type === 'ready' && message.me?.id && String(message.me.id) !== accountId) {
        accountId = String(message.me.id);
        const history = document.getElementById('minecordMissedCalls');
        if (history) {
          history.open = false;
          history.querySelector('[role="status"]').textContent = '';
        }
        load();
      }
      if (message?.type === 'presence' || message?.type === 'ready') {
        const nextOnline = new Set(Array.isArray(message.online) ? message.online : []);
        const friends = new Set(currentFriends());
        if (message.type === 'presence' && [...nextOnline].some(name => !oldOnline.has(name) && friends.has(name))) {
          void notify('friendOnline', 'A friend just came online.');
        }
        previousOnline = nextOnline;
      }
      if (['message', 'dm', 'group_dm_message'].includes(message?.type) &&
          (message.type === 'message' || message.suppressNotification !== true)) {
        const author = message.item?.from || message.message?.sender || message.message?.from || message.from || message.sender;
        if (author !== me?.username) {
          if (message.type === 'message' && message.mentioned === true) {
            void notify('mention', 'You were mentioned in a MineCord channel.');
          } else {
            void notify('message', 'You have a new message in MineCord.');
          }
        }
      }
      if (message?.type === 'incoming_call') void notify('call', 'You have an incoming voice call.');
      if (message?.type === 'call_cancelled' && message.reason === 'timeout') void notify('call', 'You missed a MineCord call.');
      if (message?.type === 'friend_request' || message?.type === 'friend_invite' || message?.type === 'server_invite') {
        void notify('invite', 'You have a new friend or server invitation.');
      }
      return result;
    };
  }

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && location.hostname !== 'localhost') {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(error => {
      console.warn('MineCord offline support could not start:', error.message);
    }), { once: true });
  }
})();
