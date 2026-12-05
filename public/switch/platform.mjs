/*
 * Browser controller support for the MineCord TV-layout prototype.
 * The standard Web Gamepad mapping is not an official console integration.
 */
const FOCUSABLE = '[data-tv-focusable],button,a[href],input:not([type=hidden]),select,textarea,[tabindex]';
const DIRECTIONS = new Map([
  ['ArrowLeft', 'left'], ['ArrowRight', 'right'], ['ArrowUp', 'up'], ['ArrowDown', 'down']
]);
const AXIS_THRESHOLD = 0.58;
const AXIS_RELEASE = 0.39;
const FIRST_REPEAT_MS = 390;
const NEXT_REPEAT_MS = 120;

function eligible(element, view) {
  if (!element || element.disabled || element.getAttribute?.('aria-disabled') === 'true'
      || element.closest?.('[hidden],[inert],[aria-hidden=true]')
      || (element.hasAttribute?.('tabindex') && element.tabIndex < 0)) return false;
  const style = view?.getComputedStyle?.(element);
  if (style?.visibility === 'hidden' || style?.visibility === 'collapse' || style?.display === 'none') return false;
  const bounds = element.getBoundingClientRect?.();
  return !!bounds && bounds.width > 0 && bounds.height > 0;
}

function editable(element) {
  return !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName || ''));
}

/** Choose the closest meaningful neighbor in the requested half-plane. */
export function directionalNeighbor(from, candidates, direction) {
  if (!DIRECTION_VALUES.has(direction)) return null;
  const vertical = direction === 'up' || direction === 'down';
  const reverse = direction === 'left' || direction === 'up';
  const primary = vertical ? 'top' : 'left';
  const primarySize = vertical ? 'height' : 'width';
  const cross = vertical ? 'left' : 'top';
  const crossSize = vertical ? 'width' : 'height';
  const a = from.getBoundingClientRect();
  let neighbor = null;
  let best = Infinity;
  for (const candidate of candidates) {
    if (candidate === from) continue;
    const b = candidate.getBoundingClientRect();
    const delta = (b[primary] + b[primarySize] / 2) - (a[primary] + a[primarySize] / 2);
    const ahead = reverse ? -delta : delta;
    if (!Number.isFinite(ahead) || ahead <= 1) continue;
    const crossGap = Math.max(0, b[cross] - (a[cross] + a[crossSize]), a[cross] - (b[cross] + b[crossSize]));
    const drift = Math.abs((b[cross] + b[crossSize] / 2) - (a[cross] + a[crossSize] / 2));
    const score = ahead + crossGap * 2.5 + drift * 0.2;
    if (Number.isFinite(score) && score < best) {
      best = score;
      neighbor = candidate;
    }
  }
  return neighbor;
}
const DIRECTION_VALUES = new Set(DIRECTIONS.values());

function pressed(button) {
  return button?.pressed === true || (Number.isFinite(button?.value) && button.value >= 0.65);
}

function standardState(gamepad, held) {
  const {buttons = [], axes = []} = gamepad;
  const candidates = [['up', 12], ['down', 13], ['left', 14], ['right', 15]];
  const dpad = candidates.find(([direction, button]) => direction === held && pressed(buttons[button]))
    || candidates.find(([, button]) => pressed(buttons[button]));
  const [x, y] = [axes[0], axes[1]].map(value => Number.isFinite(value) ? value : 0);
  const projection = { left: -x, right: x, up: -y, down: y };
  let direction = dpad?.[0] ?? null;
  if (!direction && held && projection[held] >= AXIS_RELEASE) direction = held;
  if (!direction && Math.max(Math.abs(x), Math.abs(y)) >= AXIS_THRESHOLD) {
    direction = Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'up' : 'down');
  }
  return { direction, activate: pressed(buttons[0]), back: pressed(buttons[1]) };
}

function adapterState(input) {
  return {
    direction: DIRECTION_VALUES.has(input?.direction) ? input.direction : null,
    activate: input?.activate === true,
    back: input?.back === true
  };
}

/**
 * A future trusted host may explicitly supply a synchronous
 * platform.readController(): {direction?, activate?, back?} | undefined.
 * Nothing is discovered from global objects, paired devices, or private APIs.
 */
