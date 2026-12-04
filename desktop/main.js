const { app, BrowserWindow, shell, session, dialog, ipcMain, screen, Tray, Menu, nativeImage, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const { startActivityMonitor } = require('./activity-monitor');
const MineCordUpdater = require('./updater-bridge');
const { waitForMineCord } = require('./startup');
const { createCompanionOverlay } = require('./companion-overlay');

const configFile = path.join(__dirname, 'config.json');
let savedServerUrl = '';
try {
  savedServerUrl = JSON.parse(fs.readFileSync(configFile, 'utf8')).serverUrl || '';
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) console.error('Could not read desktop config:', error);
}
const configuredServerUrl = (process.env.MINECORD_SERVER_URL || (!app.isPackaged ? 'http://localhost:3000' : savedServerUrl)).replace(/\/+$/, '');
const serverUrl = app.isPackaged && !/^https:\/\//i.test(configuredServerUrl) ? '' : configuredServerUrl;
let stopActivityMonitor = null;
let updateCheckInterval = null;

// Current app version from package.json
const packageJsonPath = path.join(__dirname, '..', 'package.json');
const currentVersion = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')).version;

let mainWindow = null;
let pendingOAuthUrl = '';
const readCompanionSetting = name => {
  const file = path.join(app.getPath('userData'), name);
  return fs.statSync(file).size <= 32 ? fs.readFileSync(file, 'utf8').trim() : undefined;
};
const saveCompanionSetting = (name, setting) => {
  const file = path.join(app.getPath('userData'), name);
  fs.writeFileSync(file + '.tmp', setting, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
};
const companionOverlay = createCompanionOverlay({
  BrowserWindow, screen, getMainWindow: () => mainWindow, serverUrl, packaged: app.isPackaged,
  readSize: () => readCompanionSetting('companion-overlay-size.txt'),
  saveSize: size => saveCompanionSetting('companion-overlay-size.txt', size),
  readRoaming: () => readCompanionSetting('companion-overlay-roam.txt') === '1',
  saveRoaming: enabled => saveCompanionSetting('companion-overlay-roam.txt', enabled ? '1' : '0'),
  allowsMotion: () => {
    try {
      const motion = systemPreferences.getAnimationSettings?.();
      return motion?.prefersReducedMotion === false && motion.shouldRenderRichAnimation === true;
    } catch { return false; }
  },
  makeTray: () => {
    const image = nativeImage.createFromPath(path.join(__dirname, '../public/icons/icon-512.png'));
    if (image.isEmpty()) return undefined;
    const tray = new Tray(image.resize({ width: 16, height: 16 }));
    tray.setToolTip('MineCord Companion');
    return tray;
  },
  buildMenu: template => Menu.buildFromTemplate(template)
});
ipcMain.handle('minecord:set-companion-overlay', companionOverlay.setVisible);

function validOAuthUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'minecord:' || url.hostname !== 'oauth' || url.username || url.password || url.port
        || !['/complete', '/error'].includes(url.pathname)) return '';
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(url.searchParams.get('state') || '')) return '';
    if (url.pathname === '/complete' && !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('code') || '')) return '';
    if (url.pathname === '/error' && !['cancelled', 'provider_failed', 'account_banned'].includes(url.searchParams.get('error') || '')) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function deliverOAuthUrl(value) {
  const url = validOAuthUrl(value);
  if (!url) return false;
  pendingOAuthUrl = url;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('minecord:oauth-url', url);
  }
  return true;
}

const startupOAuthUrl = process.argv.map(validOAuthUrl).find(Boolean) || '';
const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) app.quit();
else {
  if (startupOAuthUrl) pendingOAuthUrl = startupOAuthUrl;
  app.on('second-instance', (_event, argv) => {
    const url = argv.map(validOAuthUrl).find(Boolean);
    if (url) deliverOAuthUrl(url);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverOAuthUrl(url);
  });
}

ipcMain.handle('minecord:get-initial-oauth-url', event => {
  if (mainWindow && event.sender !== mainWindow.webContents) return '';
  const url = pendingOAuthUrl;
  pendingOAuthUrl = '';
  return url;
});

