'use strict';

(function (root) {
  const updateMessage = 'MINECORD_ACTIVATE_WAITING_RELEASE';
  const checkInterval = 5 * 60 * 1000;

  function restartBlockReason(win, getComposer) {
    try {
      if (typeof win.minecordCallState !== 'function') {
        return 'MineCord is still loading. Try again in a moment.';
      }
      const voice = win.minecordCallState();
      if (!voice) return 'MineCord is still loading. Try again in a moment.';
      if (voice.activeCall || voice.incomingCall || voice.queued || voice.startingCall || voice.voiceRoom || voice.hasLocalStream) {
        return 'Finish your voice or video call before restarting.';
      }
      const composer = getComposer();
      if (typeof composer?.hasUnfinishedWork !== 'function') {
        return 'MineCord is still loading. Try again in a moment.';
      }
      if (composer.hasUnfinishedWork()) {
        return 'Wait for messages to finish sending. Send your drafts, or copy and clear them, before restarting.';
      }
      return '';
    } catch {
      return 'MineCord could not check for unfinished work. Try again.';
    }
  }

  function attachUpdater({ win, document, registration, serviceWorkers, getComposer }) {
    const region = document.createElement('section');
    region.className = 'minecord-pwa-update';
    region.hidden = true;
    region.setAttribute('aria-label', 'MineCord update');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const actions = document.createElement('div');
    actions.className = 'minecord-pwa-update-actions';
    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'primary';
    restart.textContent = 'Restart to update';
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'secondary';
    later.textContent = 'Later';
    actions.append(restart, later);
    region.append(status, actions);
    document.body.append(region);

    let dismissedWorker;
    let attempt;
    let appliedWorker;
    let lastCheck = 0;

    function announce(message) {
      status.textContent = message;
      region.hidden = false;
    }
    function checkWaiting() {
      const worker = registration.waiting;
      if (attempt || appliedWorker || !serviceWorkers.controller) return;
      if (worker?.state === 'installed' && worker !== dismissedWorker && region.hidden) {
        announce('A MineCord update is ready. Restart whenever you’re ready.');
      }
    }
    function watchInstalling() {
      const worker = registration.installing;
      worker?.addEventListener('statechange', checkWaiting);
    }
    function showRestartRequired(reason) {
      restart.disabled = false;
      announce(reason);
    }
    function finishAttempt(current) {
      if (attempt !== current || !current.approved || current.worker.state !== 'activated') return;
      attempt = null;
      win.clearTimeout(current.timer);
      current.channel.port1.close();
      current.worker.removeEventListener('statechange', current.onState);
      appliedWorker = current.worker;
      const reason = restartBlockReason(win, getComposer);
      if (reason) {
        showRestartRequired(reason);
        return;
      }
      win.location.reload();
    }
    function cancelAttempt(current, message) {
      if (attempt !== current) return;
      attempt = null;
      win.clearTimeout(current.timer);
      current.channel.port1.close();
      current.worker.removeEventListener('statechange', current.onState);
      showRestartRequired(message);
    }
    restart.addEventListener('click', () => {
      if (attempt) return;
      const reason = restartBlockReason(win, getComposer);
      if (reason) return showRestartRequired(reason);
      if (appliedWorker?.state === 'activated') {
        win.location.reload();
        return;
      }
      const worker = registration.waiting;
      if (!worker || worker.state !== 'installed') {
        showRestartRequired('This update is not ready yet. MineCord will check again.');
        void refresh(true);
        return;
      }
      if (typeof win.MessageChannel !== 'function') {
        showRestartRequired('Close all MineCord tabs and reopen the app to install this update.');
        return;
      }
      const channel = new win.MessageChannel();
      const current = { worker, channel, approved: false };
      attempt = current;
      restart.disabled = true;
      announce('Preparing to restart MineCord…');
      current.timer = win.setTimeout(() => {
        cancelAttempt(current, 'The update has not finished. You can keep chatting and retry later.');
      }, 12000);
      current.onState = () => {
        if (worker.state === 'redundant') {
          cancelAttempt(current, 'A newer update may be available. Try again.');
        } else {
          finishAttempt(current);
        }
      };
      worker.addEventListener('statechange', current.onState);
      channel.port1.onmessage = (event) => {
        if (attempt !== current) return;
        current.approved = event.data?.status === 'activating';
        if (current.approved) {
          finishAttempt(current);
        } else if (event.data?.status === 'other-app-tabs') {
          cancelAttempt(current, 'Close your other MineCord tabs or windows before restarting.');
        } else {
          cancelAttempt(current, 'The update could not start. You can retry later.');
        }
      };
      try {
        worker.postMessage({ type: updateMessage }, [channel.port2]);
      } catch {
        cancelAttempt(current, 'The update could not start. You can retry later.');
      }
    });
    later.addEventListener('click', () => {
      if (attempt) return;
      dismissedWorker = registration.waiting;
      region.hidden = true;
    });

    async function refresh(force = false) {
      if (document.visibilityState === 'hidden' || win.navigator.onLine === false) return;
      const now = Date.now();
      if (!force && now - lastCheck < checkInterval) return;
      lastCheck = now;
      try { await registration.update(); } catch { /* Keep the active build. */ }
      checkWaiting();
    }
    registration.addEventListener('updatefound', watchInstalling);
    serviceWorkers.addEventListener('controllerchange', () => {
      if (attempt) finishAttempt(attempt);
      // Another tab or a normal lifecycle event must never reload this page.
    });
    win.addEventListener('focus', () => void refresh());
    win.addEventListener('online', () => void refresh(true));
    win.setInterval(() => void refresh(), checkInterval);
    watchInstalling();
    checkWaiting();
    void refresh();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { restartBlockReason, attachUpdater };
    return;
  }
  const { document, navigator, location } = root;
  if (!root.isSecureContext || location.pathname !== '/app' || !navigator.serviceWorker) return;
  void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then(registration => {
    attachUpdater({
      win: root, document, registration, serviceWorkers: navigator.serviceWorker,
      getComposer: () => typeof chatComposer === 'undefined' ? null : chatComposer
    });
  }).catch(() => { /* The ordinary online app still works. */ });
})(typeof window === 'undefined' ? globalThis : window);
