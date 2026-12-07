'use strict';

// Browser Gamepad API only. This does not use a console SDK or identify a Switch.
function createPrototypeController({
  initialRepeatMs = 350,
  repeatMs = 110
} = {}) {
  const padDirections = ['up', 'down', 'left', 'right'];
  const pressThreshold = 0.65;
  const releaseThreshold = 0.4;
  let mustRelease;
  let direction;
  let nextRepeat;
  let lastSelect;
  let lastBack;

  function reset() {
    mustRelease = true;
    direction = '';
    nextRepeat = 0;
    lastSelect = false;
    lastBack = false;
  }

  function update(pad, now) {
    if (!pad) {
      reset();
      return '';
    }
    const pressed = index => pad.buttons?.[index]?.pressed === true;
    const select = pressed(0);
    const back = pressed(1);
    const digital = padDirections.filter((_, index) => pressed(index + 12));
    const [x = 0, y = 0] = pad.axes || [];
    const axis = Math.abs(y) >= Math.abs(x) ? y : x;
    if (mustRelease) {
      mustRelease = select || back || digital.length > 0 || Math.abs(axis) > releaseThreshold;
      return '';
    }

    const newBack = back && !lastBack;
    const newSelect = select && !lastSelect;
    lastBack = back;
    lastSelect = select;
    if (back || select) {
      direction = '';
      if (newBack) return 'back';
      return newSelect && !back ? 'select' : '';
    }

    const magnitudes = { up: -y, down: y, left: -x, right: x };
    let next = '';
    if (digital.length > 0) {
      next = digital.includes(direction) ? direction : digital[0];
    } else if (direction && magnitudes[direction] > releaseThreshold &&
      Math.abs(axis) - magnitudes[direction] < 0.15) {
      next = direction;
    } else if (Math.abs(axis) >= pressThreshold) {
      next = Math.abs(y) >= Math.abs(x)
        ? (y < 0 ? 'up' : 'down') : (x < 0 ? 'left' : 'right');
    }
    if (next !== direction) {
      direction = next;
      nextRepeat = now + initialRepeatMs;
      return next;
    }
    if (direction && now >= nextRepeat) {
      // One move per frame even after a stall: never replay missed repeats.
      nextRepeat = now + repeatMs;
      return direction;
    }
    return '';
  }

  reset();
  return { reset, update };
}
