'use strict';

const screens = {
  Friends: [
    ['Alex', 'Alex is online.'],
    ['Sam', 'Sam is away.']
  ],
  Channels: [
    ['# general', 'Alex: Anyone building tonight?'],
    ['# builds', 'Sam: The village bridge is complete.']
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
let previousInput = '';
let waitForNeutral = true;
const horizontalTabs = window.matchMedia('(max-width: 480px)');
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
  detail.textContent = '';
  items.replaceChildren(...screens[screen].map(([label, content]) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => { detail.textContent = content; };
    return button;
  }));
  if (focusItems) items.firstElementChild.focus();
}

for (const tab of tabs) tab.onclick = () => openScreen(tab);
openScreen(activeTab, false);

function move(input) {
  const focused = document.activeElement;
  const inTabs = tabs.includes(focused);
  const inItems = items.contains(focused);
  if (!inTabs && !inItems) {
    (isNavigationButton(lastFocus) ? lastFocus : activeTab).focus();
    return;
  }
  if (input === 'select') return focused.click();
  const compact = horizontalTabs.matches;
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
  if (isNavigationButton(event.target)) lastFocus = event.target;
});
document.addEventListener('keydown', event => {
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
  previousInput = '';
}

function pollGamepad() {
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
    const pressed = index => gamepad.buttons[index]?.pressed;
    const input = pressed(12) || gamepad.axes[1] < -0.65 ? 'up'
      : pressed(13) || gamepad.axes[1] > 0.65 ? 'down'
        : pressed(14) || gamepad.axes[0] < -0.65 ? 'left'
          : pressed(15) || gamepad.axes[0] > 0.65 ? 'right'
            : pressed(0) ? 'select' : pressed(1) ? 'back' : '';
    if (!input && waitForNeutral) {
      waitForNeutral = false;
      controllerStatus.textContent = 'Controller connected.';
    }
    if (!waitForNeutral && input && input !== previousInput) move(input);
    previousInput = input;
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
