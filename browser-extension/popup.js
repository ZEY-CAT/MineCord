const $ = id => document.getElementById(id);
const DEFAULT_SERVER = 'https://minecord-8vg2.onrender.com';

function parsePairingCode(value) {
  const input = value.trim();
  const legacy = /^One-time code \(expires in 5 minutes\):\s*([A-Za-z0-9_-]{32})$/i.exec(input);
  const code = legacy?.[1] ?? input;
  return /^[A-Za-z0-9_-]{32}$/.test(code) ? code : '';
}

function setStatus(message, state = 'info') {
  $('status').textContent = message;
  $('status').dataset.state = state;
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, response => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response || {});
    });
  });
}

function requestOriginPermission(origin) {
  return new Promise(resolve => chrome.permissions.request({ origins: [`${origin}/*`] }, resolve));
}

function serverOrigin(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid MINECORD server URL.');
  }
  if (url.username || url.password) throw new Error('Remove the username and password from the server URL.');
  const origin = url.origin;
  if (!origin.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    throw new Error('Use HTTPS for an online server; HTTP is only allowed for localhost development.');
  }
  return origin;
}

async function refreshStatus() {
  try {
    const state = await sendMessage({ type: 'status' });
    if (!$('server').value.trim()) $('server').value = state.serverUrl || DEFAULT_SERVER;
    $('unpair').disabled = !state.paired;
    setStatus(
      state.paired
        ? 'Paired. Matching Eaglercraft tabs are detected automatically.'
        : 'Not paired. Paste a fresh code from MineCord Settings → Activity.',
      state.paired ? 'success' : 'info'
    );
  } catch (error) {
    $('unpair').disabled = true;
    setStatus(`Could not read extension status: ${error.message}`, 'error');
  }
}

$('pair').addEventListener('click', async () => {
  let origin;
  try {
    origin = serverOrigin($('server').value.trim() || DEFAULT_SERVER);
  } catch (error) {
    setStatus(error.message, 'error');
    return;
  }
  const code = parsePairingCode($('code').value);
  if (!code) {
    setStatus('Paste the 32-character code from MineCord Settings → Activity → Generate pairing code.', 'error');
    $('code').focus();
    return;
  }

  const pairButton = $('pair');
  if (pairButton.disabled) return;
  pairButton.disabled = true;
  try {
    setStatus('Requesting permission to contact this MINECORD server…');
    if (!await requestOriginPermission(origin)) {
      setStatus('Permission to contact the MINECORD server was not granted.', 'error');
      return;
    }

    setStatus('Validating the one-time code with MINECORD…');
    const result = await sendMessage({ type: 'pair', serverUrl: origin, code });
    if (result.error) throw new Error(result.error);
    $('code').value = '';
    await refreshStatus();
  } catch (error) {
    const message = error.message || 'Pairing failed. Check the server URL and code.';
    setStatus(message === 'Invalid or expired pairing code.' ? 'This code expired or was already used. Generate a fresh code in MineCord and try again.' : message, 'error');
  } finally {
    pairButton.disabled = false;
  }
});

$('unpair').addEventListener('click', async () => {
  $('unpair').disabled = true;
  setStatus('Revoking the activity connection…');
  try {
    const result = await sendMessage({ type: 'unpair' });
    if (result.error) throw new Error(result.error);
    await refreshStatus();
  } catch (error) {
    $('unpair').disabled = false;
    setStatus(error.message || 'MINECORD could not revoke this activity connector.', 'error');
  }
});

$('options')?.addEventListener('click', event => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

refreshStatus();
