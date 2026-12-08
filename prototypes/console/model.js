(function (root, create) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = create();
  else root.MineCordConsolePreview = create();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const tabs = Object.freeze(['Servers', 'Friends', 'Inbox']);
  const data = Object.freeze({
    Servers: Object.freeze([
      { id: 'welcome', name: '# welcome', messages: [['Demo Guide', 'Welcome to the MineCord controller preview.']] },
      { id: 'builds', name: '# builds', messages: [['Demo Builder', 'The bridge is finished!'], ['Demo Guide', 'Meet by the lighthouse.']] },
    ]),
    Friends: Object.freeze([
      { id: 'friend-ember', name: 'Ember (demo)', messages: [['Ember', 'Want to build later?']] },
      { id: 'friend-river', name: 'River (demo)', messages: [] },
    ]),
    Inbox: Object.freeze([
      { id: 'inbox-builders', name: 'Builders group (demo)', messages: [['Demo Builder', 'I saved some materials for tomorrow.']] },
    ]),
  });

  const initialState = () => ({ tab: 0, row: 0, pane: 'tabs' });
  const bound = (value, count) => Math.max(0, Math.min(count - 1, value));

  function move(state, action) {
    if (state.pane === 'thread') return action === 'back' ? { ...state, pane: 'directory' } : state;
    if (state.pane === 'tabs') {
      if (action === 'left' || action === 'right') {
        const next = bound(state.tab + (action === 'left' ? -1 : 1), tabs.length);
        return next === state.tab ? state : { ...state, tab: next, row: 0 };
      }
      if (action === 'confirm' || action === 'down') return { ...state, pane: 'directory' };
      return state;
    }
    if (state.pane === 'directory') {
      if ((action === 'up' && state.row === 0) || action === 'back') return { ...state, pane: 'tabs' };
      if (action === 'up' || action === 'down') {
        const next = bound(state.row + (action === 'up' ? -1 : 1), data[tabs[state.tab]].length);
        return next === state.row ? state : { ...state, row: next };
      }
      if (action === 'confirm' || action === 'right') return { ...state, pane: 'thread' };
    }
    return state;
  }

  function gamepadAction(pad) {
    if (pad?.mapping !== 'standard') return null;
    const down = (index) => pad?.buttons?.[index]?.pressed === true;
    const x = pad?.axes?.[0] ?? 0, y = pad?.axes?.[1] ?? 0;
    if (down(1)) return 'back';
    if (down(0)) return 'confirm';
    if (down(12)) return 'up';
    if (down(13)) return 'down';
    if (down(14)) return 'left';
    if (down(15)) return 'right';
    if (Math.max(Math.abs(x), Math.abs(y)) < 0.65) return null;
    return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'up' : 'down');
  }

  function createInputGate({ delay = 350, step = 110 } = {}) {
    let held = null, next = 0, needsNeutral = true;
    return {
      reset() { held = null; next = 0; needsNeutral = true; },
      sample(button, time) {
        if (button == null) { held = null; needsNeutral = false; return null; }
        if (needsNeutral || !Number.isFinite(time)) return null;
        if (held !== button) {
          held = button;
          next = time + delay;
          if (button === 'confirm' || button === 'back') needsNeutral = true;
          return button;
        }
        if (time >= next && button !== 'confirm' && button !== 'back') { next = time + step; return button; }
        return null;
      },
    };
  }

  return { tabs, data, initialState, move, gamepadAction, createInputGate };
});
