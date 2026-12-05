/* Local Minecraft detection for the hosted Windows Tauri app only. */
(() => {
  'use strict';
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function' || !/\bWindows\b/i.test(navigator.userAgent) ||
      location.origin !== 'https://minecord-8vg2.onrender.com' || location.pathname !== '/app') return;
  const rates = { poll: 10_000, heartbeat: 15_000 };
  const games = ['java', 'bedrock'];
  const reported = new Map();
  let account = null;
  let disabled = false;
  let stopped = false;
  let timer;
  const currentAccount = () => typeof me === 'object' && me && !me.requiresGuidelines ? me.id : null;
  const optedIn = id => !!id && currentAccount() === id && me.showGameActivity === true;

  async function consentFor(id) {
    const response = await fetch('/api/activity/settings', { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    return response.ok && (await response.json())?.enabled === true && optedIn(id);
  }
  async function publish(game, active, cleanup = false) {
    const response = await fetch('/api/activity/presence', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', keepalive: cleanup,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, active })
    });
    return response.ok && (await response.json())?.disabled !== true;
  }
  async function poll() {
    try {
      const id = currentAccount();
      if (account !== id) { account = id; reported.clear(); }
      if (stopped || disabled) return;
      if (!optedIn(id)) { reported.clear(); return; }
      if (!(await consentFor(id))) { reported.clear(); return; }
      if (stopped || !optedIn(id)) return;
      let activity;
      try { activity = await invoke('detect_minecraft_activity'); }
      catch (error) {
        if (/command .*(?:not found|unknown)|unknown command/i.test(String(error))) disabled = true;
        return;
      }
      if (stopped || !optedIn(id) || games.some(game => typeof activity?.[game] !== 'boolean')) return;
      const now = Date.now();
      const changes = games.filter(game => {
        const prior = reported.get(game);
        return prior ? prior.active !== activity[game] || (activity[game] && now - prior.at >= rates.heartbeat) : activity[game];
      });
      if (!changes.length) return;
      if (!(await consentFor(id))) { reported.clear(); return; }
      if (stopped || !optedIn(id)) return;
      await Promise.all(changes.map(async game => {
        const active = activity[game];
        if (await publish(game, active) && !stopped && optedIn(id)) reported.set(game, { active, at: now });
      }));
    } catch {
      // The server expires old activity automatically if a connection fails.
    } finally {
      if (!stopped && !disabled) timer = setTimeout(poll, rates.poll);
    }
  }
  window.addEventListener('pagehide', () => {
    stopped = true;
    clearTimeout(timer);
    if (account && currentAccount() === account) {
      for (const [game, state] of reported) if (state.active) void publish(game, false, true).catch(() => {});
    }
    reported.clear();
  });
  window.addEventListener('pageshow', () => {
    if (!stopped || disabled) return;
    stopped = false;
    timer = setTimeout(poll, 0);
  });
  void poll();
})();