ipcMain.handle('minecord:open-external-auth', async (event, value) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || typeof value !== 'string' || value.length > 2048) {
    throw new Error('MINECORD could not open this sign-in request.');
  }
  let url;
  try { url = new URL(value); } catch { throw new Error('MINECORD sign-in URL is invalid.'); }
  const allowedOrigins = new Set(['https://minecord-8vg2.onrender.com']);
  if (!app.isPackaged && /^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(serverUrl)) allowedOrigins.add(serverUrl);
  const provider = url.pathname.match(/^\/auth\/(google|microsoft|github)$/)?.[1];
  if (!allowedOrigins.has(url.origin) || !provider || url.searchParams.get('native') !== '1'
      || !/^[A-Za-z0-9_-]{43,128}$/.test(url.searchParams.get('client_state') || '')
      || !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('code_challenge') || '')) {
    throw new Error('MINECORD could not verify this sign-in request.');
  }
  await shell.openExternal(url.toString());
});

ipcMain.handle('minecord:open-app-in-browser', async event => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !serverUrl) {
    throw new Error('MINECORD could not open the app in your browser.');
  }
  let url;
  try { url = new URL('/app', serverUrl); } catch {
    throw new Error('MINECORD browser URL is invalid.');
  }
  const allowedOrigins = new Set(['https://minecord-8vg2.onrender.com']);
  if (!app.isPackaged && /^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(serverUrl)) allowedOrigins.add(serverUrl);
  if (!allowedOrigins.has(url.origin) || url.pathname !== '/app' || url.username || url.password) {
    throw new Error('MINECORD could not verify the browser destination.');
  }
  await shell.openExternal(url.toString());
});

// Initialize the native updater
const updater = require('./updater-bridge');

async function activityRequest(path, options) {
  if (!serverUrl) return;
  const cookies = await session.defaultSession.cookies.get({ url: serverUrl });
  const sessionCookie = cookies.find(cookie => cookie.name === 'mc_session');
  if (!sessionCookie) return;
  return fetch(new URL(path, serverUrl), {
    ...options,
    headers: { ...options?.headers, Cookie: `mc_session=${encodeURIComponent(sessionCookie.value)}` },
    signal: AbortSignal.timeout(3000)
  });
}

async function activitySharingEnabled() {
  const response = await activityRequest('/api/activity/settings');
  return response?.ok && (await response.json()).enabled === true;
}

async function reportActivity(activity) {
  const response = await activityRequest('/api/activity/presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(activity)
  });
  if (!response) return false;
  if (response.status === 401) return false;
  if (!response.ok) throw new Error(`MINECORD activity update failed (${response.status}).`);
}

async function checkForUpdates() {
  if (!serverUrl || !app.isPackaged) return;
  try {
    const platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
    const arch = process.arch === 'x64' ? 'x64' : 'arm64';
    const channel = process.env.UPDATE_CHANNEL || 'stable';

    const updateInfo = await updater.checkForUpdates({
      serverUrl,
      currentVersion,
      platform,
      arch,
      channel
    });

    if (updateInfo) {
      // Update available - show notification to user
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        win.webContents.send('update-available', {
          version: updateInfo.version,
          notes: updateInfo.releaseNotes,
          critical: updateInfo.critical
        });
      }
    }
  } catch (error) {
    console.warn('MINECORD update check failed:', error.message);
  }
}

function setupAutoUpdater() {
  if (!app.isPackaged) return;

  // Initialize the native updater
  updater.load().catch(err => {
    console.error('Failed to load native updater:', err);
  });

  // Check for updates on startup
  checkForUpdates().catch(console.warn);

  // Also check periodically (every 6 hours)
  setInterval(() => {
    checkForUpdates().catch(console.warn);
  }, 6 * 60 * 60 * 1000);
}