export function createControllerNavigation({
  root,
  window: view = globalThis.window,
  navigator = view?.navigator,
  platform,
  focusSelector = FOCUSABLE,
  onBack,
  requestFrame = view?.requestAnimationFrame?.bind(view),
  cancelFrame = view?.cancelAnimationFrame?.bind(view)
} = {}) {
  if (!root || typeof root.querySelectorAll !== 'function') throw new TypeError('A navigation root is required.');
  const doc = root.ownerDocument || view?.document;
  let running = false;
  let frame = null;
  let controller = null;
  let heldDirection = null;
  let nextRepeat = 0;
  let heldActivate = false;
  let heldBack = false;
  let keyboardDirection = null;
  let nextKeyboardRepeat = 0;

  function resetController() {
    controller = null;
    heldDirection = null;
    heldActivate = false;
    heldBack = false;
    nextRepeat = 0;
  }

  const activeElement = () => {
    const element = doc?.activeElement;
    return element && root.contains(element) ? element : null;
  };
  const candidates = () => [...root.querySelectorAll(focusSelector)].filter(element => eligible(element, view));
  function focus(element) {
    if (!element || typeof element.focus !== 'function') return false;
    if (element.hasAttribute?.('data-tv-focusable') && element.tabIndex < 0
        && !element.hasAttribute?.('tabindex')) element.setAttribute('tabindex', '0');
    element.focus();
    return !doc || doc.activeElement === element;
  }

  function move(direction) {
    if (!DIRECTION_VALUES.has(direction)) return false;
    const list = candidates();
    const current = activeElement();
    if (!list.includes(current)) return focus(list[0]);
    return focus(directionalNeighbor(current, list, direction));
  }
  function activate(source = 'manual') {
    const active = activeElement();
    if (!active) return focus(candidates()[0]);
    if (!eligible(active, view) || !candidates().includes(active) || typeof active.click !== 'function') return false;
    if (source === 'gamepad' && editable(active)) return false;
    active.click();
    return true;
  }
  function back(source = 'manual') {
    return typeof onBack === 'function' ? onBack({source,activeElement:activeElement()}) !== false : false;
  }

  function ownsInput(target) {
    if (!target || target === doc?.body || target === root) return true;
    try { return root.contains(target); } catch { return false; }
  }
  function keyboardDown(event) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
        || !ownsInput(event.target)) return;
    const direction = DIRECTIONS.get(event.key);
    if (event.key === 'Escape' || event.key === 'BrowserBack') {
      if (!event.repeat && back('keyboard')) event.preventDefault();
      return;
    }
    // Keep typing, editing shortcuts and native selects under the browser's control.
    if (editable(event.target)) return;
    if (direction) {
      event.preventDefault();
      const now = Number.isFinite(event.timeStamp) ? event.timeStamp : 0;
      if (!event.repeat) {
        keyboardDirection = direction;
        nextKeyboardRepeat = now + FIRST_REPEAT_MS;
        move(direction);
      } else if (keyboardDirection === direction && now >= nextKeyboardRepeat) {
        nextKeyboardRepeat = now + NEXT_REPEAT_MS;
        move(direction);
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      if (!event.repeat) activate('keyboard');
    }
  }

  function keyboardUp(event) {
    if (DIRECTIONS.get(event.key) === keyboardDirection) keyboardDirection = null;
  }

  function source() {
    if (typeof platform?.readController === 'function') {
      try {
        const input = platform.readController();
        if (input) return { identity: platform, state: adapterState(input) };
      } catch { /* Keep the standard browser fallback usable. */ }
    }
    let gamepads = [];
    try { gamepads = Array.from(navigator?.getGamepads?.() || []); } catch { return null; }
    const allowed = gamepads.filter(gamepad => gamepad && gamepad.connected !== false && gamepad.mapping === 'standard');
    const gamepad = allowed.find(gamepad => gamepad.index === controller) || allowed[0];
    return gamepad ? { identity: gamepad.index, state: standardState(gamepad, controller === gamepad.index ? heldDirection : null) } : null;
  }

  function consume(identity, state, now) {
    if (identity !== controller) {
      // The input which uncovered a controller must not activate a UI action.
      controller = identity;
      heldDirection = null;
      heldActivate = state.activate;
      heldBack = state.back;
    }
    if (!ownsInput(doc?.activeElement)) {
      heldActivate = state.activate;
      heldBack = state.back;
      heldDirection = state.direction;
      nextRepeat = now + FIRST_REPEAT_MS;
      return;
    }
    const backEdge = state.back && !heldBack;
    const activateEdge = state.activate && !heldActivate;
    heldActivate = state.activate;
    heldBack = state.back;
    if (backEdge || activateEdge) {
      if (backEdge) back('gamepad');
      else activate('gamepad');
      return;
    }
    if (state.direction !== heldDirection) {
      heldDirection = state.direction;
      nextRepeat = now + FIRST_REPEAT_MS;
      if (heldDirection && !editable(activeElement())) move(heldDirection);
    } else if (heldDirection && now >= nextRepeat) {
      nextRepeat = now + NEXT_REPEAT_MS;
      if (!editable(activeElement())) move(heldDirection);
    }
  }

  function poll(now) {
    frame = null;
    if (!running || doc?.visibilityState === 'hidden') return;
    const input = source();
    if (!input) { resetController(); return; }
    consume(input.identity, input.state, now);
    queue();
  }
  function queue() {
    if (running && frame === null && typeof requestFrame === 'function' && doc?.visibilityState !== 'hidden') {
      frame = requestFrame(poll);
    }
  }
  function resetFrame() {
    if (frame !== null) cancelFrame?.(frame);
    frame = null;
    resetController();
    keyboardDirection = null;
  }
  function onVisibility() {
    if (doc?.visibilityState === 'hidden') resetFrame();
    else queue();
  }
  function start() {
    if (running) return false;
    running = true;
    view?.addEventListener?.('keydown', keyboardDown);
    view?.addEventListener?.('keyup', keyboardUp);
    view?.addEventListener?.('gamepadconnected', queue);
    view?.addEventListener?.('gamepaddisconnected', queue);
    doc?.addEventListener?.('visibilitychange', onVisibility);
    queue();
    return true;
  }
  function stop() {
    if (!running) return false;
    running = false;
    resetFrame();
    view?.removeEventListener?.('keydown', keyboardDown);
    view?.removeEventListener?.('keyup', keyboardUp);
    view?.removeEventListener?.('gamepadconnected', queue);
    view?.removeEventListener?.('gamepaddisconnected', queue);
    doc?.removeEventListener?.('visibilitychange', onVisibility);
    return true;
  }
  return { start, stop, move, activate, back };
}

