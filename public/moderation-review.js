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
      heading.textContent = categories.get(row.reason) || 'Message report';
      article.append(heading);
      paragraph(article, row.kind === 'dm' ? 'Direct message' : 'Channel message');
      if (typeof row.subjectId === 'string') paragraph(article, 'Reported account: ' + row.subjectId);
      if (typeof row.messageText === 'string') paragraph(article, 'Reported message: ' + row.messageText);
      if (typeof row.description === 'string') paragraph(article, 'Optional details: ' + row.description);
      action(article, 'Mark reviewed', () => void resolve(row.reportId, 'reviewed'));
      action(article, 'Dismiss report', () => void resolve(row.reportId, 'dismissed'));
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
    } catch {
      // Never display a raw response, diagnostic, or stale private evidence.
      list.replaceChildren();
      status.textContent = 'MineCord couldn’t confirm this action. Refresh to check again.';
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
      status.textContent = 'Report updated. ' + count + ' shown.';
    });
  }

  function refreshReports() {
    return run(async () => {
      const count = await load();
      status.textContent = count ? count + ' pending reports shown.' : 'No pending reports.';
    });
  }
  // Do not leave previous private evidence visible in a restored browser page.
  window.addEventListener('pagehide', () => {
    list.replaceChildren();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) void refreshReports();
  });
  refresh.addEventListener('click', () => void refreshReports());
  void refreshReports();
})();
