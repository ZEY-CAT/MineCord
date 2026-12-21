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
    <p id="mcWinterMotionNote" class="muted">Only affects the welcome card in this browser. Reduced-motion and Performance settings always take priority.</p>`;
  const sibling = mount.querySelector('.mcPerformanceSettings');
  if (sibling) sibling.after(section);
  else mount.append(section);
  const theme = section.querySelector('#mcWinterTheme');
  const snow = section.querySelector('#mcWinterSnow');
  function apply() {
    document.documentElement.dataset.mcWinterTheme = state.theme;
    document.documentElement.dataset.mcWinterSnow = String(state.snow);
    theme.value = state.theme;
    snow.checked = state.snow;
    snow.disabled = state.theme === 'off';
  }
  function update(value) {
    state = normalize(value);
    try { localStorage.setItem(key, JSON.stringify(state)); }
    catch { /* Keep the preference for the current page. */ }
    apply();
  }
  theme.addEventListener('change', () => update({ ...state, theme: theme.value }));
  snow.addEventListener('change', () => update({ ...state, snow: snow.checked }));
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
