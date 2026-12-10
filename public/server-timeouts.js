(() => {
  'use strict';

  let enabled = false;
  let ownTimeouts = {};
  const handleTimeoutEvent = window.handle;
  window.handle = function (frame) {
    const result = handleTimeoutEvent.apply(this, arguments);
    if (frame?.type === 'ready') {
      enabled = Boolean(frame.serverTimeouts && typeof frame.serverTimeouts === 'object');
      ownTimeouts = enabled ? frame.serverTimeouts : {};
    } else if (enabled && frame?.type === 'server_timeout_updated' && typeof frame.serverId === 'string') {
      ownTimeouts = { ...ownTimeouts, [frame.serverId]: frame.timeoutUntil };
      if (Number(frame.timeoutUntil) > Date.now() && voiceRoom?.startsWith(frame.serverId + ':')) {
        leaveServerVoice(false);
        showAlert('Voice ended because you were temporarily timed out in this server.', 'Server timeout');
      }
      if (currentServer?.id === frame.serverId && !document.getElementById('serverSettingsModal')?.classList.contains('hidden')) {
        window.renderServerSettings();
      }
    }
    return result;
  };

  const joinVoice = window.joinServerVoice;
  window.joinServerVoice = function () {
    if (enabled && Number(ownTimeouts[currentServer?.id]) > Date.now()) {
      showAlert('You cannot join voice while timed out in this server.', 'Server timeout');
      return Promise.resolve();
    }
    return joinVoice.apply(this, arguments);
  };

  const renderServer = window.renderServerSettings;
  window.renderServerSettings = function () {
    renderServer.apply(this, arguments);
    const card = document.getElementById('serverSettingsCard');
    const server = currentServer;
    const actor = me?.id;
    if (!enabled || !server?.id || !card || !actor) return;
    const panel = document.createElement('section');
    panel.id = 'serverTimeoutSettings';
    const heading = document.createElement('h3');
    heading.textContent = 'Server timeouts';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const ownUntil = ownTimeouts[server.id];
    if (Number(ownUntil) > Date.now()) {
      status.textContent = 'You are timed out until ' + new Date(ownUntil).toLocaleString() + '. You can still read channels.';
    }
    const load = document.createElement('button');
    load.type = 'button';
    load.textContent = 'Open timeout settings';
    const body = document.createElement('div');
    panel.append(heading,status,load,body);
    card.append(panel);
    const valid = () => panel.isConnected && me?.id===actor && currentServer?.id===server.id;
    const url = '/api/moderation/server-timeouts/' + encodeURIComponent(server.id);
    let busy = false;
    const when = until => new Date(until).toLocaleString();

    function display(data) {
      body.replaceChildren();
      if (Number(data.timeoutUntil) > Date.now()) {
        status.textContent = 'You are timed out until ' + when(data.timeoutUntil) + '. You can still read channels.';
      }
      if (!data.canManage || !Array.isArray(data.members)) {
        if (!status.textContent) status.textContent = 'Only this server’s authorized moderators can manage timeouts.';
        return;
      }
      if (!data.members.length) {
        body.textContent = 'There are no members you can moderate.';
        return;
      }
      const form = document.createElement('form');
      const target = document.createElement('select');
      const duration = document.createElement('input');
      const reason = document.createElement('input');
      const labels = [
        [target, 'Member'],
        [duration, 'Timeout length in minutes'],
        [reason, 'Private reason (visible to server owners)'],
      ];
      for (const [control,text] of labels) {
        const label = document.createElement('label');
        label.className = 'row';
        label.append(text,control);
        form.append(label);
      }
      for (const person of data.members) {
        const option = document.createElement('option');
        option.value = person.username;
        option.textContent = person.username +
          (person.delegate ? ' (timeout moderator)' : '') +
          (person.timeoutUntil ? ' (timed out until ' + when(person.timeoutUntil) + ')' : '');
        target.append(option);
      }
      duration.type = 'number';
      duration.min = '1'; duration.max = '10080'; duration.value = '15'; duration.step = '1';
      reason.maxLength = 200;
      form.addEventListener('submit',event => event.preventDefault());
      const buttons = document.createElement('div');
      buttons.className = 'row';
      form.append(buttons);
      const actions = [
        ['timeout','Time out'],
        ['clear','End timeout'],
        ...(data.canGrant ? [['grant','Grant timeout moderation'],['revoke','Remove timeout moderation']] : []),
      ];
      for (const [action,title] of actions) {
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.textContent = title;
        trigger.addEventListener('click',async () => {
          const person = target.value;
          const details = reason.value.trim();
          if (!person || busy) return;
          if ((action==='timeout' || action==='clear') && !details) {
            status.textContent = 'Enter a private moderation reason.';
            reason.focus();
            return;
          }
          if (action==='timeout' && !duration.reportValidity()) return;
          if (!(await showConfirm(title + ' for ' + person + '?', 'Confirm server moderation')) || !valid() || busy) return;
          await request({action,username:person,
            ...(action==='timeout' ? { durationMinutes:Number(duration.value) } : {}),
            ...(action==='timeout'||action==='clear' ? {reason:details} : {}),
          });
        });
        buttons.append(trigger);
      }
      body.append(form);
      if (data.canGrant && Array.isArray(data.audit)) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Private timeout audit';
        const list = document.createElement('ul');
        for (const entry of data.audit) {
          const row = document.createElement('li');
          row.textContent = entry.username + ' · ' + entry.action + ' · ' + entry.actor +
            ' · ' + when(entry.at) + (entry.reason ? ' · ' + entry.reason : '');
          list.append(row);
        }
        details.append(summary,list);
        body.append(details);
      }
    }

    async function request(payload) {
      if (!valid() || busy) return;
      busy = true;
      load.disabled = true;
      status.textContent = payload ? 'Saving…' : 'Loading…';
      try {
        const response = await fetch(url,{
          cache:'no-store',
          signal:AbortSignal.timeout(10000),
          ...(payload ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)} : {}),
        });
        const data = await response.json();
        if (!valid()) return;
        if (!response.ok) throw new Error(data?.error || 'Could not confirm this action.');
        status.textContent = payload ? 'Server moderation updated.' : '';
        display(data);
      } catch(error) {
        if (valid()) status.textContent = error.message || 'Could not confirm this action.';
      } finally {
        busy = false;
        if (valid()) load.disabled = false;
      }
    }
    load.addEventListener('click',() => void request());
  };
})();
