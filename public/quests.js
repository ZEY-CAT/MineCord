(() => {
  'use strict';

  function showQuests() {
    const panel = document.getElementById('minecordQuests');
    if (!panel.open) panel.showModal();
    loadQuests(panel);
  }

  function makeButton(anchorId, newId) {
    const anchor = document.getElementById(anchorId);
    if (!anchor) return;
    const button = document.createElement('button');
    button.id = newId;
    button.type = 'button';
    button.className = 'navItem minecordQuestsNav';
    button.textContent = 'Quests';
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

  function questCard(quest, panel) {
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
      card.append(field('p', `Claimed ${quest.claimedReward.toLocaleString()} MineCreds.`));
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
  async function loadQuests(panel) {
    const request = ++latestLoad;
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
      const { quests, canFindApprovalAccount } = await res.json();
      if (!Array.isArray(quests)) throw new Error();
      if (request !== latestLoad || !panel.open) return;
      status.textContent = quests.length ? 'You can claim a listed reward after the owner approves it for your account.' : 'No quests are available yet.';
      list.replaceChildren(...quests.map(quest => questCard(quest, panel)));
      lookup.hidden = canFindApprovalAccount !== true;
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
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
