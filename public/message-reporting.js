(() => {
  'use strict';

  const dialog = $('messageReportDialog');
  const form = $('messageReportForm');
  const title = $('messageReportTitle');
  const privacy = $('messageReportPrivacy');
  const reason = $('messageReportReason');
  const description = $('messageReportDescription');
  const status = $('messageReportStatus');
  const submit = $('messageReportSubmit');
  const reasons = new Set(['harassment', 'hate', 'spam', 'privacy', 'threat', 'other']);
  let supportedSocket = null;
  let supportedAccount = null;
  let capabilities = {};
  let selection = null;
  let request = null;

  function available(kind) {
    const capability = kind === 'user' ? 'userReporting' :
      kind === 'group' ? 'groupMessageReporting' : 'messageReporting';
    return supportedSocket !== null && supportedSocket === ws &&
      ws.readyState === WebSocket.OPEN && supportedAccount !== null &&
      supportedAccount === me?.id && capabilities[capability] === true;
  }

  function targetFor(message) {
    if (typeof message?.id !== 'string' || !message.id ||
        typeof message.from !== 'string' || !message.from || message.from === me?.username) return null;
    if (currentGroupDm) {
      const groupId = currentGroupDm.id;
      return available('group') && typeof groupId === 'string' && groupId
        ? { kind: 'group', scope: groupId, messageId: message.id } : null;
    }
    if (!available('message')) return null;
    if (currentDM) {
      if (message.from !== currentDM || (message.to != null && message.to !== me.username)) return null;
      return { kind: 'dm', scope: currentDM, messageId: message.id };
    }
    if (currentServer && currentChannel?.type === 'text') {
      return { kind: 'channel', scope: scope(), messageId: message.id };
    }
    return null;
  }

  function clearSelection() {
    request?.abort();
    request = null;
    selection = null;
    submit.disabled = false;
    submit.hidden = false;
    $('messageReportCancel').textContent = 'Cancel';
    form.reset();
    status.textContent = '';
  }

  function openReport(target, source) {
    if (!available(target.kind) || dialog.open) return;
    clearSelection();
    selection = { target, source, socket: ws, account: me.id };
    title.textContent = target.kind === 'user' ? 'Report user' : 'Report message';
    privacy.textContent = target.kind === 'user'
      ? 'Only this account, the reason you choose, and any details you enter will be sent for moderator review. Don’t include passwords, private information, or private conversations.'
      : 'Only this message, the reason you choose, and any details you enter will be sent for moderator review. Don’t include passwords or private information.';
    dialog.showModal();
    reason.focus();
  }

  window.minecordProfileReportAction = function (username, source) {
    if (!available('user') || typeof username !== 'string' || !username ||
        username === me.username) return null;
    // Use the server-supplied account ID when available. Older profile views
    // may have only a canonical username; the server independently checks it.
    const subjectId = memberDirectory?.[username]?.id;
    const target = typeof subjectId === 'string' && subjectId
      ? { kind: 'user', subjectId } : { kind: 'user', subjectUsername: username };
    return () => openReport(target, source);
  };

  $('messageReportCancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    // A close event can be queued; don't clear a newly opened dialog.
    if (dialog.open) return;
    const source = selection?.source;
    clearSelection();
    if (source?.isConnected) source.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const active = selection;
    if (!active || request || !dialog.open || submit.hidden) return;
    if (!available(active.target.kind) || active.socket !== ws || active.account !== me?.id) {
      status.textContent = 'The connection changed. Reopen the item before reporting it.';
      return;
    }
    if (!reasons.has(reason.value) || description.value.length > 500) {
      status.textContent = 'Choose a reason and keep details to 500 characters or less.';
      return;
    }
    const controller = new AbortController();
    request = controller;
    submit.disabled = true;
    status.textContent = 'Sending report…';
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/moderation/reports', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...active.target,
          reason: reason.value,
          description: description.value.trim()
        })
      });
      if (selection !== active || !dialog.open) return;
      if (!response.ok) {
        status.textContent = response.status === 429
          ? 'Too many reports. Try again later.'
          : response.status === 401 || response.status === 403
            ? 'The report was not accepted. Sign in again or check your access.'
            : response.status === 404
              ? 'This ' + (active.target.kind === 'user' ? 'profile' : 'message') + ' is not available for reporting.'
              : 'The report was not accepted. Try again.';
        return;
      }
      const receipt = await response.json();
      if (selection !== active || !dialog.open) return;
      if (!receipt || typeof receipt.reportId !== 'string' || !receipt.reportId ||
          !['pending', 'reviewed', 'dismissed'].includes(receipt.status)) {
        status.textContent = 'No report confirmation was received. Try again.';
        return;
      }
      status.textContent = 'Report received. Thank you.';
      submit.hidden = true;
      $('messageReportCancel').textContent = 'Done';
    } catch {
      if (selection === active && dialog.open) {
        status.textContent = 'Could not confirm the report. Check your connection and try again.';
      }
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        request = null;
        submit.disabled = false;
      }
    }
  });

  const baseHandle = handle;
  handle = function (message) {
    if (message.type === 'ready') {
      $('minecordReviewReports').hidden = message.messageReview !== true;
      supportedSocket = ws ?? null;
      supportedAccount = message.me?.id ?? null;
      capabilities = {
        messageReporting: message.messageReporting === true,
        groupMessageReporting: message.groupMessageReporting === true,
        userReporting: message.userReporting === true
      };
    }
    return baseHandle(message);
  };

  const baseCreateMessageRow = createMessageRow;
  createMessageRow = function (message) {
    const row = baseCreateMessageRow(message);
    const target = targetFor(message);
    const bubble = row?.querySelector('.bubble');
    if (!target || row?.dataset.messageId !== message.id || !bubble) return row;

    const report = document.createElement('button');
    report.type = 'button';
    report.className = 'msgReport icon';
    report.textContent = 'Report';
    report.setAttribute('aria-label', 'Report message');
    report.addEventListener('click', () => openReport(target, report));
    bubble.append(report);
    return row;
  };
})();
