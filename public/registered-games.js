(() => {
  'use strict';

  const catalog = Object.freeze({
    roblox: 'Roblox',
    fortnite: 'Fortnite',
    'rocket-league': 'Rocket League',
    'stardew-valley': 'Stardew Valley',
    terraria: 'Terraria',
    valorant: 'VALORANT',
    'among-us': 'Among Us'
  });
  function windowsDesktop(browser) {
    return typeof browser?.__TAURI__?.core?.invoke === 'function' &&
      (/^win/i.test(browser.navigator?.userAgentData?.platform || browser.navigator?.platform || '') ||
       /\bWindows NT\b/i.test(browser.navigator?.userAgent || ''));
  }
  const storagePrefix = 'minecord.registered-games.v1.';
  const validAccount = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  const cleanIds = ids => Array.isArray(ids) ?
    Object.keys(catalog).filter(id => ids.includes(id)) : [];
  function load(storage, id) {
    if (!validAccount(id)) return [];
    try { return cleanIds(JSON.parse(storage().getItem(storagePrefix + id) || '[]')); }
    catch { return []; }
  }
  function save(storage, id, ids) {
    if (!validAccount(id)) return false;
    try {
      storage().setItem(storagePrefix + id, JSON.stringify(cleanIds(ids)));
      return true;
    } catch { return false; }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { catalog, windowsDesktop, load, save };
  if (typeof window === 'undefined') return;

  const currentAccount = () => typeof me === 'undefined' ? null : me?.id;
  const storage = () => window.localStorage;
  const desktop = windowsDesktop(window);
  let nativeAvailable = false;
  if (document.getElementById('minecordRegisteredGames')) return;
  window.minecordRegisteredGamesFor = id =>
    nativeAvailable && id === currentAccount() ? load(storage, id) : [];

  const panel = document.querySelector('#settingsPanelActivity .settingsActivityLayout');
  if (!panel || document.getElementById('minecordRegisteredGames')) return;
  const card = document.createElement('section');
  card.id = 'minecordRegisteredGames';
  card.className = 'settingsGroup mcRegisteredGames';
  card.setAttribute('aria-labelledby', 'minecordRegisteredGamesTitle');
  card.innerHTML = '<h3 id="minecordRegisteredGamesTitle">Registered Games</h3>' +
    '<p id="minecordRegisteredGamesHelp"></p>' +
    '<div id="minecordRegisteredGamesControls"></div>' +
    '<p id="minecordRegisteredGamesStatus" role="status"></p>';
  panel.append(card);
  const help = card.querySelector('#minecordRegisteredGamesHelp');
  const controls = card.querySelector('#minecordRegisteredGamesControls');
  const status = card.querySelector('#minecordRegisteredGamesStatus');
  async function enableDesktop() {
    help.textContent = 'Checking whether this MineCord build supports Registered Games…';
    try {
      const supported = await window.__TAURI__.core.invoke('detect_registered_games', { games: [] });
      if (!Array.isArray(supported) || supported.length !== 0) throw new Error('Unsupported');
    } catch {
      help.textContent = 'Update the MineCord desktop app to use Registered Games on Windows. This build does not scan for registered games.';
      return;
    }
    nativeAvailable = true;
    help.textContent = 'Choose which games MineCord can detect on this Windows device. Choices are off by default and saved only on this device for this account. With “Enable MineCord Rich Presence” on, only accepted friends can see supported game activity. MineCord does not send file paths or process names.';
    const choices = document.createElement('fieldset');
    choices.className = 'mcRegisteredGamesChoices';
    const legend = document.createElement('legend');
    legend.textContent = 'Games to detect';
    choices.append(legend);
    function refresh() {
      const account = currentAccount();
      const selected = window.minecordRegisteredGamesFor(account);
      choices.disabled = !validAccount(account);
      for (const input of choices.querySelectorAll('input[value]')) input.checked = selected.includes(input.value);
    }
    for (const [id, label] of Object.entries(catalog)) {
      const row = document.createElement('label');
      row.className = 'mcRegisteredGamesChoice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = id;
      checkbox.addEventListener('change', () => {
        const accountId = currentAccount();
        const ids = new Set(window.minecordRegisteredGamesFor(accountId));
        if (checkbox.checked) ids.add(id);
        else ids.delete(id);
        if (!save(storage, accountId, [...ids])) {
          refresh();
          status.textContent = 'Could not save on this device. Your game choices did not change.';
          return;
        }
        const saved = window.minecordRegisteredGamesFor(accountId);
        refresh();
        status.textContent = label + (saved.includes(id) ? ' enabled on this device.' : ' disabled on this device.');
        window.dispatchEvent(new CustomEvent('minecord:registered-games-change', { detail: { accountId, ids: saved } }));
      });
      row.append(checkbox, document.createTextNode(label));
      choices.append(row);
    }
    controls.append(choices);
    const refreshOnSettings = event => {
      if (!event.target.closest('#profileBtn, [data-settings-category=activity], [aria-label="Open settings"]')) return;
      status.textContent = '';
      refresh();
    };
    document.addEventListener('click', refreshOnSettings, true);
    document.getElementById('settingsCategory')?.addEventListener('change', refresh);
    window.addEventListener('storage', event => {
      const accountId = currentAccount();
      if (!validAccount(accountId) || (event.key !== null && event.key !== storagePrefix + accountId)) return;
      refresh();
      window.dispatchEvent(new CustomEvent('minecord:registered-games-change', {
        detail: { accountId, ids: window.minecordRegisteredGamesFor(accountId) }
      }));
    });
    refresh();
    const accountId = currentAccount();
    if (validAccount(accountId)) window.dispatchEvent(new CustomEvent('minecord:registered-games-change', {
      detail: { accountId, ids: window.minecordRegisteredGamesFor(accountId) }
    }));
  }
  if (desktop) void enableDesktop();
  else {
    help.textContent = 'Registered Games is available in supported MineCord desktop builds on Windows. This device does not scan for games. You can still choose whether to show supported game activity using the Rich Presence setting.';
  }

  const connections = document.getElementById('settingsPanelMinecraft');
  if (connections) {
    const note = document.createElement('p');
    note.className = 'mcRegisteredConnectionsNote muted';
    note.textContent = 'Linking a Minecraft account identifies your Minecraft profile. It does not share what you’re playing on a console.';
    const introduction = Array.from(connections.children).find(node => node.tagName === 'P');
    if (introduction) introduction.after(note);
    else connections.prepend(note);
  }
})();
