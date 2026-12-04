'use strict';

const HOSTED_ORIGIN = 'https://minecord-8vg2.onrender.com';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):3000$/;
const SIZES = Object.freeze({ small: [128, 120], medium: [176, 164], large: [240, 220] });
const ROAM_ROUTE = [[34, 0], [70, 9], [90, 38], [64, 56], [24, 43], [0, 0]];

function validSize(size) {
  return typeof size === 'string' && Object.hasOwn(SIZES, size);
}

function companionBounds(workArea, size, roamX = 0, roamY = 0) {
  const [wantedWidth, wantedHeight] = SIZES[size];
  const width = Math.max(1, Math.min(wantedWidth, workArea.width));
  const height = Math.max(1, Math.min(wantedHeight, workArea.height));
  const maxX = Math.max(0, workArea.width - width);
  const maxY = Math.max(0, workArea.height - height);
  return {
    x: workArea.x + Math.max(0, maxX - 16 - roamX),
    y: workArea.y + Math.min(maxY, 16 + roamY),
    width,
    height
  };
}

function createCompanionOverlay({
  BrowserWindow, screen, getMainWindow, serverUrl, packaged, makeTray, buildMenu, readSize, saveSize,
  readRoaming, saveRoaming, allowsMotion = () => false, schedule = setTimeout, cancel = clearTimeout
}) {
  let overlay = null;
  let opening = null;

  let tray = null;
  let dockedMain = null;
  let pendingPlacement = null;
  let size = 'medium';
  let loadedPreference = false;
  let shown = true;
  let roaming = false;
  let roamTimer = null;
  let roamIndex = 0;
  let roamOffset = [0, 0];
  let repositioning = false;
  let repositionRevision = 0;
  let dragCss = null;
  let pinnedPosition = null;
  const displayEvents = ['display-added', 'display-removed', 'display-metrics-changed'];

  function boundsFor(main) {
    if (pinnedPosition) {
      const display = screen.getAllDisplays().find(item => item.id === pinnedPosition.displayId);
      if (display) {
        const area = display.workArea;
        const next = companionBounds(area, size);
        next.x = area.x + Math.max(0, Math.min(area.width - next.width, pinnedPosition.x));
        next.y = area.y + Math.max(0, Math.min(area.height - next.height, pinnedPosition.y));
        return next;
      }
      pinnedPosition = null;
    }
    return companionBounds(screen.getDisplayMatching(main.getBounds()).workArea, size, ...roamOffset);
  }

  function place() {
    if (repositioning || !overlay || overlay.isDestroyed() || !dockedMain || dockedMain.isDestroyed()) return;
    const next = boundsFor(dockedMain);
    const current = overlay.getBounds();
    if (Object.keys(next).some(key => next[key] !== current[key])) overlay.setBounds(next);
  }

  function canRoam() {
    return roaming && shown && !repositioning && overlay && !overlay.isDestroyed() && allowsMotion();
  }

  function stopRoaming() {
    if (roamTimer !== null) cancel(roamTimer);
    roamTimer = null;
  }

  function queueRoaming() {
    if (roamTimer !== null || !canRoam()) return;
    roamTimer = schedule(() => {
      roamTimer = null;
      if (!canRoam()) return;
      const start = roamOffset;
      const end = ROAM_ROUTE[roamIndex];
      let frame = 0;
      const step = () => {
        roamTimer = null;
        if (!canRoam()) return;
        frame += 1;
        roamOffset = start.map((coordinate, axis) => Math.round(coordinate + (end[axis] - coordinate) * frame / 3));
        place();
        if (frame < 3) roamTimer = schedule(step, 140);
        else {
          roamIndex = (roamIndex + 1) % ROAM_ROUTE.length;
          queueRoaming();
        }
      };
      step();
    }, 36000);
  }

  function queuePlacement() {
    if (!shown || pendingPlacement) return;
    pendingPlacement = setTimeout(() => {
      pendingPlacement = null;
      place();
    }, 90);
  }

  function startPlacement(main) {
    dockedMain = main;
    main.on('move', queuePlacement);
    for (const type of displayEvents) screen.on(type, queuePlacement);
  }

  function stopPlacement() {
    clearTimeout(pendingPlacement);
    pendingPlacement = null;
    dockedMain?.removeListener('move', queuePlacement);
    dockedMain = null;
    for (const type of displayEvents) screen.removeListener(type, queuePlacement);
  }

  function changeSize(nextSize) {
    if (size !== nextSize) {
      size = nextSize;
      try { saveSize?.(size); } catch {}
    }
    place();
    refreshMenu();
  }

  function lockPosition(pin = true) {
    if (!repositioning) return;
    const window = overlay;
    repositioning = false;
    repositionRevision += 1;
    if (window && !window.isDestroyed()) {
      window.setIgnoreMouseEvents(true);
      if (dragCss) {
        void window.webContents.removeInsertedCSS(dragCss).catch(() => {});
        if (pin) {
          const bounds = window.getBounds();
          const display = screen.getDisplayMatching(bounds);
          pinnedPosition = { displayId: display.id, x: bounds.x - display.workArea.x, y: bounds.y - display.workArea.y };
          roamIndex = 0;
          roamOffset = [0, 0];
          if (roaming) {
            roaming = false;
            try { saveRoaming?.(false); } catch {}
          }
        }
      }
    }
    dragCss = null;
    if (shown) { place(); queueRoaming(); }
    refreshMenu();
  }

  async function startRepositioning() {
    const window = overlay;
    if (!shown || repositioning || !window || window.isDestroyed()) return;
    repositioning = true;
    const revision = ++repositionRevision;
    stopRoaming();
    refreshMenu();
    try {
      const key = await window.webContents.insertCSS(
        'html, body, #minecordCompanion, #minecordCompanion * { -webkit-app-region: drag !important; }'
      );
      if (window.isDestroyed()) return;
      if (overlay !== window || !repositioning || revision !== repositionRevision) {
        void window.webContents.removeInsertedCSS(key).catch(() => {});
        return;
      }
      dragCss = key;
      // Only this tray opt-in changes the normally click-through window.
      window.setIgnoreMouseEvents(false);
    } catch {
      if (overlay === window && revision === repositionRevision) lockPosition(false);
    }
  }

  function refreshMenu() {
    if (!tray) return;
    tray.setContextMenu(buildMenu([
      {
        label: shown ? 'Hide desktop pet' : 'Show desktop pet',
        click: () => {
          if (!overlay || overlay.isDestroyed()) return;
          shown = !shown;
          if (shown) { place(); overlay.showInactive(); queueRoaming(); }
          else { stopRoaming(); lockPosition(false); overlay.hide(); }
          refreshMenu();
        }
      },
      {
        label: 'Pet size',
        submenu: Object.keys(SIZES).map(preset => ({
          label: preset[0].toUpperCase() + preset.slice(1),
          type: 'radio',
          checked: preset === size,
          click: () => changeSize(preset)
        }))
      },
      {
        label: 'Roam near the corner',
        type: 'checkbox',
        checked: roaming,
        enabled: !repositioning,
        click: () => {
          roaming = !roaming;
          try { saveRoaming?.(roaming); } catch {}
          if (roaming) { pinnedPosition = null; place(); queueRoaming(); }
          else { stopRoaming(); roamIndex = 0; roamOffset = [0, 0]; if (shown) place(); }
          refreshMenu();
        }
      },
      {
        label: repositioning ? 'Lock position' : 'Reposition pet',
        enabled: shown,
        click: () => repositioning ? lockPosition() : void startRepositioning()
      },
      {
        label: 'Reset to corner',
        enabled: pinnedPosition !== null && !repositioning,
        click: () => { pinnedPosition = null; place(); refreshMenu(); }
      }
    ]));
  }

  function close() {
    const window = overlay;
    overlay = null;
    opening = null;
    shown = true;
    repositioning = false;
    repositionRevision += 1;
    dragCss = null;
    pinnedPosition = null;
    stopRoaming();
    roamIndex = 0;
    roamOffset = [0, 0];
    if (dockedMain) stopPlacement();
    if (tray) { tray.destroy(); tray = null; }
    if (window && !window.isDestroyed()) window.destroy();
  }

  async function setVisible(event, visible, options) {
    const main = getMainWindow();
    let source;
    try { source = new URL(event.senderFrame?.url); } catch {}
    if (!main || main.isDestroyed() || event.sender !== main.webContents
        || event.senderFrame !== main.webContents.mainFrame || !source
        || source.pathname !== '/app' || source.username || source.password
        || (source.origin !== HOSTED_ORIGIN
            && (packaged || !LOCAL_ORIGIN.test(source.origin) || source.origin !== serverUrl))
        || typeof visible !== 'boolean'
        || (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options)
            || Object.keys(options).some(key => key !== 'size') || (options.size !== undefined && !validSize(options.size))))) {
      throw new Error('MineCord could not verify the desktop pet request.');
    }

    if (!visible) { close(); return; }
    if (!loadedPreference) {
      loadedPreference = true;
      try {
        const stored = readSize?.();
        if (validSize(stored)) size = stored;
      } catch {}
      try { roaming = readRoaming?.() === true; } catch {}
    }
    if (options?.size) changeSize(options.size);
    if (overlay && !overlay.isDestroyed()) return opening;

    const target = new URL('/companion.html?companionOverlay=1', source.origin).href;
    const window = new BrowserWindow({
      ...boundsFor(main),
      title: 'MineCord Companion',
      frame: false, transparent: true, show: false, alwaysOnTop: true,
      skipTaskbar: true, resizable: false, focusable: false,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: true,
        session: main.webContents.session
      }
    });
    overlay = window;
    window.once('closed', () => {
      if (overlay === window) close();
    });
    // The pet is passive; the native tray is the only extra desktop interaction.
    window.setIgnoreMouseEvents(true);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guardNavigation = event => { if (event.url !== target) event.preventDefault(); };
    window.webContents.on('will-navigate', guardNavigation);
    window.webContents.on('will-redirect', guardNavigation);
    opening = window.loadURL(target).then(() => {
      if (overlay !== window || window.isDestroyed()) return;
      startPlacement(main);
      place();
      window.showInactive();
      try {
        tray = makeTray?.();
        refreshMenu();
        if (tray) queueRoaming();
      } catch {
        tray?.destroy();
        tray = null; // An unavailable system tray does not prevent the pet from working.
      }
    }).catch(() => {
      if (overlay !== window) return; // Closed while still loading.
      close();
      throw new Error('MineCord could not open the desktop pet.');
    });
    return opening;
  }

  return { close, setVisible };
}

module.exports = { createCompanionOverlay, companionBounds, validSize };
