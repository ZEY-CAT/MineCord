(() => {
  'use strict';

  let account = null;
  let hasNewRewards = false;
  let badgeRequest = 0;
  let accountRevision = 0;

  function setBadge(value) {
    hasNewRewards = value === true;
    for (const button of document.querySelectorAll('.minecordQuestsNav')) {
      button.querySelector('.minecordQuestBadge').hidden = !hasNewRewards;
      button.setAttribute('aria-label', hasNewRewards ? 'Quests, new rewards' : 'Quests');
    }
  }

  async function refreshBadge() {
    if (!account) return;
    const id = ++badgeRequest;
    try {
      const res = await fetch('/api/quests', { cache: 'no-store' });
      if (!res.ok || id !== badgeRequest) return;
      const result = await res.json();
      if (id === badgeRequest) setBadge(result?.autoClaims === true && result?.hasNewRewards === true);
    } catch { /* retain the last server-confirmed state until reconnect */ }
  }

  window.minecordQuestSession = id => {
    const next = typeof id === 'string' && id ? id : null;
    if (next !== account) {
      account = next;
      accountRevision++;
      badgeRequest++;
      latestLoad++;
      // The dialog may contain the previous account’s private reward state.
      const panel = document.getElementById('minecordQuests');
      if (panel?.open) panel.close();
      panel?.querySelector('.minecordQuestList')?.replaceChildren();
      setBadge(false);
    }
    if (account) refreshBadge();
  };

  window.minecordQuestReward = id => {
    if (!account || id !== account) return;
    const panel = document.getElementById('minecordQuests');
    if (panel?.open) loadQuests(panel);
    else refreshBadge();
  };

  function showQuests() {
    const panel = document.getElementById('minecordQuests');
    if (!panel.open) panel.showModal();
    loadQuests(panel, true);
  }

  function makeButton(anchorId, newId) {
    const anchor = document.getElementById(anchorId);
    if (!anchor) return;
    const button = document.createElement('button');
    button.id = newId;
    button.type = 'button';
    button.className = 'navItem minecordQuestsNav';
    const badge = field('span', '!');
    badge.className = 'minecordQuestBadge';
    badge.hidden = !hasNewRewards;
    badge.setAttribute('aria-hidden', 'true');
    button.append(document.createTextNode('Quests'), badge);
    button.setAttribute('aria-label', hasNewRewards ? 'Quests, new rewards' : 'Quests');
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'minecordQuests');
    button.addEventListener('click', showQuests);
    anchor.after(button);
  }

  function field(tag, value) {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  }

  function questCard(quest, panel, autoClaims = false) {
    const card = document.createElement('article');
    if (quest.imageUrl) {
      const picture = document.createElement('img');
      picture.alt = '';
      picture.loading = 'lazy';
      picture.decoding = 'async';
      picture.referrerPolicy = 'no-referrer';
      picture.addEventListener('error', () => picture.remove(), { once: true });
      picture.src = quest.imageUrl;
      card.append(picture);
    }
    card.append(field('h3', quest.title), field('p', quest.description),
      field('strong', `Listed reward: ${quest.rewardCredits.toLocaleString()} MineCreds`));
    if (Number.isSafeInteger(quest.claimedReward)) {
      const label = autoClaims && quest.autoCredited === true ? 'Automatically credited' : 'Claimed';
      card.append(field('p', `${label} ${quest.claimedReward.toLocaleString()} MineCreds.`));
    } else if (autoClaims) {
      if (quest.completionStatus === 'unsupported') card.append(field('p', 'Automatic completion cannot be verified yet.'));
      else if (quest.completionStatus === 'completed') card.append(field('p', quest.rewardCredits > 0 ? 'Completed. Reward pending.' : 'Completed.'));
      else if (quest.seasonEnded === true) card.append(field('p', 'Season ended. No eligible completion was verified.'));
      else if (quest.seasonStarted === false && typeof quest.seasonStartsAt === 'string' && Number.isFinite(Date.parse(quest.seasonStartsAt))) {
        card.append(field('p', 'Season starts ' + new Date(quest.seasonStartsAt).toLocaleString() + ' (your local time).'));
      } else if (typeof quest.seasonEndsAt === 'string' && Number.isFinite(Date.parse(quest.seasonEndsAt))) {
        card.append(field('p', 'Season ends ' + new Date(quest.seasonEndsAt).toLocaleString() + ' (your local time).'));
      } else card.append(field('p', 'In progress'));
    } else if (quest.canClaim === true) {
      const button = field('button', 'Claim reward');
      button.type = 'button';
      button.setAttribute('aria-label', `Claim reward for ${quest.title}`);
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        const status = panel.querySelector('.minecordQuestStatus');
        try {
          const res = await fetch('/api/quests/claim', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ questId: quest.id })
          });
          const result = await res.json();
          if (!res.ok) throw new Error(result?.error || 'Could not claim this reward.');
          if (!Number.isSafeInteger(result.claimedReward) || !Number.isSafeInteger(result.balance)) throw new Error('Could not confirm the claim. Try again.');
          if (!panel.open || !card.isConnected) return;
          const claimed = questCard({ ...quest, claimedReward: result.claimedReward }, panel);
          card.replaceWith(claimed);
          status.textContent = `Reward claimed. Your balance is ${result.balance.toLocaleString()} MineCreds.`;
        } catch (error) {
          if (panel.open && card.isConnected) status.textContent = error.message || 'Could not claim this reward. Try again.';
        } finally {
          button.disabled = false;
        }
      });
      card.append(field('p', 'Approved for you.'), button);
    }
    return card;
  }

  let latestLoad = 0;
  async function acknowledgeVisibleRewards(questIds, revision) {
    if (!account || !questIds.length || revision !== accountRevision) return;
    try {
      const res = await fetch('/api/quests/rewards/seen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questIds })
      });
      if (!res.ok || revision !== accountRevision) return;
      // Re-read the authoritative badge: another reward can arrive while the
      // previously displayed receipts are being acknowledged.
      refreshBadge();
    } catch { /* leave the server's badge intact */ }
  }

  async function loadQuests(panel, reconcile = false) {
    const request = ++latestLoad;
    const revision = accountRevision;
    const list = panel.querySelector('.minecordQuestList');
    const status = panel.querySelector('.minecordQuestStatus');
    const lookup = panel.querySelector('.minecordQuestAccount');
    lookup.hidden = true;
    lookup.reset();
    lookup.querySelector('output').textContent = '';
    list.replaceChildren();
    status.textContent = 'Loading quests…';
    try {
      const res = await fetch('/api/quests', { cache: 'no-store' });
      if (request !== latestLoad || !panel.open) return;
      if (res.status === 401) { status.textContent = 'Sign in to see quests.'; return; }
      if (!res.ok) throw new Error();
      let directory = await res.json();
      if (!Array.isArray(directory.quests)) throw new Error();
      const current = () => request === latestLoad && panel.open && revision === accountRevision;
      if (!current()) return;
      // Recover an award missed by the background event (e.g. a temporary
      // configuration or persistence failure). Badge refreshes stay read-only.
      // Never send a claimed quest ID or reward amount; the server rechecks
      // every eligible action and the durable wallet receipt.
      if (reconcile && account && directory.autoClaims === true && directory.quests.some(quest =>
        quest.completionStatus === 'completed' && Number.isSafeInteger(quest.rewardCredits) &&
        quest.rewardCredits > 0 && quest.claimedReward == null)) {
        try {
          await fetch('/api/quests/evaluate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        } catch { /* a lost response does not prove that the write failed */ }
        if (!current()) return;
        try {
          const refreshed = await fetch('/api/quests', { cache: 'no-store' });
          if (!current()) return;
          if (refreshed.status === 401 || refreshed.status === 403) {
            status.textContent = 'Sign in to see quests.';
            return;
          }
          if (refreshed.ok) {
            const candidate = await refreshed.json();
            if (Array.isArray(candidate.quests)) directory = candidate;
          }
        } catch { /* retain the last read; never infer a credit from POST */ }
      }
      if (!current()) return;
      const { quests, canFindApprovalAccount, autoClaims, hasNewRewards: unseen } = directory;
      status.textContent = quests.length
        ? autoClaims === true
          ? 'MineCord adds rewards automatically when it can verify you completed a quest.'
          : 'You can claim a listed reward after the owner approves it for your account.'
        : 'No quests are available yet.';
      list.replaceChildren(...quests.map(quest => questCard(quest, panel, autoClaims === true)));
      lookup.hidden = autoClaims === true || canFindApprovalAccount !== true;
      if (autoClaims === true && revision === accountRevision) {
        badgeRequest++;
        setBadge(unseen === true);
        const displayed = quests.filter(quest => quest.newReward === true && quest.autoCredited === true && Number.isSafeInteger(quest.claimedReward)).map(quest => quest.id);
        requestAnimationFrame(() => {
          if (panel.open && request === latestLoad) acknowledgeVisibleRewards(displayed, revision);
        });
      }
    } catch {
      if (request === latestLoad && panel.open) status.textContent = 'Could not load quests. Close this page and try again.';
    }
  }

  function init() {
    if (document.getElementById('minecordQuests')) return;
    const panel = document.createElement('dialog');
    panel.id = 'minecordQuests';
    if (typeof panel.showModal !== 'function') return;
    panel.setAttribute('aria-labelledby', 'minecordQuestsHeading');
    panel.innerHTML = '<header><h2 id="minecordQuestsHeading">Quests</h2><form method="dialog"><button type="submit">Close</button></form></header><p class="minecordQuestStatus" role="status"></p><section class="minecordQuestList" aria-label="Available quests"></section><form class="minecordQuestAccount" hidden autocomplete="off"><label>Find an account ID for your private reward list <input name="username" type="text" required maxlength="24" autocomplete="off"></label><button type="submit">Find account ID</button><output aria-live="polite"></output></form>';
    const lookup = panel.querySelector('.minecordQuestAccount');
    let lookupRevision = 0;
    lookup.addEventListener('reset', () => { lookupRevision++; });
    lookup.addEventListener('submit', async event => {
      event.preventDefault();
      const revision = ++lookupRevision;
      const username = lookup.elements.namedItem('username').value.trim();
      const output = lookup.querySelector('output');
      output.textContent = 'Looking up that username…';
      try {
        const res = await fetch('/api/quests/approval-account?' + new URLSearchParams({ username }), { cache: 'no-store' });
        const result = await res.json();
        if (revision !== lookupRevision || lookup.hidden || !panel.open) return;
        output.textContent = res.ok ? `${result.username}: ${result.accountId}` : (result.error || 'Could not find that account.');
      } catch {
        if (revision === lookupRevision && !lookup.hidden && panel.open) output.textContent = 'Could not look up that account. Try again.';
      }
    });
    document.body.append(panel);
    makeButton('shopNav', 'minecordQuestsNav');
    makeButton('drawerShopNav', 'minecordDrawerQuestsNav');
    if (typeof me !== 'undefined' && me?.id) window.minecordQuestSession(me.id);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
