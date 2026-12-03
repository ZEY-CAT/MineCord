(() => {
  const endpoint = '/api/profile/trusted-color';
  const modal = document.getElementById('settingsModal');
  const card = modal?.querySelector('.card');
  if (!card) return;
  const section = document.createElement('details');
  section.hidden = true;
  const heading = document.createElement('summary');
  heading.textContent = 'Name color';
  const label = document.createElement('label');
  label.textContent = 'Choose your color ';
  const color = document.createElement('input');
  color.type = 'color';
  label.append(color);
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  function action(text, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.onclick = handler;
    return button;
  }
  async function update(value) {
    try {
      const result = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ color: value }) });
      const body = await result.json();
      if (!result.ok) throw new Error(body.error || 'Could not save name color.');
      if (body.color) color.value = body.color;
      status.textContent = 'Saved.';
    } catch (error) { status.textContent = error.message; }
  }
  section.append(heading, label, action('Save color', () => update(color.value)),
    action('Use default', () => update(null)), status);
  card.append(section);
  document.getElementById('profileBtn')?.addEventListener('click', async () => {
    section.hidden = true;
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (!response.ok) return;
      const result = await response.json();
      section.hidden = result.available !== true;
      if (result.color) color.value = result.color;
    } catch {}
  });
  const handleBase = handle;
  handle = function (message) {
    if (message.type === 'trusted_owner_ping') {
      const note = document.createElement('div');
      note.className = 'toast';
      note.setAttribute('role', 'status');
      note.style.cssText = 'position:fixed;z-index:1250;right:12px;bottom:76px;max-width:min(340px,calc(100% - 24px));padding:12px';
      note.textContent = message.from + ' mentioned you in ' + message.serverName + '.';
      document.body.append(note);
      setTimeout(() => note.remove(), 8000);
      return;
    }
    handleBase(message);
  };
})();