const TEXT_PURPOSES = new Map([
  ['search', {label:'Search MineCord', limit:140}],
  ['message', {label:'Write a message', limit:2000}],
  ['username', {label:'Enter a username', limit:32}]
]);

function nonPasswordText(input, purpose, limit) {
  let result = '';
  let used = 0;
  for (const char of input) {
    if (char === '\u0000' || (purpose !== 'message' && (char === '\r' || char === '\n'))) continue;
    result += char;
    if (++used >= limit) break;
  }
  return result;
}

/**
 * A caller may supply a future trusted native text adapter; only these three
 * non-secret purposes are forwarded. Undefined means unsupported; null cancels.
 */
export function createTextInput({ platform, browserPrompt, window: view = globalThis.window } = {}) {
  const fallback = browserPrompt || (request => view?.prompt?.(request.label, request.initialValue));
  return {
    async request({purpose, initialValue = '', maxLength} = {}) {
      const config = TEXT_PURPOSES.get(purpose);
      if (!config) throw new RangeError('This prototype cannot request sensitive or unsupported text.');
      const limit = Number.isInteger(maxLength) && maxLength > 0 ? Math.min(config.limit, maxLength) : config.limit;
      const request = {
        purpose,
        label: config.label,
        maxLength: limit,
        initialValue: typeof initialValue === 'string' ? nonPasswordText(initialValue, purpose, limit) : ''
      };
      let text;
      if (typeof platform?.requestText === 'function') {
        try { text = await platform.requestText(Object.freeze({...request})); } catch { /* Use the browser fallback. */ }
        if (text === null) return null;
      }
      if (typeof text !== 'string') {
        try { text = await fallback(Object.freeze({...request})); } catch { return null; }
      }
      return typeof text === 'string' ? nonPasswordText(text,purpose,limit) : null;
    }
  };
}
