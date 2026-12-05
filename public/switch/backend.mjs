/* MineCord's lightweight Switch web client uses existing cookie-authenticated
   endpoints and the existing chat socket. No tokens or history are persisted. */

const allowedEvents = new Set([
  'ready', 'error', 'profile', 'presence', 'presence_updated', 'activity_update',
  'friend_profile', 'friend_request', 'friend_status', 'dm', 'dm_history', 'dm_unread',
  'group_dm_created', 'group_dm_updated', 'group_dm_left', 'group_dm_history',
  'group_dm_message', 'group_dm_unread', 'history', 'message', 'message_edited',
  'message_deleted', 'server_created', 'server_joined', 'server_updated',
  'server_removed', 'channel_created', 'channel_deleted'
]);
const statuses = new Set(['online', 'away', 'dnd', 'offline']);

export class SwitchBackendError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'SwitchBackendError';
    this.status = status;
    this.code = code;
  }
}

function identifier(value, label, max = 80) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || !/^[a-z0-9_.-]+$/i.test(value)) {
    throw new SwitchBackendError('Choose a valid ' + label + '.');
  }
  return value;
}

function targetFor(target) {
  switch (target?.kind) {
    case 'dm':
      return { kind: 'dm', username: identifier(target.username, 'username', 32) };
    case 'group':
      return { kind: 'group', groupId: identifier(target.groupId, 'group') };
    case 'channel': {
      const scope = identifier(target.serverId, 'server') + ':' + identifier(target.channelId, 'channel');
      if (scope.length > 120) throw new SwitchBackendError('Choose a valid channel.');
      return { kind: 'channel', scope };
    }
    default:
      throw new SwitchBackendError('Choose a conversation.');
  }
}

