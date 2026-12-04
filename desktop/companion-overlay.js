'use strict';

const HOSTED_ORIGIN = 'https://minecord-8vg2.onrender.com';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):3000$/;

function createCompanionOverlay({ BrowserWindow, screen, getMainWindow, serverUrl, packaged }) {
  let overlay = null;
  let opening = null;

  function close() {
    const window = overlay;
    overlay = null;
    opening = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  async function setVisible(event, visible) {
    const main = getMainWindow();
    let source;
    try { source = new URL(event.senderFrame?.url); } catch {}
    if (!main || main.isDestroyed() || event.sender !== main.webContents
        || event.senderFrame !== main.webContents.mainFrame || !source
        || source.pathname !== '/app' || source.username || source.password
        || (source.origin !== HOSTED_ORIGIN
            && (packaged || !LOCAL_ORIGIN.test(source.origin) || source.origin !== serverUrl))
        || typeof visible !== 'boolean') {
      throw new Error('MineCord could not verify the desktop pet request.');
    }

    if (!visible) { close(); return; }
    if (overlay && !overlay.isDestroyed()) return opening;

    const target = new URL('/companion.html?companionOverlay=1', source.origin).href;
    const { workArea } = screen.getDisplayMatching(main.getBounds());
    const width = Math.min(176, workArea.width);
    const height = Math.min(164, workArea.height);
    const window = new BrowserWindow({
      x: workArea.x + Math.max(0, workArea.width - width - 16),
      y: workArea.y + Math.min(16, workArea.height - height),
      width, height,
      title: 'MineCord Companion',
      frame: false, transparent: true, show: false, alwaysOnTop: true,
      skipTaskbar: true, resizable: false, focusable: false,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        session: main.webContents.session
      }
    });
    overlay = window;
    window.once('closed', () => {
      if (overlay === window) {
        overlay = null;
        opening = null;
      }
    });
    // This desktop display is passive. Boop, repositioning and settings stay in the app.
    window.setIgnoreMouseEvents(true);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guardNavigation = event => { if (event.url !== target) event.preventDefault(); };
    window.webContents.on('will-navigate', guardNavigation);
    window.webContents.on('will-redirect', guardNavigation);
    opening = window.loadURL(target).then(() => {
      if (overlay === window && !window.isDestroyed()) window.showInactive();
    }).catch(() => {
      if (overlay !== window) return; // Closed while still loading.
      close();
      throw new Error('MineCord could not open the desktop pet.');
    });
    return opening;
  }

  return { close, setVisible };
}

module.exports = { createCompanionOverlay };
