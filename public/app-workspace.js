'use strict';
(() => {
  const APPEARANCE_KEY = 'minecord.appearance.v1';
  const MEMBERS_KEY = 'minecord.members-panel.v1';
  const appearances = new Set(['dark', 'light', 'system']);
  const appearanceValue = value => appearances.has(value) ? value : 'dark';
  const selectedAppearance = (value, prefersLight) => appearanceValue(value) === 'system'
    ? (prefersLight ? 'light' : 'dark') : appearanceValue(value);
  if (typeof module === 'object' && module.exports) module.exports = { appearanceValue, selectedAppearance };
  if (typeof document !== 'object') return;

  const doc = document;
  const app = doc.querySelector('.app');
  if (!app) return;
  const byId = id => doc.getElementById(id);
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const media = window.matchMedia('(prefers-color-scheme: light)');
  let appearance = appearanceValue(read(APPEARANCE_KEY));
  const applyAppearance = () => {
    doc.documentElement.dataset.mcAppearance = selectedAppearance(appearance, media.matches);
    const control = byId('mcAppearance');
    if (control) control.value = appearance;
  };
  applyAppearance();
  media.addEventListener?.('change', applyAppearance);
  byId('mcAppearance')?.addEventListener('change', event => {
    appearance = appearanceValue(event.target.value);
    write(APPEARANCE_KEY, appearance);
    applyAppearance();
  });
  window.addEventListener('storage', event => {
    if (event.key === APPEARANCE_KEY) { appearance = appearanceValue(event.newValue); applyAppearance(); }
    if (event.key === MEMBERS_KEY) { membersShown = event.newValue !== 'hidden'; renderMembersPanel(); }
  });

  const toggleMembers = byId('mcToggleMembers');
  let membersShown = read(MEMBERS_KEY) !== 'hidden';
  function renderMembersPanel() {
    const shown = membersShown;
    app.dataset.mcMembers = shown ? 'shown' : 'hidden';
    toggleMembers?.setAttribute('aria-expanded', String(shown));
    if (toggleMembers) toggleMembers.title = shown ? 'Hide members' : 'Show members';
  }
  toggleMembers?.addEventListener('click', () => {
    membersShown = !membersShown;
    write(MEMBERS_KEY, membersShown ? 'shown' : 'hidden');
    renderMembersPanel();
  });
  renderMembersPanel();

  function renderAudioControls() {
    const states = [
      { kind: 'mic', active: typeof muted !== 'undefined' && muted, on: 'Unmute microphone', off: 'Mute microphone' },
      { kind: 'headphones', active: typeof deafened !== 'undefined' && deafened, on: 'Undeafen', off: 'Deafen' }
    ];
    for (const {kind, active, on, off} of states) {
      for (const button of doc.querySelectorAll(`[data-mc-audio="${kind}"]`)) {
        button.setAttribute('aria-pressed', String(active));
        button.setAttribute('aria-label', active ? on : off);
        button.title = active ? on : off;
        if (kind === 'mic') button.querySelector('use')?.setAttribute('href', active ? '#icon-mute' : '#icon-mic');
      }
    }
  }
  for (const button of doc.querySelectorAll('[data-mc-audio]')) button.addEventListener('click', () => {
    byId(button.dataset.mcAudio === 'mic' ? 'muteBtn' : 'deafenBtn')?.click();
    renderAudioControls();
  });
  const callControls = new MutationObserver(renderAudioControls);
  for (const id of ['muteBtn', 'deafenBtn']) {
    const button = byId(id);
    if (button) callControls.observe(button, { attributes: true, attributeFilter: ['aria-pressed'] });
  }
  if (byId('callBar')) callControls.observe(byId('callBar'), { attributes:true, attributeFilter:['class', 'hidden'] });
  renderAudioControls();
})();
