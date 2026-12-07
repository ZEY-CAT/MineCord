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
const horizontalTabs = window.matchMedia('(max-width: 480px)');
const controller = createPrototypeController();
let activePad = null;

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
    activeTab.focus();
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
document.addEventListener('keydown', event => {
  const input = keys[event.key];
  if (!input) return;
  event.preventDefault();
  move(input);
});

function signature(pad) {
  return pad ? `${pad.index}:${pad.id}` : null;
}

function resetController() {
  controller.reset();
  if (activePad !== null) {
    activePad = null;
    controllerStatus.textContent = 'Press a button on a connected controller to begin.';
  }
}

function pollGamepad(now) {
  let gamepad = null;
  try {
    if (!document.hidden && document.hasFocus()) {
      const pads = Array.from(navigator.getGamepads?.() || [])
        .filter(pad => pad?.connected && pad.mapping === 'standard');
      gamepad = pads.find(pad => signature(pad) === activePad) || pads[0] || null;
    }
  } catch {}

  const selected = signature(gamepad);
  if (selected !== activePad) {
    controller.reset();
    activePad = selected;
    controllerStatus.textContent = activePad !== null
      ? 'Controller connected.'
      : 'Press a button on a connected controller to begin.';
  }
  const input = controller.update(gamepad, now);
  if (input) move(input);
  requestAnimationFrame(pollGamepad);
}

document.addEventListener('visibilitychange', resetController);
window.addEventListener('blur', resetController);
window.addEventListener('gamepaddisconnected', event => {
  if (signature(event.gamepad) === activePad) resetController();
});
requestAnimationFrame(pollGamepad);
