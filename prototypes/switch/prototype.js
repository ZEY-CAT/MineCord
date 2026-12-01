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
let controllerConnected = false;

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
  if (input === 'back' || (input === 'left' && inItems)) return activeTab.focus();
  if (input === 'right' && inTabs) return openScreen(focused);
  if (input !== 'up' && input !== 'down') return;
  const group = inTabs ? tabs : [...items.children];
  const index = group.indexOf(focused);
  group[(index + (input === 'up' ? -1 : 1) + group.length) % group.length].focus();
}

const keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'back' };
document.addEventListener('keydown', event => {
  const input = keys[event.key];
  if (!input) return;
  event.preventDefault();
  move(input);
});

function pollGamepad() {
  const gamepad = document.hidden ? null : Array.from(navigator.getGamepads?.() || [])
    .find(pad => pad?.connected && pad.mapping === 'standard');
  if (Boolean(gamepad) !== controllerConnected) {
    controllerConnected = Boolean(gamepad);
    controllerStatus.textContent = controllerConnected
      ? 'Controller connected.'
      : 'Press a button on a connected controller to begin.';
  }
  const pressed = index => gamepad?.buttons[index]?.pressed;
  const input = pressed(12) || gamepad?.axes[1] < -0.65 ? 'up'
    : pressed(13) || gamepad?.axes[1] > 0.65 ? 'down'
      : pressed(14) || gamepad?.axes[0] < -0.65 ? 'left'
        : pressed(15) || gamepad?.axes[0] > 0.65 ? 'right'
          : pressed(0) ? 'select' : pressed(1) ? 'back' : '';
  if (input && input !== previousInput) move(input);
  previousInput = input;
  requestAnimationFrame(pollGamepad);
}

requestAnimationFrame(pollGamepad);
