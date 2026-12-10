(() => {
  'use strict';

  const dialog = $('messageReportDialog');
  const form = $('messageReportForm');
  const reason = $('messageReportReason');
  const description = $('messageReportDescription');
  const status = $('messageReportStatus');
  const submit = $('messageReportSubmit');
  const reasons = new Set(['harassment', 'hate', 'spam', 'privacy', 'threat', 'other']);
  let supportedSocket = null;
  let supportedAccount = null;
  let selection = null;
  let request = null;

  function available() {
    return supportedSocket !== null && supportedSocket === ws &&
      ws.readyState === WebSocket.OPEN && supportedAccount !== null &&
      supportedAccount === me?.id;
  }

  function targetFor(message) {
    if (!available() || !message?.id || !message.from ||
        message.from === me.username || currentGroupDm) return null;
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
    if (!available() || dialog.open) return;
    clearSelection();
    selection = { target, source, socket: ws, account: me.id };
    dialog.showModal();
    reason.focus();
  }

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
    if (!available() || active.socket !== ws || active.account !== me?.id) {
      status.textContent = 'The connection changed. Reopen this message before reporting it.';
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
              ? 'This message is no longer available for reporting.'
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
      supportedSocket = message.messageReporting === true ? ws : null;
      supportedAccount = message.messageReporting === true ? message.me?.id ?? null : null;
    }
    return baseHandle(message);
  };

  const baseAddMessage = addMessage;
  addMessage = function (message) {
    const list = $('messages');
    const previous = list.lastElementChild;
    const result = baseAddMessage(message);
    const row = list.lastElementChild;
    const target = targetFor(message);
    const bubble = row?.querySelector('.bubble');
    if (!target || row === previous || row?.dataset.messageId !== message.id || !bubble) return result;

    const report = document.createElement('button');
    report.type = 'button';
    report.className = 'msgReport icon';
    report.textContent = 'Report';
    report.setAttribute('aria-label', 'Report message');
    report.addEventListener('click', () => openReport(target, report));
    bubble.append(report);
    return result;
  };
})();