export function createSwitchBackend({
  fetchImpl = globalThis.fetch?.bind(globalThis),
  WebSocketImpl = globalThis.WebSocket,
  location = globalThis.location,
  connectTimeoutMs = 12_000,
  onSubscriberError = () => {}
} = {}) {
  let socket = null;
  let connecting = null;
  let ready = null;
  let accountId = null;
  let state = 'offline';
  const subscribers = new Set();

  function emit(message) {
    for (const fn of [...subscribers]) {
      try { fn(message); } catch (error) { onSubscriberError(error); }
    }
  }
  function setConnection(next) {
    if (state === next) return;
    state = next;
    emit({ type: 'connection', state });
  }

  async function request(path, options) {
    if (typeof fetchImpl !== 'function') throw new SwitchBackendError('This browser cannot reach MineCord.');
    let response;
    try {
      response = await fetchImpl(path, { ...options, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    } catch {
      throw new SwitchBackendError('Could not reach MineCord. Check your connection and try again.');
    }
    let payload;
    try { payload = await response.json(); } catch {}
    if (!response.ok) {
      const message = typeof payload?.error === 'string' && payload.error ? payload.error : 'MineCord could not complete that request.';
      throw new SwitchBackendError(message, { status: response.status, code: payload?.code });
    }
    if (!payload || typeof payload !== 'object') throw new SwitchBackendError('MineCord returned an unexpected response.');
    return payload;
  }

  function disconnect() {
    const active = socket;
    socket = null;
    ready = null;
    connecting?.cancel(new SwitchBackendError('Disconnected from MineCord.'));
    connecting = null;
    if (active) {
      try { active.close(1000, 'Closed by client'); } catch {}
    }
    setConnection('offline');
  }

  function readUser(payload) {
    if (typeof payload?.user?.id !== 'string' || !payload.user.id || typeof payload.user.username !== 'string') {
      throw new SwitchBackendError('MineCord returned no account.');
    }
    if (accountId && accountId !== payload.user.id) disconnect();
    accountId = payload.user.id;
    return payload.user;
  }

  async function me() {
    try {
      return readUser(await request('/api/auth/me'));
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        disconnect();
        accountId = null;
      }
      if (error.status === 401) return null;
      throw error;
    }
  }

  async function signIn(username, password) {
    if (typeof username !== 'string' || !username.trim() || username.trim().length > 24 ||
        typeof password !== 'string' || !password || password.length > 200) {
      throw new SwitchBackendError('Enter your MineCord username and password.');
    }
    disconnect();
    accountId = null;
    return readUser(await request('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username.trim(), password })
    }));
  }

  async function signOut() {
    disconnect();
    accountId = null;
    await request('/api/auth/logout', { method: 'POST' });
  }

  function oauthUrl(provider) {
    if (provider !== 'google' && provider !== 'microsoft') throw new SwitchBackendError('Choose Google or Microsoft sign-in.');
    // The provider's existing callback returns to the main app. There is no
    // Switch-only callback or console Nintendo account integration.
    return '/auth/' + provider;
  }

  function connect(expectedUserId = accountId) {
    if (ready && socket?.readyState === 1 && (!expectedUserId || ready.me.id === expectedUserId)) return Promise.resolve(ready);
    if (connecting && connecting.expectedUserId === expectedUserId) return connecting.promise;
    if (socket) disconnect();
    if (typeof WebSocketImpl !== 'function' || !location?.host || !['http:', 'https:'].includes(location.protocol)) {
      return Promise.reject(new SwitchBackendError('Live chat is unavailable in this browser.'));
    }
    let active;
    try { active = new WebSocketImpl((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/'); }
    catch { return Promise.reject(new SwitchBackendError('Could not open MineCord live chat.')); }
    socket = active;
    let settle;
    let fail;
    const promise = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
    const timer = setTimeout(() => stop(new SwitchBackendError('MineCord did not connect in time.')), connectTimeoutMs);
    const cancel = error => { clearTimeout(timer); fail(error); };
    connecting = { promise, cancel, expectedUserId };

    function stop(error, close = true) {
      if (socket !== active) return;
      socket = null;
      ready = null;
      clearTimeout(timer);
      if (connecting?.promise === promise) {
        connecting = null;
        fail(error);
      }
      if (close) {
        try { active.close(1000, 'Connection unavailable'); } catch {}
      }
      setConnection('offline');
    }

    active.addEventListener('message', event => {
      if (socket !== active || typeof event.data !== 'string') return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message || typeof message !== 'object' || !allowedEvents.has(message.type)) return;
      if (message.type === 'ready') {
        if (typeof message.me?.id !== 'string' || !message.me.id || typeof message.me.username !== 'string' ||
            (expectedUserId && message.me.id !== expectedUserId)) {
          stop(new SwitchBackendError('The signed-in account changed. Sign in again.', { code: 'account_changed' }));
          return;
        }
        ready = message;
        accountId = message.me.id;
        if (connecting?.promise === promise) {
          clearTimeout(timer);
          connecting = null;
          settle(message);
        }
        setConnection('connected');
      } else if (!ready) {
        return;
      }
      if (socket === active) emit(message);
    });
    active.addEventListener('error', () => stop(new SwitchBackendError('Could not connect to MineCord live chat.')));
    active.addEventListener('close', event => stop(new SwitchBackendError(
      event.code === 1008 ? 'Your MineCord session is unavailable. Sign in again.' : 'Live chat disconnected.',
      { code: event.code === 1008 ? 'session_unavailable' : 'disconnected' }
    ), false));
    setConnection('connecting');
    return promise;
  }

  function dispatch(packet) {
    if (!ready || socket?.readyState !== 1) throw new SwitchBackendError('Live chat is offline. Reconnect and try again.');
    socket.send(JSON.stringify(packet));
  }
  function history(target) {
    const t = targetFor(target);
    dispatch(t.kind === 'dm' ? { type: 'dm_history', username: t.username } :
      t.kind === 'group' ? { type: 'group_dm_history', groupId: t.groupId } : { type: 'history', scope: t.scope });
  }
  function markRead(target) {
    const t = targetFor(target);
    if (t.kind === 'dm') dispatch({ type: 'dm_read', username: t.username });
    if (t.kind === 'group') dispatch({ type: 'group_dm_read', groupId: t.groupId });
    // The server does not offer a channel read receipt in this protocol.
  }
  function sendMessage(target, value) {
    const t = targetFor(target);
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 2000) throw new SwitchBackendError('Enter a message of 1–2,000 characters.');
    dispatch(t.kind === 'dm' ? { type: 'dm', to: t.username, text } :
      t.kind === 'group' ? { type: 'group_dm_message', groupId: t.groupId, text } : { type: 'message', scope: t.scope, text });
  }
  function requestFriend(username) { dispatch({ type: 'friend_request', to: identifier(typeof username === 'string' ? username.trim() : username, 'username', 32) }); }
  function acceptFriend(username) { dispatch({ type: 'friend_accept', with: identifier(username, 'username', 32) }); }
  function setPresence(status) {
    if (!statuses.has(status)) throw new SwitchBackendError('Choose Online, Away, Do Not Disturb, or Offline.');
    dispatch({ type: 'presence_update', status });
  }
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('A listener function is required.');
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }
  return Object.freeze({ me, signIn, signOut, oauthUrl, connect, disconnect, subscribe,
    history, markRead, sendMessage, requestFriend, acceptFriend, setPresence });
}
