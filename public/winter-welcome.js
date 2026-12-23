/* Browser-local preferences; no account state or network requests. */
(() => {
  'use strict';
  const mount = document.querySelector('#settingsPanelAccount .settingsAccountLayout');
  if (!mount) return;
  const key = 'minecord.web.winter-welcome.v1';
  const themes = new Set(['night', 'frost', 'off']);
  const normalize = value => ({
    theme: themes.has(value?.theme) ? value.theme : 'night',
    snow: value?.snow === true,
  });
  const read = () => {
    try { return normalize(JSON.parse(localStorage.getItem(key))); }
    catch { return normalize(null); }
  };
  let state = read();
  const section = document.createElement('section');
  section.className = 'settingsGroup';
  section.setAttribute('aria-labelledby', 'mcWinterSettingsTitle');
  section.innerHTML = `
    <h3 id="mcWinterSettingsTitle">Winter Welcome</h3>
    <label class="mcAppearanceRow" for="mcWinterTheme">Welcome card theme
      <select id="mcWinterTheme">
        <option value="night">Winter Night</option>
        <option value="frost">Daylight Frost</option>
        <option value="off">Hide welcome card</option>
      </select>
    </label>
    <label class="mcPerformanceMotion">
      <input id="mcWinterSnow" type="checkbox" aria-describedby="mcWinterMotionNote">
      Animate snowfall
    </label>
    <p id="mcWinterMotionNote" class="muted">Only affects the welcome card in this browser. Reduced-motion and Performance settings always take priority.</p>
    <button id="mcWinterSettingsOpen" type="button">Explore Winter 2026</button>`;
  const sibling = mount.querySelector('.mcPerformanceSettings');
  if (sibling) sibling.after(section);
  else mount.append(section);
  const theme = section.querySelector('#mcWinterTheme');
  const snow = section.querySelector('#mcWinterSnow');
  const dialog = document.createElement('dialog');
  dialog.id = 'mcWinterEvent';
  dialog.className = 'mcWinterEvent';
  dialog.setAttribute('aria-labelledby', 'mcWinterEventTitle');
  dialog.innerHTML = `
    <div class="mcWinterEventHeading">
      <div><p class="mcWinterEyebrow">SEASONAL EVENT · 2026</p>
        <h2 id="mcWinterEventTitle">Winter in MineCord</h2></div>
      <button id="mcWinterClose" type="button" autofocus aria-label="Close winter event">Close</button>
    </div>
    <p>Bring a little winter to your conversations. These decorations stay on this device and do not change your account or messages.</p>
    <div class="mcWinterEventPreview" aria-hidden="true">❄ &nbsp; Winter Welcome &nbsp; ❄</div>
    <label for="mcWinterEventTheme">Welcome card theme
      <select id="mcWinterEventTheme">
        <option value="night">Winter Night</option>
        <option value="frost">Daylight Frost</option>
        <option value="off">Hide welcome card</option>
      </select>
    </label>
    <label><input type="checkbox" id="mcWinterEventSnow"> Animate snowfall</label>
    <p class="muted">System reduced motion and Performance settings still take priority. No MineCreds or reward is granted by changing decorations.</p>
    <section class="mcWinterPetGuide"><h3>Dress your companion for winter</h3><p>Open <strong>Companion Pets → Accessory</strong> and pick the free Winter Scarf or Snowflake Charm. Your pet preference syncs with your signed-in account.</p></section>`;
  document.querySelector('.app').append(dialog);
  const eventTheme = dialog.querySelector('#mcWinterEventTheme');
  const eventSnow = dialog.querySelector('#mcWinterEventSnow');
  const launchers = [document.querySelector('#mcWinterOpen'), section.querySelector('#mcWinterSettingsOpen')];
  let opener = null;
  launchers.forEach(launcher => launcher?.addEventListener('click', () => {
    if (dialog.open || document.querySelector('.app').inert) return;
    opener = launcher;
    dialog.showModal();
  }));
  dialog.querySelector('#mcWinterClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (opener?.getClientRects().length && !document.querySelector('.app').inert) opener.focus();
    opener = null;
  });
  new MutationObserver(() => {
    if (document.querySelector('.app').inert && dialog.open) dialog.close();
  }).observe(document.querySelector('.app'), { attributes:true, attributeFilter:['inert'] });
  function apply() {
    document.documentElement.dataset.mcWinterTheme = state.theme;
    document.documentElement.dataset.mcWinterSnow = String(state.snow);
    theme.value = state.theme;
    snow.checked = state.snow;
    snow.disabled = state.theme === 'off';
    eventTheme.value = state.theme;
    eventSnow.checked = state.snow;
    eventSnow.disabled = state.theme === 'off';
  }
  function update(value) {
    state = normalize(value);
    try { localStorage.setItem(key, JSON.stringify(state)); }
    catch { /* Keep the preference for the current page. */ }
    apply();
  }
  theme.addEventListener('change', () => update({ ...state, theme: theme.value }));
  snow.addEventListener('change', () => update({ ...state, snow: snow.checked }));
  eventTheme.addEventListener('change', () => update({ ...state, theme: eventTheme.value }));
  eventSnow.addEventListener('change', () => update({ ...state, snow: eventSnow.checked }));
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      state = read();
      apply();
    }
  });
  // Prevent even offscreen decoration from animating while the page is not in use.
  const reflectVisibility = () => {
    document.documentElement.dataset.mcWinterInactive = String(document.hidden);
  };
  document.addEventListener('visibilitychange', reflectVisibility);
  reflectVisibility();
  apply();
})();
