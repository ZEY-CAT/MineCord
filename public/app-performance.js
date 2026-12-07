/* Local appearance/performance preferences. No requests or account sync. */
(() => {
  'use strict';
  const KEY = 'minecord.web.performance.v1';
  const modes = {
    performance: 'Simpler backgrounds and effects, with decorative motion reduced.',
    balanced: 'The regular look with a lighter dialog blur.',
    quality: 'Full visual effects. System reduced motion still takes priority.',
  };
  const defaults = { mode: 'balanced', reduceMotion: false };
  const normalize = value => ({
    mode: value && Object.hasOwn(modes, value.mode) ? value.mode : defaults.mode,
    reduceMotion: value?.reduceMotion === true,
  });
  const read = () => {
    try { return normalize(JSON.parse(window.localStorage.getItem(KEY))); }
    catch { return normalize(null); }
  };
  const system = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let settings = read();
  let mode, motion, detail, systemNote;
  const apply = () => {
    document.documentElement.dataset.mcPerformance = settings.mode;
    document.documentElement.dataset.mcReducedMotion = String(settings.reduceMotion || system?.matches || false);
    if (!mode) return;
    mode.value = settings.mode;
    motion.checked = settings.reduceMotion;
    detail.textContent = modes[settings.mode];
    systemNote.textContent = system?.matches ? 'Reduced motion is enabled by your system.' : '';
  };
  const update = value => {
    settings = normalize(value);
    try { window.localStorage.setItem(KEY, JSON.stringify(settings)); }
    catch { /* Apply for this page when storage is unavailable. */ }
    apply();
  };
  const mount = document.querySelector('#settingsPanelAccount .settingsAccountLayout');
  if (mount) {
    const section = document.createElement('section');
    section.className = 'settingsGroup mcPerformanceSettings';
    section.setAttribute('aria-labelledby', 'mcPerformanceTitle');
    section.innerHTML = `
      <h3 id="mcPerformanceTitle">Performance</h3>
      <label class="mcAppearanceRow" for="mcPerformanceMode">Visual mode
        <select id="mcPerformanceMode" aria-describedby="mcPerformanceDetail">
          <option value="performance">Performance</option>
          <option value="balanced">Balanced</option>
          <option value="quality">Quality</option>
        </select>
      </label>
      <p id="mcPerformanceDetail" class="muted"></p>
      <label class="mcPerformanceMotion">
        <input id="mcPerformanceMotion" type="checkbox" aria-describedby="mcPerformanceSystem">
        Always reduce motion in MineCord
      </label>
      <p id="mcPerformanceSystem" class="muted" role="status"></p>
      <p class="muted">These preferences stay in this browser.</p>`;
    if (mount.firstElementChild) mount.firstElementChild.after(section);
    else mount.append(section);
    mode = section.querySelector('#mcPerformanceMode');
    motion = section.querySelector('#mcPerformanceMotion');
    detail = section.querySelector('#mcPerformanceDetail');
    systemNote = section.querySelector('#mcPerformanceSystem');
    mode.addEventListener('change', () => update({ ...settings, mode: mode.value }));
    motion.addEventListener('change', () => update({ ...settings, reduceMotion: motion.checked }));
  }
  if (typeof system?.addEventListener === 'function') system.addEventListener('change', apply);
  else system?.addListener?.(apply);
  window.addEventListener('storage', event => {
    if (event.key === KEY || event.key === null) {
      settings = read();
      apply();
    }
  });
  apply();
})();
