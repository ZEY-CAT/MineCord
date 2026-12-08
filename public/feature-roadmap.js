(() => {
  'use strict';

  const sections = [
    { name: 'Available in MineCord', kind: 'available', entries: [
      { title: 'Messages, friends & servers', text: 'Start a direct or group chat, and use server channels to talk with your community.', target: '#addFriend', action: 'Add a friend' },
      { title: 'Inbox & Search', text: 'Find your existing chats and text channels. Inbox brings unread conversations, invites, and missed calls together.', target: '#appInboxSearch [aria-controls="mcQuickInbox"]', action: 'Open Inbox' },
      { title: 'Shop, MineCreds & Nitro', text: 'Use MineCreds in the Shop for eligible items and Nitro. Look in the Shop to see what is available to your account.', target: '#shopNav', action: 'Open Shop' },
      { title: 'Quests', text: 'See published quests and claim a MineCreds reward after the owner approves your completion.', target: '#minecordQuestsNav', action: 'View Quests' },
      { title: 'Pets', text: 'Customize, play with, and care for your companion. Floating desktop pets depend on the installed app.', target: '#minecordCompanionToggle, #minecordCompanionMobileToggle', action: 'Open Companion' },
      { title: 'Mini Games', text: 'Play classic Mini Games from the sidebar.', target: '#sidebarScroll .mcGamesLink, #sideDrawer .mcGamesLink', action: 'Open Mini Games' },
      { title: 'Rich Presence', text: 'Choose whether to show what you are playing. Game detection depends on the platform and setup. Shared activity respects your privacy settings.', target: '#profileBtn', then: '[data-settings-category="activity"]', action: 'Open Activity Settings' }
    ] },
    { name: 'Still verifying', kind: 'testing', entries: [
      { title: 'Voice & video across networks', text: 'Calling is in the app. Real-device checks are still needed to confirm reliability between Wi-Fi and cellular data.' },
      { title: 'Desktop updates', text: 'A published build and update check are not the same as verifying an upgrade from an older installed app.' }
    ] },
    { name: 'Prototype', kind: 'prototype', entries: [
      { title: 'Controller-friendly layout', text: 'A browser preview is being explored. It is not a native console release or a promise of platform support.' },
      { title: 'Xbox Edition', text: 'Evaluating Xbox One and Series X|S as a native app. No retail app or Xbox activity access is verified.' },
      { title: 'Console rich presence', text: 'Exploring opt-in activity sharing. Live activity requires authorized platform access.' }
    ] },
    { name: 'Awaiting requirements', kind: 'pending', entries: [
      { title: 'PlayStation Edition', text: 'PS4 and PS5 are targets only. Native development and Store distribution depend on platform approval.' },
      { title: 'Nintendo Switch Edition', text: 'Controller UI is in development. Native distribution requires Nintendo development access and approval.' },
      { title: 'Nintendo Switch 2 Edition', text: 'A separate target. Native development access and device compatibility are not confirmed.' },
      { title: 'GPLv3 licensing', text: 'GPLv3 is preferred, not applied. Dependency and rights checks and guardian review come first.' },
      { title: 'SignPath code signing', text: 'Preparing eligibility and signing checks. No application has been submitted.' }
    ] },
    { name: 'Planned', kind: 'planned', entries: [
      { title: 'MineCord Minecraft Java Client', text: 'Roadmap only. No client is included.' },
      { title: 'MineCord Eaglercraft Client', text: 'Roadmap only for web and desktop. No client is included; distribution depends on licensing clearance.' }
    ] }
  ];

  function getRoadmapSections(eaglerControlsAllowed) {
    return sections.map(section => ({
      ...section,
      entries: section.entries.filter(entry => eaglerControlsAllowed === true || entry.title !== 'MineCord Eaglercraft Client')
    }));
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { sections, getRoadmapSections };
  if (typeof document === 'undefined' || document.getElementById('minecordRoadmap')) return;
  const hosts = [
    { after: '#tipsNav', mobile: false, id: 'minecordRoadmapNav' },
    { after: '#drawerTipsNav', mobile: true, id: 'minecordDrawerRoadmapNav' }
  ].filter(item => document.querySelector(item.after));
  if (!hosts.length) return;

  function element(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  }

  const modal = element('dialog', 'mcRoadmap');
  modal.id = 'minecordRoadmap';
  modal.setAttribute('aria-labelledby', 'minecordRoadmapTitle');
  modal.setAttribute('aria-describedby', 'minecordRoadmapDescription');
  const hero = element('header', 'mcRoadmapHead');
  const brand = element('img', 'mcRoadmapLogo');
  brand.src = '/icons/minecord-icon.svg?v=white-cube-v1';
  brand.alt = '';
  brand.width = brand.height = 40;
  const heading = element('div', 'mcRoadmapHeading');
  const title = element('h2', '', 'Features Roadmap');
  title.id = 'minecordRoadmapTitle';
  const desc = element('p', '', 'What you can use now, what still needs testing, and what’s experimental.');
  desc.id = 'minecordRoadmapDescription';
  heading.append(title, desc);
  const close = element('button', 'mcRoadmapClose', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close Features Roadmap');
  close.addEventListener('click', () => modal.close());
  hero.append(brand, heading, close);
  modal.append(hero);
  const body = element('div', 'mcRoadmapBody');
  modal.append(body);
  document.body.append(modal);

  let returnFocus = null;
  let jumping = false;

  function render() {
    const rendered = getRoadmapSections(window.MineCordEaglerPlatform?.allowsControls).map(section => {
      const block = element('section', 'mcRoadmapGroup');
      const name = element('h3', 'mcRoadmapGroupTitle', section.name);
      name.id = 'minecordRoadmap-' + section.kind;
      name.dataset.stage = section.kind;
      block.setAttribute('aria-labelledby', name.id);
      const list = element('ul', 'mcRoadmapGrid');
      for (const entry of section.entries) {
        const card = element('li', 'mcRoadmapItem');
        card.append(element('h4', '', entry.title), element('p', '', entry.text));
        if (entry.target && document.querySelector(entry.target)) {
          const control = element('button', 'mcRoadmapAction', entry.action + ' →');
          control.type = 'button';
          control.addEventListener('click', () => {
            const matches = Array.from(document.querySelectorAll(entry.target));
            const target = matches.find(node => node.getClientRects().length) || matches[0];
            if (!target) return;
            jumping = true;
            modal.close();
            if (target.getClientRects().length) target.focus({ preventScroll: true });
            target.click();
            if (entry.then) document.querySelector(entry.then)?.click();
          });
          card.append(control);
        }
        list.append(card);
      }
      block.append(name, list);
      return block;
    });
    body.replaceChildren(...rendered);
    modal.scrollTop = 0;
  }

  for (const item of hosts) {
    const trigger = element('button', 'navItem mcRoadmapNav');
    trigger.id = item.id;
    trigger.type = 'button';
    trigger.innerHTML = '<svg class="uiIcon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 6h14M5 12h14M5 18h14"/><circle cx="9" cy="6" r="2" fill="var(--side,#1c2029)"/><circle cx="15" cy="12" r="2" fill="var(--side,#1c2029)"/><circle cx="10" cy="18" r="2" fill="var(--side,#1c2029)"/></svg><span>Features Roadmap</span>';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', modal.id);
    trigger.addEventListener('click', () => {
      if (modal.open) return;
      jumping = false;
      returnFocus = item.mobile ? document.getElementById('sideDrawerBtn') : trigger;
      if (item.mobile && typeof window.closeDrawer === 'function') window.closeDrawer('side');
      render();
      modal.showModal();
      close.focus();
    });
    document.querySelector(item.after).after(trigger);
  }

  modal.addEventListener('click', event => {
    if (event.target !== modal) return;
    const box = modal.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) modal.close();
  });
  modal.addEventListener('close', () => {
    if (!jumping) returnFocus?.focus({ preventScroll: true });
  });
})();
