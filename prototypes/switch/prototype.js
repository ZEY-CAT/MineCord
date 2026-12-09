'use strict';

const screens = {
  Friends: [
    ['Alex', 'Alex is online.'],
    ['Sam', 'Sam is away.']
  ],
  Channels: [
    ['# general', ['Alex: Anyone building tonight?', 'Sam: I will be at the village.', 'Alex: Meet by the fountain.', 'Sam: Bringing spare materials.']],
    ['# builds', ['Sam: The village bridge is complete.', 'Alex: The next step is adding lanterns.']]
  ],
  Activity: [
    ['Nintendo Switch', 'Preview: Playing on Nintendo Switch (manual).'],
    ['Nintendo Switch 2', 'Preview: Playing on Nintendo Switch 2 (manual).'],
    ['Clear status', 'Preview: Manual status cleared.']
  ]
};

const tabs = [...document.querySelectorAll('[data-screen]')];
const items = document.querySelector('#items');
const detail = document.querySelector('#detail');
const controllerStatus = document.querySelector('#controller-status');
let activeTab = tabs[0];
let openChannelRow = null;
let channelMessages = [];
let messageIndex = 0;

function renderMessage() {
  detail.textContent = `Message ${messageIndex + 1} of ${channelMessages.length} · ${channelMessages[messageIndex]}`;
}

function closeChannel(restoreFocus = false) {
  const row = openChannelRow;
  openChannelRow = null;
  channelMessages = [];
  detail.textContent = '';
  detail.removeAttribute('tabindex');
  if (restoreFocus && row && items.contains(row)) row.focus();
}

function selectRow(row, content) {
  if (!Array.isArray(content)) { detail.textContent = content; return; }
  openChannelRow = row;
  channelMessages = content;
  messageIndex = 0;
  detail.setAttribute('tabindex', '0');
  renderMessage();
  detail.focus();
}
const FIRST_REPEAT_MS = 350;
const REPEAT_MS = 125;
const STICK_TRIGGER = 0.65;
const STICK_RELEASE = 0.45;
let heldDirection = '';
let stickDirection = '';
let repeatAt = 0;
let primaryHeld = false;
let secondaryHeld = false;
let waitForNeutral = true;
const horizontalTabs = window.matchMedia('(max-width: 480px)');
const displayMode = document.querySelector('#display-mode');
const displayModes = new Set(['automatic', 'handheld', 'tv']);
let layout = 'automatic';

if (displayMode) displayMode.addEventListener('change', () => {
  layout = displayModes.has(displayMode.value) ? displayMode.value : 'automatic';
  document.documentElement.dataset.displayMode = layout;
});

function usesHorizontalTabs() {
  return layout === 'handheld' || (layout === 'automatic' && horizontalTabs.matches);
}
let activeController = null;
let lastFocus = null;
let frame = null;

function isNavigationButton(element) {
  return tabs.includes(element) || [...items.children].includes(element);
}

function openScreen(tab, focusItems = true) {
  activeTab.removeAttribute('aria-current');
  activeTab = tab;
  activeTab.setAttribute('aria-current', 'page');
  const screen = tab.dataset.screen;
  document.querySelector('#screen-title').textContent = screen;
  closeChannel();
  items.replaceChildren(...screens[screen].map(([label, content]) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => selectRow(button, content);
    return button;
  }));
  if (focusItems) items.firstElementChild.focus();
}

for (const tab of tabs) tab.onclick = () => openScreen(tab);
openScreen(activeTab, false);

function move(input) {
  const focused = document.activeElement;
  if (focused === detail && openChannelRow) {
    if (input === 'back') return closeChannel(true);
    const step = input === 'up' ? -1 : input === 'down' ? 1 : 0;
    const next = Math.min(channelMessages.length - 1, Math.max(0, messageIndex + step));
    if (next !== messageIndex) { messageIndex = next; renderMessage(); }
    return;
  }
  if (!focused && openChannelRow && lastFocus === detail) { detail.focus(); return; }
  const inTabs = tabs.includes(focused);
  const inItems = items.contains(focused);
  if (!inTabs && !inItems) {
    (isNavigationButton(lastFocus) ? lastFocus : activeTab).focus();
    return;
  }
  if (input === 'select') return focused.click();
  const compact = usesHorizontalTabs();
  if (input === 'back' || (inItems && (compact ? input === 'up' && focused === items.firstElementChild : input === 'left'))) {
    activeTab.focus();
    return;
  }
  if (inTabs && input === (compact ? 'down' : 'right')) return openScreen(focused);
  const directions = inTabs && compact ? ['left', 'right'] : ['up', 'down'];
  const direction = directions.indexOf(input);
  if (direction < 0) return;
  const group = inTabs ? tabs : [...items.children];
  const index = group.indexOf(focused);
  group[(index + (direction === 0 ? -1 : 1) + group.length) % group.length].focus();
}

const keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'back' };
document.addEventListener('focusin', event => {
  if (isNavigationButton(event.target) || (event.target === detail && openChannelRow)) lastFocus = event.target;
});
document.addEventListener('keydown', event => {
  // Do not swallow the native arrow keys in the browser preview's select.
  if (event.target === displayMode && displayMode) return;
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
      !Object.prototype.hasOwnProperty.call(keys, event.key)) return;
  const input = keys[event.key];
  event.preventDefault();
  move(input);
});

function canPoll() {
  return !document.hidden && document.hasFocus();
}

function schedulePoll() {
  if (frame === null && canPoll()) frame = requestAnimationFrame(pollGamepad);
}

function resetInput() {
  waitForNeutral = true;
  heldDirection = '';
  stickDirection = '';
  repeatAt = 0;
  primaryHeld = secondaryHeld = false;
}

function readDirection(gamepad) {
  const pressed = index => Boolean(gamepad.buttons[index]?.pressed);
  const x = gamepad.axes[0] || 0;
  const y = gamepad.axes[1] || 0;
  const axes = { left: -x, right: x, up: -y, down: y };
  // Keep the current stick direction through moderate jitter and diagonals.
  if (!stickDirection || axes[stickDirection] < STICK_RELEASE) {
    stickDirection = Math.max(Math.abs(x), Math.abs(y)) < STICK_TRIGGER ? ''
      : Math.abs(x) > Math.abs(y) ? x < 0 ? 'left' : 'right' : y < 0 ? 'up' : 'down';
  }
  if ([12, 13, 14, 15].some(pressed)) {
    if (pressed(12) !== pressed(13)) return pressed(12) ? 'up' : 'down';
    if (pressed(14) !== pressed(15)) return pressed(14) ? 'left' : 'right';
    return '';
  }
  return stickDirection;
}

function pollGamepad(now) {
  frame = null;
  if (!canPoll()) {
    resetInput();
    return;
  }
  let pads = [];
  try {
    pads = Array.from(navigator.getGamepads?.() || [])
      .filter(pad => pad?.connected && pad.mapping === 'standard');
  } catch {}

  const identity = pad => `${pad.index}:${pad.id}`;
  const gamepad = pads.find(pad => identity(pad) === activeController) || pads[0];
  const nextController = gamepad ? identity(gamepad) : null;
  if (nextController !== activeController) {
    activeController = nextController;
    resetInput();
    controllerStatus.textContent = gamepad
      ? 'Controller connected. Release held controls before navigating.'
      : 'Press a button on a connected controller to begin.';
  }
  if (gamepad) {
    const direction = readDirection(gamepad);
    const primary = Boolean(gamepad.buttons[0]?.pressed);
    const secondary = Boolean(gamepad.buttons[1]?.pressed);
    const selectEdge = primary && !primaryHeld;
    const backEdge = secondary && !secondaryHeld;
    primaryHeld = primary;
    secondaryHeld = secondary;
    if (waitForNeutral) {
      const anyDirectionButton = [12, 13, 14, 15].some(index => gamepad.buttons[index]?.pressed);
      const stickAtRest = gamepad.axes.slice(0, 2).every(axis => Math.abs(axis) < STICK_RELEASE);
      if (!anyDirectionButton && stickAtRest && !primary && !secondary) {
        waitForNeutral = false;
        controllerStatus.textContent = 'Controller connected.';
      }
    } else if (primary || secondary) {
      heldDirection = '';
      // An overlapping confirmation is discarded, never deferred until release.
      if (!direction && !(primary && secondary)) {
        if (selectEdge) move('select');
        if (backEdge) move('back');
      }
    } else if (direction !== heldDirection) {
      heldDirection = direction;
      if (direction) {
        move(direction);
        repeatAt = now + FIRST_REPEAT_MS;
      }
    } else if (direction && now >= repeatAt) {
      move(direction);
      // After a slow frame, repeat once, never catch up in a burst.
      repeatAt = now + REPEAT_MS;
    }
  }
  schedulePoll();
}

function handleFocusChange() {
  resetInput();
  if (!canPoll() && frame !== null) {
    cancelAnimationFrame(frame);
    frame = null;
  }
  schedulePoll();
}
document.addEventListener('visibilitychange', handleFocusChange);
window.addEventListener('blur', handleFocusChange);
window.addEventListener('focus', handleFocusChange);
window.addEventListener('gamepaddisconnected', event => {
  const pad = event.gamepad;
  if (activeController === `${pad.index}:${pad.id}`) {
    activeController = null;
    resetInput();
    controllerStatus.textContent = 'Press a button on a connected controller to begin.';
  }
});
schedulePoll();