async function downloadAndInstallUpdate(updateInfo) {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;

  try {
    // Show progress dialog
    const progressWin = new BrowserWindow({
      width: 400,
      height: 150,
      frame: false,
      resizable: false,
      parent: win,
      modal: true,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    // Simple progress HTML
    await progressWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`
      <html><body style="font-family:system-ui;padding:20px;background:#1e1f22;color:#f2f4f7">
        <h3>Downloading Update...</h3>
        <progress id="progress" value="0" max="100" style="width:100%"></progress>
        <p id="status">Starting download...</p>
      </body></html>
    `)}`);

    progressWin.show();

    // Download with progress
    const tempDir = app.getPath('temp');
    const installerPath = path.join(tempDir, `MineCord-${updateInfo.version}-setup.exe`);

    await updater.downloadUpdate(updateInfo.downloadUrl, installerPath, (downloaded, total) => {
      const percent = total > 0 ? Math.round((downloaded / total) * 100) : 0;
      progressWin.webContents.executeJavaScript(`
        document.getElementById('progress').value = ${percent};
        document.getElementById('status').textContent = 'Downloaded ${(downloaded/1024/1024).toFixed(1)} MB / ${(total/1024/1024).toFixed(1)} MB (${percent}%)';
      `).catch(() => {});
      return true; // Continue
    });

    progressWin.close();

    // Install the update
    await updater.installUpdate(installerPath, app.getPath('exe').replace(/\\MINECORD\.exe$/i, ''));

    // Restart the app
    app.relaunch();
    app.exit(0);
  } catch (error) {
    console.error('Update failed:', error);
    dialog.showErrorBox('Update Failed', `Failed to install update: ${error.message}`);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    icon: path.join(__dirname, '../public/icons/icon-512.png'),
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#111',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  mainWindow = win;
  win.once('closed', () => { if (mainWindow === win) companionOverlay.close(); });
  win.webContents.on('did-start-navigation', event => {
    if (mainWindow === win && event.isMainFrame && !event.isSameDocument) companionOverlay.close();
  });

  const splash = path.join(__dirname, '../src-tauri/splash/index.html');
  const startupStatus = message => {
    if (win.isDestroyed()) return;
    win.webContents.executeJavaScript(`window.showMinecordStartupStatus?.(${JSON.stringify(message)})`)
      .catch(() => {});
  };
  // Load local branding first, even when the hosted service has gone idle.
  void win.loadFile(splash).then(async () => {
    if (!serverUrl) {
      startupStatus('No MineCord server is configured for this build.');
      return;
    }
    const ready = await waitForMineCord(serverUrl, {
      cancelled: () => win.isDestroyed(),
      onWaiting: startupStatus
    });
    if (ready && !win.isDestroyed()) await win.loadURL(new URL('/app', serverUrl).toString());
  }).catch(() => {
    startupStatus('MineCord could not open. Close and reopen the app to try again.');
  });

  if (serverUrl) {
    const previousStop = stopActivityMonitor?.();
    const monitor = startActivityMonitor(async activity => {
      await previousStop;
      return reportActivity(activity);
    }, message => console.warn(message), activitySharingEnabled);
    stopActivityMonitor = monitor;
    win.once('closed', () => { void monitor(); });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        shell.openExternal(target.href).catch(error => {
          console.warn('Could not open external MINECORD link:', error.message);
        });
      }
    } catch (error) {
      console.warn('Could not open external MINECORD link:', error.message);
    }
    return { action: 'deny' };
  });

  return win;
}

app.whenReady().then(async () => {
  if (process.platform === 'win32' || process.platform === 'linux') {
    if (app.isPackaged) app.setAsDefaultProtocolClient('minecord');
    else app.setAsDefaultProtocolClient('minecord', process.execPath, [path.resolve(__dirname, '..')]);
  }
  // Initialize auto-updater for packaged apps
  setupAutoUpdater();

  const win = createWindow();

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.webContents.on('did-finish-load', () => {
    if (pendingOAuthUrl) win.webContents.send('minecord:oauth-url', pendingOAuthUrl);
  });

  // Handle update-available from renderer
  win.webContents.on('update-available', (event, info) => {
    win.webContents.send('update-download-progress', { percent: 0 });
    downloadAndInstallUpdate(info).catch(console.error);
  });
});

app.on('before-quit', event => {
  if (!stopActivityMonitor) return;
  event.preventDefault();
  stopActivityMonitor().finally(() => {
    stopActivityMonitor = null;
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
