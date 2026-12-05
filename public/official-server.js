(() => {
  function openServer(id) {
    if (typeof servers !== 'undefined' && servers.some(server => server.id === id) && typeof selectServer === 'function') {
      if (typeof closeDrawer === 'function') closeDrawer('side');
      selectServer(id);
      return;
    }
    location.assign('/app?server=' + encodeURIComponent(id));
  }

  function setup(path, attribute, label, key) {
    const all = () => [...document.querySelectorAll(attribute)];
    let current = null, discovered = false, busy = false;
    let revision = 0, refreshing = false, lastLoaded = 0;
    function render() {
      all().forEach(button => {
        const { server, canCreate } = current || {};
        button.hidden = !discovered || !(canCreate || server?.joined || server?.canJoin);
        button.disabled = busy;
        button.textContent = server?.joined ? label : server ? 'Join ' + label : 'Create ' + label;
      });
    }
    function apply(result) {
      current = result;
      discovered = true;
      lastLoaded = Date.now();
      render();
    }
    async function load(force = false) {
      const account = typeof me === 'undefined' ? null : me?.id;
      if (!account || refreshing || (!force && Date.now() - lastLoaded < 15000)) return;
      const expected = ++revision;
      refreshing = true;
      try {
        const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
        const result = response.ok ? await response.json() : null;
        if (expected === revision && me?.id === account && (response.ok || response.status === 401 || response.status === 403)) apply(result);
      } catch {
        // Keep a valid previous view if the network is slow or offline.
      } finally {
        refreshing = false;
      }
    }
    async function open() {
      if (!current || busy) return;
      const { server, canCreate } = current;
      if (server?.joined) {
        openServer(server.id);
        return;
      }
      if (!(server?.canJoin || canCreate)) return;
      busy = true;
      render();
      try {
        const response = await fetch(path + (server ? '/join' : '/create'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin', body: '{}'
        });
        const result = await response.json();
        if (!response.ok || !result.server?.joined) throw new Error(result.error || 'The server could not be opened.');
        openServer(result.server.id);
      } catch (error) {
        showAlert(error.message, label);
      } finally {
        busy = false;
        render();
      }
    }
    all().forEach(button => button.addEventListener('click', open));
    const previous = window.handle;
    window.handle = function(message) {
      const result = previous.call(this, message);
      if (message?.type === 'ready') {
        ++revision;
        if (Object.hasOwn(message.communities || {}, key)) apply(message.communities[key]);
        else void load(true); // Compatibility with the previous server during rollout.
      } else if (message?.type === 'profile') void load(true);
      return result;
    };
    window.addEventListener('focus', () => void load());
  }
  setup('/api/official-server', '[data-official-server]', 'Official MineCord server', 'official');
  setup('/api/nitro-server', '[data-nitro-server]', 'MineCord Nitro server', 'nitro');
})();
