(function () {
  'use strict';
  const m = window.MineCordConsolePreview;
  const tabs = document.getElementById('tabs');
  const directory = document.getElementById('directory');
  const thread = document.getElementById('thread');
  const title = document.getElementById('thread-title');
  const messages = document.getElementById('messages');
  const close = document.getElementById('close-thread');
  const gate = m.createInputGate();
  let state = m.initialState();
  let renderedTab = -1;
  let padIndex = null;
  let frame = null;

  function button(text, click) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.addEventListener('click', click);
    return element;
  }
  function navigate(action) {
    const next = m.move(state, action);
    if (next === state) return;
    state = next;
    render(true);
  }
  function render(focus) {
    const tab = m.tabs[state.tab];
    for (const [index, element] of Array.from(tabs.children).entries()) {
      if (index === state.tab) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
    }
    if (renderedTab !== state.tab) {
      renderedTab = state.tab;
      directory.replaceChildren(...m.data[tab].map((entry, row) => button(entry.name, () => {
        state = { ...state, row, pane: 'thread' };
        render(true);
      })));
    }
    thread.hidden = state.pane !== 'thread';
    if (state.pane === 'thread') {
      const entry = m.data[tab][state.row];
      title.textContent = entry.name;
      messages.replaceChildren(...(entry.messages.length ? entry.messages : [['', 'No messages yet.']]).map(([author, body]) => {
        const item = document.createElement('li');
        item.textContent = author ? author + ': ' + body : body;
        return item;
      }));
    }
    if (!focus) return;
    if (state.pane === 'tabs') tabs.children[state.tab]?.focus();
    else if (state.pane === 'directory') directory.children[state.row]?.focus();
    else close.focus();
  }

  for (const [tab, name] of m.tabs.entries()) tabs.append(button(name, () => {
    state = { tab, row: 0, pane: 'directory' };
    render(true);
  }));
  close.addEventListener('click', () => navigate('back'));
  document.addEventListener('focusin', (event) => {
    const tab = Array.from(tabs.children).indexOf(event.target);
    if (tab >= 0) {
      if (tab !== state.tab) { state = { tab, row: 0, pane: 'tabs' }; render(false); }
      else if (state.pane !== 'tabs') { state = { ...state, pane: 'tabs' }; render(false); }
    }
    const row = Array.from(directory.children).indexOf(event.target);
    if (row >= 0 && (state.row !== row || state.pane !== 'directory')) {
      state = { ...state, row, pane: 'directory' };
      render(false);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const keys = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Escape: 'back' };
    // Enter/Space are native button activation and should not fire twice.
    if (!keys[event.key]) return;
    event.preventDefault();
    navigate(keys[event.key]);
  });
  function stop() {
    if (frame != null) window.cancelAnimationFrame(frame);
    frame = null;
    padIndex = null;
    gate.reset();
  }
  function sample(now) {
    frame = null;
    if (document.hidden || !document.hasFocus()) return stop();
    const pads = Array.from(navigator.getGamepads?.() ?? []);
    const available = (pad) => pad?.connected && pad.mapping === 'standard';
    const current = padIndex == null ? null : pads[padIndex];
    const pad = available(current) ? current : pads.find(available) ?? null;
    if (!pad) return stop();
    if (pad.index !== padIndex) { padIndex = pad.index; gate.reset(); }
    const action = gate.sample(m.gamepadAction(pad), now);
    if (action) navigate(action);
    frame = window.requestAnimationFrame(sample);
  }
  function start() {
    if (frame == null && !document.hidden && document.hasFocus()) frame = window.requestAnimationFrame(sample);
  }
  window.addEventListener('gamepadconnected', start);
  window.addEventListener('gamepaddisconnected', () => { stop(); start(); });
  window.addEventListener('blur', stop);
  window.addEventListener('focus', start);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  render(false);
  start();
})();
