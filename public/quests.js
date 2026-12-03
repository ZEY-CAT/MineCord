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

  function questCard(quest) {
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
    return card;
  }

  let latestLoad = 0;
  async function loadQuests(panel) {
    const request = ++latestLoad;
    const list = panel.querySelector('.minecordQuestList');
    const status = panel.querySelector('.minecordQuestStatus');
    list.replaceChildren();
    status.textContent = 'Loading quests…';
    try {
      const res = await fetch('/api/quests', { cache: 'no-store' });
      if (request !== latestLoad || !panel.open) return;
      if (res.status === 401) { status.textContent = 'Sign in to see quests.'; return; }
      if (!res.ok) throw new Error();
      const { quests } = await res.json();
      if (!Array.isArray(quests)) throw new Error();
      if (request !== latestLoad || !panel.open) return;
      status.textContent = quests.length ? 'Rewards are listed for reference and are not awarded from this page.' : 'No quests are available yet.';
      list.replaceChildren(...quests.map(questCard));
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
    panel.innerHTML = '<header><h2 id="minecordQuestsHeading">Quests</h2><form method="dialog"><button type="submit">Close</button></form></header><p class="minecordQuestStatus" role="status"></p><section class="minecordQuestList" aria-label="Available quests"></section>';
    document.body.append(panel);
    makeButton('shopNav', 'minecordQuestsNav');
    makeButton('drawerShopNav', 'minecordDrawerQuestsNav');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
