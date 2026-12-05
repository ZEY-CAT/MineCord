(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') return;

  const style = document.createElement('style');
  style.textContent = `
    #minecordDesktopUpdate{position:fixed;right:20px;bottom:20px;z-index:10000;width:min(420px,calc(100vw - 24px));padding:18px;background:#1e1f22;color:#f2f4f7;border:1px solid #5865f2;border-radius:10px;box-shadow:0 12px 40px #0009;font:18px VT323,Consolas,monospace}
    #minecordDesktopUpdate[hidden]{display:none}#minecordDesktopUpdate p{margin:8px 0;color:#b5bac1}#minecordDesktopUpdate progress{width:100%;accent-color:#5865f2}
    #minecordDesktopUpdate .updateActions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}#minecordDesktopUpdate button{font:inherit}
  `;
  document.head.appendChild(style);

  const card = document.createElement('section');
  card.id = 'minecordDesktopUpdate';
  card.hidden = true;
  card.setAttribute('role', 'status');
  card.innerHTML = '<b id="minecordUpdateTitle">MINECORD update</b><p id="minecordUpdateText"></p><progress id="minecordUpdateProgressBar" hidden></progress><div class="updateActions"><button id="minecordUpdateLater">Later</button><button id="minecordUpdateInstall" class="primary">Install and restart</button></div>';
  document.body.appendChild(card);

  let offeredVersion = '';
  let installing = false;
  let needsRecheck = false;
  const progressBar = card.querySelector('#minecordUpdateProgressBar');
  const text = card.querySelector('#minecordUpdateText');
  const install = card.querySelector('#minecordUpdateInstall');
  const later = card.querySelector('#minecordUpdateLater');

  function offerUpdate(update) {
    if (!update?.version || sessionStorage.getItem('minecord-dismissed-update') === update.version) return;
    offeredVersion = update.version;
    needsRecheck = false;
    card.querySelector('#minecordUpdateTitle').textContent = `MINECORD ${update.version} is ready`;
    text.textContent = update.notes || 'A signed MINECORD update is available.';
    progressBar.hidden = true;
    install.disabled = false;
    later.disabled = false;
    install.textContent = 'Install and restart';
    card.hidden = false;
  }

  window.minecordUpdateAvailable = offerUpdate;
  window.minecordUpdateProgress = (received, total) => {
    progressBar.hidden = false;
    if (Number.isFinite(received) && Number.isFinite(total) && total > 0) {
      progressBar.max = total;
      progressBar.value = Math.min(Math.max(0, received), total);
      text.textContent = `Downloading signed update… ${Math.floor(progressBar.value / total * 100)}%`;
    } else {
      progressBar.removeAttribute('value');
      text.textContent = 'Downloading and verifying the signed update…';
    }
  };

  later.addEventListener('click', () => {
    sessionStorage.setItem('minecord-dismissed-update', offeredVersion);
    needsRecheck = false;
    card.hidden = true;
  });

  install.addEventListener('click', async () => {
    if (installing || !offeredVersion) return;
    const approvedVersion = offeredVersion;
    installing = true;
    install.disabled = true;
    later.disabled = true;
    progressBar.hidden = false;
    progressBar.removeAttribute('value');
    text.textContent = needsRecheck ? 'Checking whether the signed update is still available…' : 'Preparing the signed update…';
    let restarting = false;
    try {
      if (needsRecheck) {
        // The native installer consumes its pending update before downloading.
        const update = await invoke('check_update');
        if (!update?.version) {
          text.textContent = 'No signed update is available right now. Your installed version was not changed.';
          install.textContent = 'Check again';
          return;
        }
        if (update.version !== approvedVersion) {
          // Never substitute a different release for the one the user approved.
          offerUpdate(update);
          return;
        }
        needsRecheck = false;
      }
      await invoke('install_update', { expectedVersion: approvedVersion });
      restarting = true;
    } catch (error) {
      needsRecheck = true;
      text.textContent = typeof error === 'string' ? error : 'The signed update could not be installed. Your current version is unchanged.';
      install.textContent = 'Retry update';
    } finally {
      if (!restarting) {
        installing = false;
        install.disabled = false;
        later.disabled = false;
        progressBar.hidden = true;
      }
    }
  });

  async function checkForUpdates() {
    if (installing || needsRecheck) return;
    try {
      if (!(await invoke('updates_enabled')) || installing || needsRecheck) return;
      const update = await invoke('check_update');
      if (update && !installing && !needsRecheck) offerUpdate(update);
    } catch (error) {
      console.warn('MINECORD update check failed; the current app remains available.');
    }
  }

  setTimeout(checkForUpdates, 10000);
  setInterval(checkForUpdates, 6 * 60 * 60 * 1000);
})();
