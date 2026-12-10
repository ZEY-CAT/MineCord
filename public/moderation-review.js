(() => {
  'use strict';
  const list = document.getElementById('review-reports');
  const status = document.getElementById('review-status');
  const refresh = document.getElementById('refresh');
  const categories = new Map([
    ['harassment', 'Harassment'], ['hate', 'Hateful conduct'], ['spam', 'Spam or scam'],
    ['privacy', 'Personal information'], ['threat', 'Threat or safety concern'], ['other', 'Other'],
  ]);
  let busy = false;
  let pendingRemoval = null;
  const removal = document.getElementById('confirm-removal');

  function paragraph(parent, text) {
    const item = document.createElement('p');
    item.textContent = text;
    parent.append(item);
  }

  function action(parent, label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', handler);
    parent.append(button);
  }

  async function request(path, options) {
    const response = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 409) {
      const conflict = new Error('The message changed or is no longer available.');
      conflict.name = 'ReviewConflict';
      throw conflict;
    }
    if (!response.ok) throw new Error('Review unavailable');
    return response.json();
  }

  async function load() {
    const body = await request('/api/moderation/reports');
    if (!Array.isArray(body.reports)) throw new Error('Invalid queue');
    list.replaceChildren();
    for (const row of body.reports) {
      if (!row || typeof row.reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(row.reportId)) continue;
      const article = document.createElement('article');
      const heading = document.createElement('h2');
      heading.textContent = categories.get(row.reason) || 'Safety report';
      article.append(heading);
      const kindLabels = { dm: 'Direct message', channel: 'Channel message',
        group: 'Group message', user: 'User profile', server: 'Server' };
      paragraph(article, kindLabels[row.kind] || 'Report');
      if (row.kind === 'server') {
        if (typeof row.serverId === 'string') paragraph(article, 'Reported server: ' + row.serverId);
      } else {
        if (typeof row.subjectId === 'string') paragraph(article, 'Reported account: ' + row.subjectId);
        if (typeof row.messageText === 'string') paragraph(article, 'Reported message: ' + row.messageText);
      }
      if (typeof row.description === 'string') paragraph(article, 'Optional details: ' + row.description);
      action(article, 'Mark reviewed', () => void resolve(row.reportId, 'reviewed'));
      action(article, 'Dismiss report', () => void resolve(row.reportId, 'dismissed'));
      if (['dm', 'channel', 'group'].includes(row.kind) && row.canRemove === true) {
        action(article, 'Remove message', () => {
          if (busy || removal.open) return;
          pendingRemoval = row.reportId;
          removal.showModal();
        });
      }
      list.append(article);
    }
    return list.childElementCount;
  }

  async function run(job) {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    for (const button of list.querySelectorAll('button')) button.disabled = true;
    try {
      await job();
    } catch (error) {
      // Never display a raw response, diagnostic, or stale private evidence.
      list.replaceChildren();
      status.textContent = error.name === 'ReviewConflict'
        ? 'The message changed or is no longer available. Nothing was removed. Refresh to check again.'
        : 'MineCord couldn’t confirm this action. Refresh to check again.';
    } finally {
      busy = false;
      refresh.disabled = false;
      for (const button of list.querySelectorAll('button')) button.disabled = false;
    }
  }

  async function resolve(reportId, decision) {
    return run(async () => {
      const body = await request('/api/moderation/reports/' + encodeURIComponent(reportId) + '/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
      });
      if (body.reportId !== reportId || body.status !== decision) throw new Error('Invalid receipt');
      const count = await load();
      status.textContent = (decision === 'removed' ? 'Message removed. ' : 'Report updated. ') + count + ' shown.';
    });
  }

  function refreshReports() {
    return run(async () => {
      const count = await load();
      status.textContent = count ? count + ' pending reports shown.' : 'No pending reports.';
    });
  }
  // Consume the selection synchronously. Native dialog close events are queued,
  // and a previous cancel must never clear a newly opened confirmation.
  removal.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const reportId = pendingRemoval;
    pendingRemoval = null;
    removal.close();
    if (reportId && event.submitter?.value === 'remove') void resolve(reportId, 'removed');
  });
  removal.addEventListener('cancel', () => { pendingRemoval = null; });
  // Do not leave previous private evidence visible in a restored browser page.
  window.addEventListener('pagehide', () => {
    pendingRemoval = null;
    if (removal.open) removal.close();
    list.replaceChildren();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) void refreshReports();
  });
  refresh.addEventListener('click', () => void refreshReports());
  void refreshReports();
})();
