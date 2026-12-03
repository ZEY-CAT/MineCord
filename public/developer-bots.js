(() => {
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, action) => {
    const node = el('button', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const dialog = el('dialog');
  dialog.className = 'card';
  dialog.style.cssText = 'width:min(560px,calc(100% - 24px));max-height:84dvh;overflow:auto;color:var(--ink);margin:auto';
  dialog.setAttribute('aria-label', 'Developer Bots');
  const form = el('form');
  const name = el('input');
  name.type = 'text'; name.required = true; name.minLength = 2; name.maxLength = 24;
  const server = el('select'), channel = el('select');
  server.required = true; channel.required = true;
  const label = (text, field) => { const l = el('label', text); l.append(field); return l; };
  const create = el('button', 'Create bot');
  create.type = 'submit';
  create.className = 'primary';
  form.append(label('Bot name', name), label('Server', server), label('Text channel', channel), create);
  const list = el('ul'), status = el('p'), secret = el('input');
  status.setAttribute('role', 'status');
  secret.type = 'text'; secret.readOnly = true; secret.hidden = true;
  secret.setAttribute('aria-label', 'New bot token, shown once');
  secret.addEventListener('focus', () => secret.select());
  dialog.append(el('h2', 'Developer Bots'), el('p', 'Bots can post only to the text channel you choose. They can’t read messages, open DMs, or manage the server.'), form, status, secret, list, button('Close', () => dialog.close()));
  document.body.append(dialog);
  dialog.addEventListener('close', () => { secret.value = ''; secret.hidden = true; });

  async function api(path = '', body) {
    const response = await fetch('/api/developer/bots' + path, {
      ...(body === undefined ? { cache: 'no-store' } : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'MineCord could not save this bot.');
    return result;
  }
  let servers = [];
  function fillChannels() {
    const match = servers.find(row => row.id === server.value);
    channel.replaceChildren();
    for (const item of match?.channels || []) {
      const option = el('option', '#' + item.name);
      option.value = item.id;
      channel.append(option);
    }
    create.disabled = !channel.options.length;
  }
  function exposeToken(token, message) {
    if (!dialog.open) return;
    secret.value = token || '';
    secret.hidden = !token;
    status.textContent = message;
  }
  async function refresh() {
    const result = await api();
    servers = result.servers;
    const previous = server.value;
    server.replaceChildren();
    for (const item of servers.filter(row => row.channels.length)) {
      const option = el('option', item.name);
      option.value = item.id;
      server.append(option);
    }
    if (servers.some(row => row.id === previous && row.channels.length)) server.value = previous;
    fillChannels();
    list.replaceChildren();
    for (const bot of result.bots) {
      const target = servers.find(row => row.id === bot.serverId);
      const room = target?.channels.find(row => row.id === bot.channelId);
      const item = el('li', bot.name + (bot.revoked ? ' (revoked)' : '') +
        (target && room ? ' · ' + target.name + ' / #' + room.name : ' · channel unavailable') + ' ');
      const rotate = button('Rotate token', async () => {
        rotate.disabled = true;
        try {
          const changed = await api('/' + bot.id + '/rotate', {});
          exposeToken(changed.token, 'New token. Copy it now. The previous token stopped working.');
          await refresh();
        } catch (error) { status.textContent = error.message; }
        finally { rotate.disabled = false; }
      });
      if (!target || !room) rotate.disabled = true;
      item.append(rotate);
      if (!bot.revoked) item.append(button('Revoke', async () => {
        try {
          await api('/' + bot.id + '/revoke', {});
          exposeToken('', 'Token revoked.');
          await refresh();
        } catch (error) { status.textContent = error.message; }
      }));
      list.append(item);
    }
  }
  server.addEventListener('change', fillChannels);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (create.disabled) return;
    create.disabled = true;
    try {
      const result = await api('', { name: name.value, serverId: server.value, channelId: channel.value });
      exposeToken(result.token, 'Bot created. Copy this token now. It won’t be shown again.');
      name.value = '';
      await refresh();
    } catch (error) { status.textContent = error.message; }
    finally { create.disabled = !channel.options.length; }
  });
  const open = async () => {
    if (dialog.open) return;
    status.textContent = 'Loading bots…';
    dialog.showModal();
    try {
      await refresh();
      status.textContent = server.options.length ? '' : 'Create or manage a server with a text channel first.';
    } catch (error) { status.textContent = error.message; }
  };
  for (const id of ['sidebarScroll', 'drawerShopNav']) {
    const anchor = document.getElementById(id);
    if (!anchor) continue;
    const item = button('Developer Bots', open);
    item.className = 'navItem';
    if (id === 'sidebarScroll') anchor.append(item);
    else anchor.parentElement.insertAdjacentElement('afterend', item);
  }
})();
