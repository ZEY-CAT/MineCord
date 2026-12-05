(() => {
  function openServer(id) {
    if (typeof servers !== 'undefined' && servers.some(server => server.id === id) && typeof selectServer === 'function') {
      if (typeof closeDrawer === 'function') closeDrawer('side');
      selectServer(id);
      return;
    }
    location.assign('/app?server=' + encodeURIComponent(id));
  }

  function setup(path, attribute, label) {
    const all = () => [...document.querySelectorAll(attribute)];
    let current = null, discovered = false, busy = false;
    function render() {
      all().forEach(button => {
        const { server, canCreate } = current || {};
        button.hidden = !discovered || !(canCreate || server?.joined || server?.canJoin);
        button.disabled = busy;
        button.textContent = server?.joined ? label : server ? 'Join ' + label : 'Create ' + label;
      });
    }
    async function load() {
      try {
        const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
        current = response.ok ? await response.json() : null;
        discovered = true;
      } catch {
        current = null;
      }
      render();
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
    // Re-query when a session starts or onboarding completes, and also when a
    // returning browser tab is focused after the owner opens the server.
    const previous = window.handle;
    window.handle = function(message) {
      const result = previous.call(this, message);
      if (message?.type === 'ready' || message?.type === 'profile') void load();
      return result;
    };
    window.addEventListener('focus', load);
    void load();
  }
  setup('/api/official-server', '[data-official-server]', 'Official MineCord server');
  setup('/api/nitro-server', '[data-nitro-server]', 'MineCord Nitro server');
})();
