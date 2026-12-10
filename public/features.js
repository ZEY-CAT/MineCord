(() => {
  // The hosted shop and its cosmetics work in both installed editions.
  // Lite continues to omit the account-merge and advanced owner panels.
  const liteEdition = window.MineCordEdition?.isLite() === true;

  const labels = {
    new_member: 'New Member',
    member: 'Member',
    tester: 'Tester',
    beta_tester: 'Beta Tester',
    youtuber: 'YouTuber',
    developer: 'Developer',
    moderator: 'Moderator',
    administrator: 'Administrator',
    app_owner: 'APP OWNER'
  };
  const roleClass = role => `role-${labels[role] ? role : 'member'}`;
  const badge = role => `<span class="roleBadge ${roleClass(role)}">${esc(labels[role] || labels.member)}</span>`;
  const titleBadge = title => title ? ` <span class="cosmeticTitle">${esc(title)}</span>` : '';
  const nitroTag = profile => profile?.cosmetics?.nitro === true ? ' <span class="shopNitroTag" title="MineCord Nitro">Nitro</span>' : '';
  const publicLooks = {
    decoration: { 'demo-decoration-aurora': 'aurora', 'demo-decoration-ember': 'ember' },
    nameplate: { 'demo-nameplate-neon': 'neon', 'demo-nameplate-royal': 'royal' },
    badge: { 'demo-badge-builder': 'builder', 'demo-badge-stargazer': 'stargazer' }
  };
  const look = (slot, key) => Object.hasOwn(publicLooks[slot], key) ? publicLooks[slot][key] : '';
  const lookClass = (slot, key) => {
    const value = look(slot, key);
    return value ? ` cosmetic-${slot}-${value}` : '';
  };
  function cosmeticBadge(key) {
    switch (look('badge', key)) {
      case 'builder': return '<span class="shopProfileBadge builder" title="Builder Badge" aria-label="Builder Badge">◆</span>';
      case 'stargazer': return '<span class="shopProfileBadge stargazer" title="Stargazer Badge" aria-label="Stargazer Badge">✦</span>';
      default: return '';
    }
  }
  function applyLook(element, slot, key) {
    if (!element) return;
    for (const name of Object.values(publicLooks[slot])) element.classList.toggle(`cosmetic-${slot}-${name}`, look(slot, key) === name);
  }
  function identityAvatar(profile) {
    return `<span class="avatar shopIdentityAvatar${lookClass('decoration', profile.cosmetics?.decoration)}" aria-hidden="true">${avatar(profile)}</span>`;
  }
  function nameColorFor(profile) {
    return /^#[0-9a-f]{6}$/i.test(profile?.nameColor || '') ? profile.nameColor : '';
  }
  function applyIdentityColor(element, profile, role = profile?.role) {
    if (!element) return;
    element.classList.toggle('appOwnerName', role === 'app_owner');
    element.style.color = nameColorFor(profile);
  }
  function identityName(profile, username) {
    const color = nameColorFor(profile);
    return `<span class="shopIdentityName shopDisplayName${lookClass('nameplate', profile.cosmetics?.nameplate)}${profile.role === 'app_owner' ? ' appOwnerName' : ''}"${color ? ` style="color:${color}"` : ''}>${esc(profile.displayName || username)}</span>`;
  }
  function refreshMessageCosmetics(profile, container = $('messages')) {
    if (!profile?.username || !container) return;
    for (const message of container.querySelectorAll('[data-shop-author]')) {
      if (message.dataset.shopAuthor !== profile.username) continue;
      applyLook(message.querySelector('.avatar'), 'decoration', profile.cosmetics?.decoration);
      applyLook(message.querySelector('.meta .name'), 'nameplate', profile.cosmetics?.nameplate);
      applyIdentityColor(message.querySelector('.meta .name'), profile);
      const flair = message.querySelector('.messageCosmetics');
      if (flair) flair.innerHTML = cosmeticBadge(profile.cosmetics?.badge) + titleBadge(profile.title) + nitroTag(profile);
    }
  }

  const presenceLabels = { online: 'Online', away: 'Away', dnd: 'Do Not Disturb', in_call: 'In Call', offline: 'Offline' };
  const presenceDotClass = status => presenceLabels[status] ? status : 'offline';
  const presenceLabel = status => presenceLabels[status] || presenceLabels.offline;
  const statusFor = username => {
    const profile = memberProfiles?.[username];
    if (profile?.presence) return profile.presence;
    return Array.isArray(online) && online.includes(username) ? 'online' : 'offline';
  };
  const presenceDot = status => `<span class="dot ${presenceDotClass(status)}" title="${presenceLabel(status)}" aria-label="Status: ${presenceLabel(status)}"></span>`;
  const gameNames = Object.freeze({
    java: 'Minecraft Java', bedrock: 'Minecraft Bedrock', eaglercraft: 'Eaglercraft',
    switch: 'Nintendo Switch', switch2: 'Nintendo Switch 2', iphone: 'iPhone', ipad: 'iPad'
  });
  function richPresenceLabel(username, profile, status) {
    if (profile?.manualPresence === 'offline') return 'Not on MineCord';
    if (profile?.manualPresence === 'dnd' || status === 'dnd') return presenceLabel('dnd');
    if (status === 'in_call') return presenceLabel(status);
    const activity = activities?.[username];
    const game = activity?.active === true ? (typeof activityGameLabel==='function' ? activityGameLabel(activity.game) : (Object.hasOwn(gameNames,activity.game)?gameNames[activity.game]:'')) : '';
    if (game) return activity.manual ? `Playing on ${game} (manual)` : `Playing ${game}`;
    if (profile?.appPresence === 'off_app' || status === 'offline') return 'Not on MineCord';
    if (profile?.appPresence === 'background') return 'Away from tab';
    if (profile?.manualPresence === 'away') return presenceLabel('away');
    return status === 'online' ? 'Online in MineCord' : presenceLabel(status);
  }
  function reportAppVisibility() {
    send({ type: 'app_visibility', visible: document.visibilityState === 'visible' });
  }
  document.addEventListener('visibilitychange', reportAppVisibility);
  function renderOwnPresence() {
    const status = me ? (chatTransportState === 'connected' ? (me.presence || statusFor(me.username)) : chatTransportState) : 'offline';
    const statusText = { connecting: 'Connecting…', reconnecting: 'Reconnecting…' }[status] || presenceLabel(status);
    const dot = $('mePresenceDot');
    if (dot) {
      dot.className = `presenceDot ${presenceDotClass(status)}`;
      dot.title = statusText;
      dot.setAttribute('aria-label', `Status: ${statusText}`);
    }
    const label = $('meStatus');
    if (label) {
      label.textContent = statusText;
      label.title = `${statusText} - click to change`;
    }
    const select = $('settingsPresence');
    if (select) select.value = status === 'in_call' ? 'in_call' : (me?.manualPresence || 'online');
    document.body.classList.toggle('presence-dnd', me?.manualPresence === 'dnd');
  }
  window.renderMineCordOwnPresence = renderOwnPresence;
  if ($('meStatus')) {
    $('meStatus').addEventListener('click', () => {
      renderUser();
      show('settingsModal');
      setTimeout(() => $('settingsPresence')?.focus(), 0);
    });
  }
  $('profileBtn')?.addEventListener('click', () => renderOwnPresence());
  if ($('settingsPresence')) {
    $('settingsPresence').addEventListener('change', event => {
      const status = event.target.value;
      if (status === 'in_call') {
        event.target.value = me?.manualPresence || 'online';
        return;
      }
      send({ type: 'presence_update', status });
    });
  }
  const style = document.createElement('style');
  style.textContent = `
    .roleBadge{display:inline-flex;align-items:center;border:1px solid #5865f2;border-radius:999px;padding:1px 7px;color:#cdd0ff;background:#292b48;font-size:10px;font-weight:700;line-height:1.5;white-space:nowrap}
    .cosmeticTitle{display:inline-block;border-radius:4px;padding:1px 6px;background:#3a3020;color:#ffe0a7;font-size:10px;font-weight:700;line-height:1.5}
    .cosmetic-decoration-aurora{box-shadow:0 0 0 2px #54ddeb,0 0 10px #6576da}
    .cosmetic-decoration-ember{box-shadow:0 0 0 2px #ff9a52,0 0 10px #b82f55}
    .shopNitroTag{display:inline-block;border-radius:999px;padding:1px 6px;background:#512884;color:#f9e6ff;font-size:11px;font-weight:800;white-space:nowrap}
    .cosmetic-nameplate-neon,.cosmetic-nameplate-royal{border-radius:5px;padding:1px 4px}
    .cosmetic-nameplate-neon{background:#123a45;color:#bcfaff}
    .cosmetic-nameplate-royal{background:#30204f;color:#f0ddff}
    .shopProfileBadge{display:inline-flex;align-items:center;justify-content:center;flex:none;width:19px;height:19px;border:1px solid currentColor;border-radius:5px;font:700 13px/1 system-ui,sans-serif;margin-inline:4px 1px}
    .shopProfileBadge.builder{background:#263a47;color:#dcf0ff}
    .shopProfileBadge.stargazer{background:#30224e;color:#efddff}
    .shopIdentityAvatar{display:grid;place-items:center;flex:none;width:22px;height:22px;margin-inline:1px;font-size:11px}
    .shopIdentityAvatar img{width:100%;height:100%;object-fit:cover}
    .shopIdentityName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .messageCosmetics{display:inline-flex;align-items:center;gap:3px}
    .messageCosmetics:empty{display:none}
    :root[data-cosmetic-theme="forest"]{--look-main:#12291f;--look-surface:#203b2b;--look-bubble:#243f30;--look-accent:#84dfa3}
    :root[data-cosmetic-theme="midnight"]{--look-main:#101522;--look-surface:#202b46;--look-bubble:#26334e;--look-accent:#a6b8ef}
    :root[data-cosmetic-theme] .app>.main{background:var(--look-main)}
    :root[data-cosmetic-theme] :is(.app .rail,.app .side,.app .right,.app .top,.sideDrawer,.rightDrawer,.sideDrawer .side,.rightDrawer .right,.drawerHeader,.userBar,.composer){background:var(--look-surface)}
    :root[data-cosmetic-theme] :is(.app .bubble,.app .composerBox){background:var(--look-bubble)}
    :root[data-cosmetic-theme] .app .composerBox:focus-within{border-color:var(--look-accent)}
    .role-new_member{border-color:#60646c;color:#c2c6ce;background:#303238}.role-developer{border-color:#43b581;color:#93e4b5;background:#19382b}
    .appOwnerName{color:#880000!important;background:#fff0f0!important;border-radius:4px;padding:0 .23em}.role-moderator{border-color:#55a9ea;color:#9ad2ff;background:#183249}.role-administrator,.role-app_owner{border-color:#efaa56;color:#ffd09a;background:#3a2c1b}
    #shopModal{z-index:1210}#purchaseModal{z-index:1220}
    #shopModal>.featureCard{width:min(960px,100%);max-height:calc(100dvh - 40px);min-height:0;margin:0;padding:0;overflow:hidden;display:flex;flex-direction:column}
    #purchaseModal>.card{width:min(480px,100%);min-height:0;margin:0;overflow-wrap:anywhere}
    #purchaseModal .row,.shopItemBody .row{flex-wrap:wrap}
    #shopModal button,#purchaseModal button{min-height:44px}
    #shopModal button:disabled,#purchaseModal button:disabled{opacity:.62}
    #shopStatus:not(.hidden){margin-bottom:12px}
    .featureHead{flex:none;background:#1e1f22;border-bottom:1px solid #34363c;padding:18px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px;z-index:1}
    .featureBody{flex:1 1 auto;min-height:0;padding:20px 22px;overflow:auto;overscroll-behavior:contain}.shopBalance{display:flex;align-items:center;gap:10px;padding:12px 15px;border:1px solid #41444d;border-radius:10px;background:#25272d}
    .shopCoin{width:32px;height:32px;color:#f1c76e}.shopTabs,.shopCategories{display:flex;gap:8px;flex-wrap:wrap;margin:15px 0}
    .shopTabs button.selected,.shopCategories button.selected{background:#5865f2}.shopGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:14px}
    .shopItem{background:#25272d;border:1px solid #383a42;border-radius:10px;overflow:hidden;display:flex;flex-direction:column}
    .shopPreview{height:105px;display:grid;place-items:center;background:#313338;border-bottom:1px solid #3b3d45}
    .shopPreview svg{width:42px;height:42px;color:#fff;filter:drop-shadow(0 2px 5px #0008)}
    .shopItemBody{padding:14px;display:flex;flex-direction:column;gap:8px;flex:1}.shopItemBody p{margin:0;min-height:38px;line-height:1.45}
    .demoTag{font-size:10px;font-weight:800;letter-spacing:.08em;color:#f1c76e}.shopPrice{font-weight:700}
    .shopRows{display:grid;gap:8px}.shopRow{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border-radius:7px;background:#25272d}
    .shopRow small{display:block;color:#b5bac1;margin-top:3px}.shopRow { flex-wrap:wrap }
    .accountPanel{border-top:1px solid #3a3c43;margin-top:20px;padding-top:16px}.mergeGrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .mergeGrid input,.mergeGrid select{width:100%;padding:10px;border:1px solid #4a4d53;background:#111214;color:#fff;border-radius:4px;margin:5px 0 12px}
    .mergePreview{padding:14px;margin-top:12px;border:1px solid #5865f2;border-radius:8px;background:#202234}.roleAudit{font-size:12px}
    @media(max-width:768px), (max-width:980px) and (max-height:480px) and (pointer:coarse){
      #shopModal{align-items:stretch;justify-content:center;padding:max(8px,env(safe-area-inset-top,0px)) max(8px,env(safe-area-inset-right,0px)) max(8px,env(safe-area-inset-bottom,0px)) max(8px,env(safe-area-inset-left,0px))}
      #shopModal>.featureCard{max-height:none;margin:0}
      #purchaseModal>.card{margin:auto}
      .featureHead,.featureBody{padding:12px}.mergeGrid{grid-template-columns:1fr}
      .shopGrid{grid-template-columns:repeat(auto-fill,minmax(min(100%,165px),1fr))}
      .shopPreview{height:82px}
    }
  `;
  document.head.appendChild(style);

  document.querySelector('.iconSprite')?.insertAdjacentHTML('beforeend',
    '<symbol id="icon-shop" viewBox="0 0 24 24"><path d="M4 8h16l1 13H3L4 8Z"/><path d="M8 9V6a4 4 0 0 1 8 0v3M8 13h.01M16 13h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></symbol>');

  const nav = document.createElement('div');
  nav.className = 'nav';
  nav.innerHTML = '<div class="navItem" id="shopNav" role="button" tabindex="0"><svg class="uiIcon"><use href="#icon-shop"></use></svg> Shop</div>';
  const sideScroll = $('sidebarScroll');
  if (sideScroll) {
    const shopSection = document.createElement('div');
    shopSection.className = 'section';
    shopSection.textContent = 'SHOP';
    sideScroll.append(shopSection, nav);
  } else {
    $('dms').insertAdjacentElement('afterend', nav);
  }

  const shopModal = document.createElement('div');
  shopModal.id = 'shopModal';
  shopModal.className = 'modal featureModal hidden';
  shopModal.innerHTML = `
    <section class="card featureCard" role="dialog" aria-modal="true" aria-labelledby="shopTitle">
      <header class="featureHead"><div><h2 id="shopTitle" style="margin:0">MineCord Shop</h2><div class="muted">Demo items only. MineCreds have no real-world value.</div></div><button id="closeShop" aria-label="Close shop">Close</button></header>
      <div class="featureBody"><div id="shopStatus" class="muted" role="status">Loading shop…</div><button type="button" id="retryShop" class="hidden">Try again</button>
        <div id="shopContent" class="hidden"><div class="shopBalance"><svg class="shopCoin" aria-hidden="true"><use href="#icon-shop"></use></svg><div><b id="shopBalance"></b><div class="muted">TEST CURRENCY · NO REAL-WORLD VALUE</div></div></div>
          <div class="shopTabs" role="tablist"><button type="button" data-shop-tab="catalog" class="selected">Catalog</button><button type="button" data-shop-tab="nitro">Nitro</button><button data-shop-tab="inventory">My inventory</button><button data-shop-tab="transactions">Transactions</button></div>
          <div id="shopCategories" class="shopCategories" aria-label="Shop categories"></div><div id="shopView"></div>
        </div>
      </div>
    </section>
  `;
  document.body.appendChild(shopModal);

  const purchaseModal = document.createElement('div');
  purchaseModal.id = 'purchaseModal';
  purchaseModal.className = 'modal featureModal hidden';
  purchaseModal.innerHTML = `<section class="card" role="dialog" aria-modal="true" aria-labelledby="purchaseTitle"><h2 id="purchaseTitle">Confirm demo purchase</h2><p id="purchaseInfo"></p><p class="muted">This uses MineCreds only. No real money, payment details, or real-world value are involved.</p><div class="row"><button id="cancelPurchase">Cancel</button><button id="confirmPurchase" class="primary">Confirm demo purchase</button></div><div id="purchaseStatus" class="muted" role="status"></div></section>`;
  document.body.appendChild(purchaseModal);


  const shopState = { data: null, tab: 'catalog', category: 'All', selected: null, busy: false, revision: 0 };
  async function fetchJson(url, options = {}) {
    const response = await fetch(url, options);
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.error || 'The request could not be completed. Try again.');
    return result;
  }
  const isNitro = item => item?.id === 'minecord-nitro';
  const nitroShortfall = (item, balance) => isNitro(item) && !item.freeClaim ? Math.max(0, item.price - balance) : 0;
  const nitroShortfallText = amount => `You need ${amount.toLocaleString()} more MineCreds.`;
  const itemSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-user"></use></svg>';
  function safePreview(value) {
    return typeof value === 'string' && /^linear-gradient\([\w#%,. -]+\)$/.test(value) ? value : '#353840';
  }
  function showShopStatus(message, isError = false) {
    $('shopStatus').textContent = message;
    $('shopStatus').style.color = isError ? '#ff8a8a' : '';
    $('shopStatus').classList.toggle('hidden', !message);
  }
  const shopGuidance = 'Finish onboarding before buying or equipping cosmetics.';
  async function loadShop() {
    if (shopState.busy) return;
    const revision = ++shopState.revision;
    const accountId = me?.id;
    showShopStatus('Loading shop…');
    $('retryShop').classList.add('hidden');
    if (!shopState.data) $('shopContent').classList.add('hidden');
    try {
      const data = await fetchJson('/api/shop', { cache: 'no-store' });
      if (revision !== shopState.revision || accountId !== me?.id) return;
      shopState.data = data;
      showShopStatus(data.canPurchase === false ? shopGuidance : '');
      $('shopContent').classList.remove('hidden');
      renderShop();
      applyEquippedCosmetics();
    } catch (error) {
      if (revision !== shopState.revision || accountId !== me?.id) return;
      showShopStatus(error.message, true);
      $('retryShop').classList.remove('hidden');
    }
  }
  function renderShop() {
    const data = shopState.data;
    if (!data) return;
    $('shopTitle').textContent = shopState.tab === 'nitro' ? 'MineCord Nitro' : 'MineCord Shop';
    $('shopBalance').textContent = data.unlimitedCredits ? `Unlimited ${data.currency.name} · owner entitlement` : `${data.balance.toLocaleString()} ${data.currency.name}`;
    document.querySelectorAll('[data-shop-tab]').forEach(button => {
      const selected = button.dataset.shopTab === shopState.tab;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-selected', String(selected));
    });
    const disabled = data.canPurchase === false || shopState.busy ? ' disabled' : '';
    const categories = ['All', ...new Set(data.catalog.map(item => item.category))];
    $('shopCategories').classList.toggle('hidden', shopState.tab !== 'catalog');
    $('shopCategories').innerHTML = categories.map(category => `<button data-category="${esc(category)}" class="${shopState.category === category ? 'selected' : ''}">${esc(category)}</button>`).join('');
    if (shopState.tab === 'catalog' || shopState.tab === 'nitro') {
      const nitroOnly = shopState.tab === 'nitro';
      const items = data.catalog.filter(item => nitroOnly ? isNitro(item) : shopState.category === 'All' || item.category === shopState.category);
      $('shopView').innerHTML = items.length ? `<div class="shopGrid">${items.map(item => {
        const entry = data.inventory.find(ownedEntry => ownedEntry.itemId === item.id);
        const shortfall = entry ? 0 : nitroShortfall(item, data.balance);
        const action = entry
          ? isNitro(item) ? '<span class="muted">Active permanently</span>' : `<button class="secondary" data-equip="${esc(item.id)}" data-equipped="${entry.equipped}"${disabled}>${entry.equipped ? 'Unequip' : 'Equip'}</button>`
          : `<button class="primary" data-buy="${esc(item.id)}"${disabled}>${item.freeClaim ? 'Claim free Nitro' : shortfall ? 'Preview Nitro' : 'Preview &amp; buy'}</button>`;
        const icon = isNitro(item) ? '<img src="/icons/minecord-nitro.svg" alt="" width="64" height="64">' : itemSvg;
        return `<article class="shopItem"><div class="shopPreview" style="background:${safePreview(item.preview)}">${icon}</div><div class="shopItemBody"><div class="demoTag">${isNitro(item) ? (entry ? 'ACTIVE MEMBERSHIP' : 'PERMANENT MEMBERSHIP') : (entry ? 'OWNED COSMETIC' : 'DEMO COSMETIC')}</div><b>${esc(item.name)}</b><small class="muted">${esc(item.category)}</small><p class="muted">${esc(item.description)}</p>${shortfall ? `<small class="muted">${nitroShortfallText(shortfall)}</small>` : ''}<div class="row" style="justify-content:space-between;margin-top:auto"><span class="shopPrice">${item.freeClaim ? 'Free' : `${item.price.toLocaleString()} ${esc(data.currency.name)}`}</span>${action}</div></div></article>`;
      }).join('')}</div>` : `<div class="empty">${nitroOnly ? 'Nitro is not available on this MineCord server yet.' : 'No demo items in this category.'}</div>`;
    } else if (shopState.tab === 'inventory') {
      $('shopView').innerHTML = data.inventory.length ? `<div class="shopRows">${data.inventory.map(entry => `<div class="shopRow"><div><b>${esc(entry.item?.name || entry.itemId)}</b><small>${esc(entry.item?.category || 'Cosmetic')} · ${isNitro(entry.item) ? 'Active permanently' : entry.equipped ? 'Equipped' : 'Not equipped'}</small></div>${isNitro(entry.item) ? '' : `<button data-equip="${esc(entry.itemId)}" data-equipped="${entry.equipped}"${disabled}>${entry.equipped ? 'Unequip' : 'Equip'}</button>`}</div>`).join('')}</div>` : '<div class="empty">Your inventory is empty. Demo purchases appear here.</div>';
    } else {
      const rows = data.transactions;
      $('shopView').innerHTML = rows.length ? `<div class="shopRows">${rows.map(entry => `<div class="shopRow"><div><b>${entry.kind === 'quest_reward' ? 'Quest reward' : entry.kind === 'nitro_rebate' ? 'One-time MineCord Nitro rebate' : entry.kind === 'nitro_free_claim' ? 'Free MineCord Nitro claim' : entry.itemId === 'minecord-nitro' ? 'MineCord Nitro purchase' : entry.kind === 'demo_grant' ? 'One-time MineCreds grant' : entry.kind === 'owner_purchase' ? `Owner purchase · ${esc(data.catalog.find(item => item.id === entry.itemId)?.name || entry.itemId)}` : `Demo purchase · ${esc(data.catalog.find(item => item.id === entry.itemId)?.name || entry.itemId)}`}</b><small>${new Date(entry.createdAt).toLocaleString()}</small></div><b>${entry.amount > 0 ? '+' : ''}${entry.amount} ${esc(data.currency.name)}</b></div>`).join('')}</div>` : '<div class="empty">No transactions yet.</div>';
    }
  }
  function beginShopAction() {
    if (shopState.busy || !shopState.data || shopState.data.canPurchase === false) return false;
    shopState.busy = true;
    ++shopState.revision; // An in-flight catalog request must not overwrite a successful mutation.
    renderShop();
    return true;
  }
  function endShopAction() {
    shopState.busy = false;
    renderShop();
  }
  async function equipItem(itemId, equipped) {
    if (!beginShopAction()) return;
    const accountId = me?.id;
    try {
      const result = await fetchJson('/api/shop/equip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId, equipped }) });
      if (accountId !== me?.id) return;
      shopState.data.inventory = result.inventory.map(entry => ({ ...entry, item: entry.item || shopState.data.catalog.find(item => item.id === entry.itemId) }));
      if (me) {
        me.title = result.title;
        me.cosmetics = result.cosmetics || ownInventoryLooks();
        memberProfiles[me.username] = me;
        refreshMessageCosmetics(me);
        renderFriends();
        renderPeople();
      }
      renderUser();
      showShopStatus(equipped ? 'Cosmetic equipped.' : 'Cosmetic unequipped.');
      window.dispatchEvent(new Event('minecord:shop-updated'));
    } catch (error) {
      showShopStatus(error.message, true);
    } finally {
      endShopAction();
    }
  }
  function ownInventoryLooks() {
    const values = {};
    for (const entry of shopState.data?.inventory || []) {
      const slot = entry.item?.slot;
      if (entry.equipped && Object.hasOwn(publicLooks, slot) && look(slot, entry.itemId)) values[slot] = entry.itemId;
    }
    return values;
  }
  function applyEquippedCosmetics() {
    const equipped = (shopState.data?.inventory || []).filter(entry => entry.equipped);
    const own = me?.cosmetics || ownInventoryLooks();
    applyLook($('meAvatar'), 'decoration', own.decoration);
    applyLook($('settingsAvatar'), 'decoration', own.decoration);
    applyLook($('meName'), 'nameplate', own.nameplate);
    applyIdentityColor($('meName'), me);
    const ids = new Set(equipped.map(entry => entry.itemId));
    const root = document.documentElement;
    const theme = ids.has('demo-theme-forest') ? 'forest' : ids.has('demo-theme-midnight') ? 'midnight' : '';
    if (theme) {
      root.style.setProperty('--blue', theme === 'forest' ? '#84dfa3' : '#a6b8ef');
      root.dataset.cosmeticTheme = theme;
    } else {
      root.style.removeProperty('--blue');
      delete root.dataset.cosmeticTheme;
    }
    let cosmetics = $('profileCosmetics');
    if (!cosmetics) {
      cosmetics = document.createElement('div');
      cosmetics.id = 'profileCosmetics';
      cosmetics.className = 'muted';
      cosmetics.style.marginTop = '8px';
      $('settingsAvatar')?.parentElement?.appendChild(cosmetics);
    }
    let ownNitroTag = $('ownNitroTag');
    if (!ownNitroTag && $('meName')) {
      ownNitroTag = document.createElement('span');
      ownNitroTag.id = 'ownNitroTag';
      $('meName').after(ownNitroTag);
    }
    if (ownNitroTag) ownNitroTag.innerHTML = (me?.role === 'app_owner' ? badge(me.role) : '') + nitroTag(me);
    const names = equipped.map(entry => shopState.data?.catalog.find(item => item.id === entry.itemId)?.name).filter(Boolean);
    cosmetics.textContent = names.length ? `Equipped cosmetics: ${names.join(', ')}` : 'No cosmetics equipped.';
  }
  function preparePurchase(itemId) {
    const item = shopState.data?.catalog.find(entry => entry.id === itemId);
    if (!item || shopState.busy || shopState.data.canPurchase === false) return;
    const shortfall = nitroShortfall(item, shopState.data.balance);
    const key = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
    shopState.selected = { item, key };
    $('purchaseInfo').textContent = item.freeClaim
      ? 'Claim permanent MineCord Nitro for 0 MineCreds. This free offer does not include the purchase rebate.'
      : isNitro(item)
      ? `${item.name} costs ${item.price.toLocaleString()} MineCreds upfront, and returns ${item.rebate.toLocaleString()} MineCreds once. Your spendable balance for Nitro is ${shopState.data.balance.toLocaleString()}.`
      : shopState.data.unlimitedCredits
      ? `${item.name} is free for this owner account. You have unlimited MineCreds.`
      : `${item.name} costs ${item.price} MineCreds. Your current balance is ${shopState.data.balance}.`;
    $('purchaseTitle').textContent = isNitro(item) ? 'MineCord Nitro' : 'Confirm demo purchase';
    if (shortfall) $('purchaseInfo').textContent += ' ' + nitroShortfallText(shortfall);
    $('confirmPurchase').hidden = Boolean(shortfall);
    $('cancelPurchase').textContent = shortfall ? 'Close' : 'Cancel';
    $('confirmPurchase').textContent = item.freeClaim ? 'Claim free Nitro' : isNitro(item) ? 'Buy permanent Nitro' : 'Confirm demo purchase';
    $('purchaseStatus').textContent = '';
    show('purchaseModal');
  }
  async function confirmPurchase() {
    const selected = shopState.selected;
    if (!selected || nitroShortfall(selected.item, shopState.data?.balance ?? 0) || !beginShopAction()) return;
    const { item, key } = selected;
    const accountId = me?.id;
    $('confirmPurchase').disabled = true;
    $('cancelPurchase').disabled = true;
    $('purchaseStatus').textContent = 'Processing purchase…';
    try {
      const result = await fetchJson('/api/shop/purchase', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: item.id, idempotencyKey: key, freeClaim: item.freeClaim === true }) });
      if (accountId !== me?.id) return;
      const data = shopState.data;
      data.balance = result.balance;
      data.inventory = result.inventory || [...data.inventory, { itemId: item.id, item, equipped: false }];
      const newTransactions = [result.rebate, result.transaction].filter(transaction => transaction && !data.transactions.some(row => row.id === transaction.id));
      data.transactions = [...newTransactions, ...data.transactions].slice(0, 100);
      if (isNitro(item) && me) {
        me.cosmetics = { ...me.cosmetics, nitro: true };
        memberProfiles[me.username] = me;
        refreshMessageCosmetics(me);
        renderUser();
      }
      shopState.selected = null;
      show('purchaseModal', false);
      shopState.tab = 'inventory';
      showShopStatus(isNitro(item) ? 'MineCord Nitro is active permanently.' : 'Demo cosmetic purchased and added to your inventory.');
      window.dispatchEvent(new Event('minecord:shop-updated'));
    } catch (error) {
      // A retry of this confirmation reuses its purchase key if the first response was lost.
      $('purchaseStatus').textContent = error.message;
    } finally {
      $('confirmPurchase').disabled = false;
      $('cancelPurchase').disabled = false;
      endShopAction();
    }
  }
  let shopOpener = null;
  function openShop(tab, opener) {
    if (!me) return;
    shopOpener = opener;
    shopState.tab = tab;
    $('shopTitle').textContent = tab === 'nitro' ? 'MineCord Nitro' : 'MineCord Shop';
    show('shopModal');
    renderShop();
    $('closeShop').focus();
    void loadShop();
  }
  $('nitroTopBtn').onclick = () => openShop('nitro', $('nitroTopBtn'));
  $('shopNav').onclick = () => openShop('catalog', $('shopNav'));
  $('shopNav').onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('shopNav').click(); } };
  $('closeShop').onclick = () => {
    show('shopModal', false);
    shopOpener?.focus();
    shopOpener = null;
  };
  shopModal.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !$('purchaseModal').classList.contains('hidden')) return;
    event.preventDefault();
    event.stopPropagation();
    $('closeShop').click();
  });
  $('retryShop').onclick = () => loadShop();
  $('cancelPurchase').onclick = () => { shopState.selected = null; show('purchaseModal', false); };
  $('confirmPurchase').onclick = confirmPurchase;
  $('shopModal').addEventListener('click', event => {
    const tab = event.target.closest('[data-shop-tab]');
    const category = event.target.closest('[data-category]');
    const purchase = event.target.closest('[data-buy]');
    const equip = event.target.closest('[data-equip]');
    if (tab) { shopState.tab = tab.dataset.shopTab; renderShop(); }
    if (category) { shopState.category = category.dataset.category; renderShop(); }
    if (purchase) preparePurchase(purchase.dataset.buy);
    if (equip) equipItem(equip.dataset.equip, equip.dataset.equipped !== 'true');
  });

  const baseHandle = handle;
  handle = function (message) {
    if (message.type === 'ready') {
      memberProfiles = message.members || {};
      if (message.me) memberProfiles[message.me.username] = message.me;
      acceptedFriends = Array.isArray(message.friends) ? message.friends : [];
      incomingFriendRequests = Array.isArray(message.pendingFriendRequests) ? message.pendingFriendRequests.slice() : [];
      outgoingFriendRequests = Array.isArray(message.sentFriendRequests) ? message.sentFriendRequests.slice() : [];
    } else if (message.type === 'friend_request' && message.from) {
      includeFriendRequest(incomingFriendRequests, message.from);
      removeFriendRequest(outgoingFriendRequests, message.from);
    } else if (message.type === 'presence' && message.members) {
      memberProfiles = { ...memberProfiles, ...message.members };
      if (me?.username && message.members[me.username]) me = { ...me, ...message.members[me.username] };
    } else if (message.type === 'presence_updated' && message.user?.username) {
      memberProfiles[message.user.username] = message.user;
      if (me?.username === message.user.username) me = { ...me, ...message.user };
    } else if (message.type === 'profile' && message.me) {
      memberProfiles[message.me.username] = message.me;
    } else if (message.type === 'friend_profile' && message.user?.username) {
      memberProfiles[message.user.username] = message.user;
    } else if (message.type === 'friend_status' && message.user) {
      if (message.status === 'accepted') {
        if (!acceptedFriends.includes(message.user)) acceptedFriends = [...acceptedFriends, message.user].sort((a, b) => a.localeCompare(b));
        removeFriendRequest(incomingFriendRequests, message.user);
        removeFriendRequest(outgoingFriendRequests, message.user);
      } else if (message.status === 'pending') {
        includeFriendRequest(outgoingFriendRequests, message.user);
        removeFriendRequest(incomingFriendRequests, message.user);
      } else if (message.status === 'incoming') {
        includeFriendRequest(incomingFriendRequests, message.user);
        removeFriendRequest(outgoingFriendRequests, message.user);
      } else if (message.status === 'rejected') {
        removeFriendRequest(incomingFriendRequests, message.user);
        removeFriendRequest(outgoingFriendRequests, message.user);
      } else if (message.status === 'removed') {
        acceptedFriends = acceptedFriends.filter(username => username !== message.user);
        removeFriendRequest(incomingFriendRequests, message.user);
        removeFriendRequest(outgoingFriendRequests, message.user);
      }
    }
    baseHandle(message);
    if (message.type === 'friend_status' && message.status === 'incoming') {
      showAlert(`${message.user} already sent you a friend request.`, 'Friend Request');
    }
    if (message.type === 'ready') reportAppVisibility();
    if (message.type === 'ready' || message.type === 'presence' || message.type === 'presence_updated' || message.type === 'activity_update' || message.type === 'friend_status' || message.type === 'friend_request') renderFriends();
    if (message.type === 'presence' || message.type === 'presence_updated') {
      renderPeople();
      renderDMs();
      if (currentDM) renderDMHeader(currentDM);
    }
    if (message.type === 'ready' || message.type === 'presence' || message.type === 'presence_updated' || message.type === 'profile') renderOwnPresence();
    if (message.type === 'friend_profile' && message.user) {
      refreshMessageCosmetics(message.user);
      renderFriends();
      renderPeople();
    }
    if (message.type === 'profile' && message.me) refreshMessageCosmetics(message.me);
    if (message.type === 'ready' || (message.type === 'profile' && message.me?.id === me?.id)) {
      loadShop().catch(() => {});
    }
  };
  let memberProfiles = {};
  let acceptedFriends = [];
  let incomingFriendRequests = [];
  let outgoingFriendRequests = [];

  function includeFriendRequest(list, username) {
    if (!username || list.includes(username)) return;
    list.push(username);
    list.sort((a, b) => a.localeCompare(b));
  }

  function removeFriendRequest(list, username) {
    const index = list.indexOf(username);
    if (index >= 0) list.splice(index, 1);
  }

  function friendRequestRow(username, state, actions = []) {
    const profile = memberProfiles[username] || { username, displayName: username };
    const row = document.createElement('div');
    row.className = 'friendRow pendingFriend';
    row.dataset.user = username;
    row.innerHTML = `${presenceDot('offline')}<span class="friendName">${esc(profile.displayName || username)}</span><span class="friendState">${esc(state)}</span>`;
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icon friendRemove';
      button.textContent = action.label;
      button.title = action.title;
      button.setAttribute('aria-label', action.title);
      if (action.color) button.style.color = action.color;
      button.addEventListener('click', event => {
        event.stopPropagation();
        action.run();
      });
      row.appendChild(button);
    }
    return row;
  }

  renderFriends = function () {
    const container = $('friendList');
    if (!container) return;
    container.replaceChildren();
    if (!acceptedFriends.length && !incomingFriendRequests.length && !outgoingFriendRequests.length) {
      container.innerHTML = '<div class="muted" style="padding:8px">No friends yet.</div>';
      return;
    }
    for (const username of incomingFriendRequests) {
      container.appendChild(friendRequestRow(username, 'Request received', [
        { label: '✓', title: `Accept friend request from ${username}`, color: '#23a559', run: () => send({ type: 'friend_accept', with: username }) },
        { label: '×', title: `Decline friend request from ${username}`, run: () => send({ type: 'friend_reject', with: username }) }
      ]));
    }
    for (const username of outgoingFriendRequests) {
      container.appendChild(friendRequestRow(username, 'Request sent'));
    }
    for (const username of acceptedFriends) {
      const profile = memberProfiles[username] || { username, displayName: username };
      const status = statusFor(username);
      const presenceText = richPresenceLabel(username, profile, status);
      const row = document.createElement('div');
      row.className = 'friendRow';
      row.dataset.user = username;
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-label', `Open conversation with ${profile.displayName || username}, ${presenceText}`);
      row.innerHTML = `${presenceDot(status)}${identityAvatar(profile)}<span class="friendName">${identityName(profile, username)}${profile.role === 'app_owner' ? badge(profile.role) : ''}${cosmeticBadge(profile.cosmetics?.badge)}${titleBadge(profile.title)}${nitroTag(profile)}</span><span class="friendState status-${presenceDotClass(status)}">${esc(presenceText)}</span>`;
      row.addEventListener('click', () => openDM(username));
      row.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openDM(username);
        }
      });
      const remove = document.createElement('button');
      remove.className = 'icon friendRemove';
      remove.type = 'button';
      remove.title = 'Remove friend';
      remove.setAttribute('aria-label', `Remove ${profile.displayName || username} from friends`);
      remove.innerHTML = '&times;';
      remove.addEventListener('click', event => {
        event.stopPropagation();
        showConfirm(`Remove ${profile.displayName || username} from your friends?`, 'Remove Friend').then(ok => {
          if (ok) send({ type: 'friend_remove', with: username });
        });
      });
      row.appendChild(remove);
      container.appendChild(row);
    }
  };

  const peopleLists = new WeakMap();
  renderPeople = function () {
    const list = $('people');
    if (!list) return;
    const viewer = me?.username;
    let state = peopleLists.get(list);
    if (!state || state.viewer !== viewer) {
      state = { viewer, rows: new Map(), empty: null };
      peopleLists.set(list, state);
      list.replaceChildren();
    }
    const names = new Set(online);
    for (const [username, entry] of state.rows) {
      if (names.has(username)) continue;
      entry.row.remove();
      state.rows.delete(username);
    }
    if (names.size && state.empty) {
      state.empty.remove();
      state.empty = null;
    }
    const doc = list.ownerDocument;
    let next = list.firstChild;
    for (const username of names) {
      const profile = memberProfiles[username] || { username, role: 'member' };
      let entry = state.rows.get(username);
      if (!entry) {
        const row = doc.createElement('div');
        row.className = 'person';
        row.dataset.user = username;
        if (username !== viewer) row.onclick = () => openDM(username);
        // Preserve the profile button/handlers appended beside the display.
        const details = doc.createElement('span');
        details.style.display = 'contents';
        row.appendChild(details);
        entry = { row, details, html: null };
        state.rows.set(username, entry);
      }
      const { row, details } = entry;
      const status = statusFor(username);
      const presenceText = richPresenceLabel(username, profile, status);
      const html = `${presenceDot(status)}${identityAvatar(profile)}<span class="personInfo"><span class="row" style="gap:5px">${identityName(profile, username)}${username === viewer ? ' (you)' : ''}${badge(profile.role)}${cosmeticBadge(profile.cosmetics?.badge)}${titleBadge(profile.title)}${nitroTag(profile)}</span><span class="activityLine">${esc(presenceText)}</span></span>`;
      if (row.title !== presenceText) row.title = presenceText;
      if (entry.html !== html) {
        details.innerHTML = html;
        entry.html = html;
      }
      if (row !== next) list.insertBefore(row, next);
      next = row.nextSibling;
    }
    if (!names.size && !state.empty) {
      const empty = doc.createElement('div');
      empty.className = 'muted';
      empty.style.padding = '10px';
      empty.textContent = 'Nobody online.';
      list.appendChild(empty);
      state.empty = empty;
    }
    renderActivities();
  };
  let messageTimeFormat;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') messageTimeFormat = undefined;
  });
  createMessageRow = function (message) {
    const element = document.createElement('div');
    const profile = memberProfiles[message.from] || (message.from === me?.username ? me : { username: message.from, displayName: message.from });
    const effectiveRole = message.role || profile.role;
    element.className = 'msg';
    element.dataset.shopAuthor = message.from || '';
    if (message.id) element.dataset.messageId = message.id;
    const at = new Date(message.at || Date.now());
    const when = Number.isNaN(at.getTime()) ? 'Invalid Date'
      : (messageTimeFormat ||= new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' })).format(at);
    const canDelete = Boolean(message.id && currentChannel?.type === 'text' && currentServer && typeof currentServerPerms === 'function' && currentServerPerms().manageMessages);
    element.innerHTML = `<div class="avatar${lookClass('decoration', profile.cosmetics?.decoration)}">${avatar(profile)}</div><div class="msgBody"><div class="meta"><span class="name${lookClass('nameplate', profile.cosmetics?.nameplate)}">${esc(message.botName ? message.botName + ' (BOT)' : profile.displayName || profile.username)}</span>${badge(effectiveRole)}<span class="messageCosmetics">${cosmeticBadge(profile.cosmetics?.badge)}${titleBadge(profile.title)}${nitroTag(profile)}</span><span class="time">${when}</span></div><div class="bubble">${esc(message.text || '')}${canDelete ? `<button type="button" class="msgDelete" onclick="deleteMessage('${esc(message.id)}')" title="Delete message" aria-label="Delete message" style="margin-left:8px;background:none;border:0;color:var(--muted);cursor:pointer;font-size:12px">Delete</button>` : ''}</div></div>`;
    applyIdentityColor(element.querySelector('.name'), message.botName ? null : profile, message.botName ? null : effectiveRole);
    return element;
  };
  window.deleteMessage = function (messageId) {
    if (!currentServer || !currentChannel || currentChannel.type !== 'text') return;
    send({ type: 'delete_message', scope: scope(), messageId });
  };
  const handleBeforeMessageDeletion = handle;
  handle = function (message) {
    handleBeforeMessageDeletion(message);
    if (message.type !== 'message_deleted' || typeof message.scope !== 'string' ||
        typeof message.messageId !== 'string') return;

    let visible = false;
    if (message.scope.startsWith('dm:')) {
      if (!me?.username) return;
      const peer = typeof message.peer === 'string' ? message.peer :
        message.scope.slice(3).split('::').find(username => username !== me.username);
      if (!peer || peer === me.username ||
          message.scope !== 'dm:' + [me.username, peer].sort().join('::')) return;
      visible = currentDM === peer && !currentGroupDm;
      if (dmLastMessages[peer]?.id === message.messageId) {
        delete dmLastMessages[peer];
        renderDMs();
      }
    } else if (message.scope.startsWith('gdm:')) {
      const groupId = message.scope.slice(4);
      if (!groupId || (message.groupId != null && message.groupId !== groupId)) return;
      visible = currentGroupDm?.id === groupId;
      if (groupLastMessages[groupId]?.id === message.messageId) {
        delete groupLastMessages[groupId];
        renderGroupDms();
      }
    } else {
      visible = !currentDM && !currentGroupDm && currentChannel?.type === 'text' &&
        !!currentServer && scope() === message.scope;
    }
    if (visible) {
      const node = [...document.querySelectorAll('#messages [data-message-id]')]
        .find(item => item.dataset.messageId === message.messageId);
      if (node) node.remove();
    }
  };
  const baseRenderUser = renderUser;
  renderUser = function () {
    baseRenderUser();
    const mergeDestination = $('mergeDestinationUsername');
    if (mergeDestination) mergeDestination.textContent = me?.username || 'Your signed-in MineCord account';
    const container = $('settingsAvatar').parentElement;
    let roleBadge = document.getElementById('profileRoleBadge');
    if (!roleBadge) {
      roleBadge = document.createElement('div');
      roleBadge.id = 'profileRoleBadge';
      roleBadge.style.marginTop = '8px';
      container.appendChild(roleBadge);
    }
    const ownLooks = me?.cosmetics || ownInventoryLooks();
    const nameplatePreview = me && look('nameplate', ownLooks.nameplate) ? identityName({ ...me, cosmetics: ownLooks }, me.username) + ' ' : '';
    roleBadge.innerHTML = nameplatePreview + badge(me?.role) + nitroTag(me) + cosmeticBadge(ownLooks.badge) + titleBadge(me?.title);
    renderOwnPresence();
    applyEquippedCosmetics();
  };

  if (!liteEdition) {
  const settingsCard = $('settingsPanelAccount');
  const accountsSection = document.createElement('section');
  accountsSection.id = 'accountsAndMergeSettings';
  accountsSection.className = 'accountPanel';
  accountsSection.innerHTML = `
    <h3>Accounts</h3><div id="mergeNotice" class="muted" role="status" tabindex="-1"></div>
    <h4>Merge two accounts you own</h4>
    <p><b>Keep account:</b> <span id="mergeDestinationUsername">Your signed-in MineCord account</span></p><p class="muted" id="mergeOwnerPolicy" hidden>The owner account stays in place and keeps its existing sign-in methods. The source Google, GitHub, Microsoft, or password sign-in will not become an owner sign-in.</p>
    <p class="muted">First verify the account you want to keep. Then enter the other account's exact MineCord username and verify it as the source. Choose each account's own linked sign-in provider or password. For example, if you’re keeping a GitHub-linked account and merging in a Google-linked one, use GitHub for the destination and Google for the source. Stay signed in to the destination MineCord account throughout. Email matches alone are never accepted. A merge is permanent.</p>
    <div class="mergeGrid"><div><label for="mergeTargetPassword">Destination account password</label><input id="mergeTargetPassword" type="password" autocomplete="current-password"><button id="verifyMergeTarget" class="primary">Re-authenticate destination</button></div>
    <div><label for="mergeProvider">Provider linked to the account you’re keeping</label><select id="mergeProvider"><option value="google">Google</option><option value="microsoft">Microsoft</option><option value="github">GitHub</option></select><button id="verifyMergeTargetOAuth">Verify destination with provider</button></div></div>
    <div class="mergeGrid"><div><label for="mergeSourceUsername">Source MineCord username</label><input id="mergeSourceUsername" maxlength="24" autocomplete="username"><label for="mergeSourcePassword">Source account password</label><input id="mergeSourcePassword" type="password" autocomplete="current-password"><button id="verifyMergeSource" class="primary">Verify source and preview</button></div>
    <div><label for="mergeSourceProvider">OAuth provider linked to source</label><select id="mergeSourceProvider"><option value="google">Google</option><option value="microsoft">Microsoft</option><option value="github">GitHub</option></select><button id="verifyMergeSourceOAuth">Verify source with provider</button></div></div>
    <div id="mergePreview" class="mergePreview hidden"></div>
    <h4>Merged DM archives</h4><div id="mergeArchives" class="muted">Conversation archives are loaded when you open Settings.</div>`;
  document.getElementById('ownerRoleSettings')?.remove();
  const ownerSection = document.createElement('section');
  ownerSection.id = 'ownerRoleSettingsV2';
  ownerSection.className = 'accountPanel';
  ownerSection.hidden = true;
  settingsCard.append(accountsSection, ownerSection);

  async function mergeRequest(url, body = {}) {
    return fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  function updateMergeDestination() {
    if (me?.username) $('mergeDestinationUsername').textContent = me.username;
    $('mergeOwnerPolicy').hidden = me?.role !== 'app_owner';
  }
  function focusMergeNotice() {
    requestAnimationFrame(() => {
      const notice = $('mergeNotice');
      notice?.scrollIntoView?.({ block: 'nearest' });
      notice?.focus({ preventScroll: true });
    });
  }
  const mergeErrorMessages = {
    'target-proof-failed': 'The provider account you chose isn’t linked to the MineCord account you’re signed into. Stay signed in to the MineCord account you want to keep. Try destination verification again and choose the GitHub, Google, or Microsoft account linked to it.',
    'source-proof-failed': 'The provider account you chose isn’t linked to the source MineCord username you entered. Check the exact MineCord username and choose the provider account linked to that source, not the destination account.',
    'proof-expired': 'Destination verification expired. Verify the destination again before verifying the source.',
    'provider-failed': 'The sign-in provider could not verify this account. Retry the provider linked to this account, or use its MineCord password if it has one.',
    cancelled: 'Provider verification was canceled. Both MineCord accounts are unchanged.'
  };
  async function verifyDestinationPassword() {
    try {
      await mergeRequest('/api/accounts/merge/target-password', { password: $('mergeTargetPassword').value });
      $('mergeTargetPassword').value = '';
      $('mergeNotice').textContent = 'Destination account re-authenticated. Proof expires in five minutes.';
    } catch (error) { $('mergeNotice').textContent = error.message; }
  }
  async function startMergeOAuth(endpoint, provider, extra = {}) {
    if (endpoint.includes('/source-') && !extra.username) {
      $('mergeNotice').textContent = 'Enter the other account’s exact MineCord username before verifying the source.';
      $('mergeSourceUsername').focus();
      return;
    }
    const button = $(endpoint.includes('/source-') ? 'verifyMergeSourceOAuth' : 'verifyMergeTargetOAuth');
    if (button.disabled) return;
    button.disabled = true;
    $('mergeNotice').textContent = 'Starting provider verification…';
    try {
      const result = await mergeRequest(endpoint, { provider, ...extra });
      if (!result?.authorizeUrl) throw new Error('MineCord could not open the sign-in provider.');
      location.href = result.authorizeUrl;
    } catch (error) {
      $('mergeNotice').textContent = error.message;
      focusMergeNotice();
      button.disabled = false;
    }
  }
  function showMergePreview(token, summary) {
    const preview = $('mergePreview');
    const counts = summary.counts;
    preview.classList.remove('hidden');
    preview.innerHTML = `<h4>Review account merge</h4><p><b>Keep account:</b> ${esc(summary.destination.username)} (${esc(summary.destination.displayName)})</p><p><b>Merge from:</b> ${esc(summary.source.username)} (${esc(summary.source.displayName)})</p><p>Messages: ${counts.messages}; direct messages: ${counts.dmMessages}; friends/requests: ${counts.friends}; server memberships: ${counts.serverMemberships}; sign-in methods carried over: ${counts.linkedIdentities}; shop cosmetics: ${counts.shopItems}; MineCreds: ${counts.demoCredits}; purchase records: ${counts.purchaseRecords}.</p><b>Conflict decisions</b><ul>${summary.decisions.map(decision => `<li>${esc(decision)}</li>`).join('')}</ul>${summary.conflicts.length ? `<p><b>Profile conflicts (destination values stay):</b></p><ul>${summary.conflicts.map(conflict => `<li>${esc(conflict.field)}: keep destination; source value ${esc(conflict.sourceValue)}</li>`).join('')}</ul>` : '<p>No profile conflicts found.</p>'}<p class="muted">This operation invalidates existing sessions, preserves both accounts’ supported data, and cannot be undone from the app.</p><button id="confirmMerge" class="danger">Permanently merge these accounts</button>`;
    $('confirmMerge').onclick = async () => {
      if (!confirm(`Permanently merge ${summary.source.username} into ${summary.destination.username}? This cannot be undone.`)) return;
      $('confirmMerge').disabled = true;
      try {
        await mergeRequest('/api/accounts/merge/confirm', { token, confirm: true });
        location.assign('/app');
        location.reload();
      } catch (error) {
        $('mergeNotice').textContent = error.message;
        $('confirmMerge').disabled = false;
      }
    };
  }
  async function previewWithPassword() {
    try {
      const result = await mergeRequest('/api/accounts/merge/source-password', { username: $('mergeSourceUsername').value.trim(), password: $('mergeSourcePassword').value });
      $('mergeSourcePassword').value = '';
      showMergePreview(result.previewToken, result.preview);
      history.replaceState({}, '', '/app');
      $('mergeNotice').textContent = 'Both accounts verified. Review the merge preview before confirming.';
    } catch (error) { $('mergeNotice').textContent = error.message; }
  }
  $('verifyMergeTarget').onclick = verifyDestinationPassword;
  $('verifyMergeTargetOAuth').onclick = () => startMergeOAuth('/api/accounts/merge/target-oauth/start', $('mergeProvider').value);
  $('verifyMergeSourceOAuth').onclick = () => startMergeOAuth('/api/accounts/merge/source-oauth/start', $('mergeSourceProvider').value, { username: $('mergeSourceUsername').value.trim() });
  $('verifyMergeSource').onclick = previewWithPassword;

  async function loadMergeArchives() {
    if (!me) return;
    try {
      const result = await fetchJson('/api/accounts/merge/archives');
      $('mergeArchives').innerHTML = result.archives.length ? result.archives.map(archive => `<button class="shopRow" data-archive="${esc(archive.id)}">Conversation with ${esc(archive.sourceUsername)} · ${archive.messageCount} preserved messages</button>`).join('') : 'No merged conversation archives.';
    } catch (error) { $('mergeArchives').textContent = error.message; }
  }
  $('mergeArchives').addEventListener('click', async event => {
    const button = event.target.closest('[data-archive]');
    if (!button) return;
    try {
      const result = await fetchJson(`/api/accounts/merge/archives/${encodeURIComponent(button.dataset.archive)}`);
      const transcript = result.messages.map(message => `${message.from}: ${message.text}`).join('\n');
      alert(transcript || 'This merged conversation archive is empty.');
    } catch (error) { $('mergeNotice').textContent = error.message; }
  });

  async function refreshRoleAdmin() {
    const section = ownerSection;
    if (!section || !me) return;
    section.hidden = me.role !== 'app_owner';
    if (section.hidden) return;
    try {
      const [usersResult, auditResult, bansResult] = await Promise.all([
        fetchJson('/api/admin/users'),
        fetchJson('/api/admin/roles/audit'),
        fetchJson('/api/admin/bans')
      ]);
      const options = [['new_member', 'New Member'], ['member', 'Member'], ['tester', 'Tester'], ['beta_tester', 'Beta Tester'], ['youtuber', 'YouTuber'], ['developer', 'Developer'], ['moderator', 'Moderator'], ['administrator', 'Administrator']];
      section.innerHTML = `
        <h3>App Owner: account roles</h3>
        <p class="muted">Only the configured App Owner can change roles. Tester, Beta Tester, and YouTuber have regular Member permissions. Privileged roles require confirmation. App Owner can only be assigned through server configuration.</p>
        <div class="shopRows">${usersResult.users.map(user => `<div class="shopRow"><b>${esc(user.username)} · ${esc(user.roleLabel || labels[user.role])}</b>${user.role === 'app_owner' ? '<span class="muted">Configured owner</span>' : `<select data-role-user="${esc(user.username)}">${options.map(([value, label]) => `<option value="${value}"${user.role === value ? ' selected' : ''}>${label}</option>`).join('')}</select><button data-save-role="${esc(user.username)}">Save role</button>`}</div>`).join('')}</div>
        <h4>Recent role audit</h4>
        <div class="roleAudit">${auditResult.entries.length ? auditResult.entries.map(entry => `<div class="shopRow"><span>${esc(entry.account)}: ${esc(entry.previousRole)} → ${esc(entry.newRole)}<small>By ${esc(entry.actor)} · ${new Date(entry.createdAt).toLocaleString()}</small></span></div>`).join('') : '<p class="muted">No role changes have been recorded.</p>'}</div>
        <h4 style="margin-top:24px">Account bans</h4>
        <p class="muted">Use <code>/appban <username> <reason></code> or <code>/apptempban <username> <duration> <reason></code> via the command field below, or use the form.</p>
        <div style="display:grid;grid-template-columns:1fr auto auto auto;gap:8px;margin:8px 0;align-items:end">
          <input id="banUsername" placeholder="Username" style="max-width:200px">
          <input id="banDuration" placeholder="Duration (e.g. 1h, 7d)" style="max-width:140px" title="Leave empty for permanent ban. Format: 30m, 2h, 7d, 1w">
          <input id="banReason" placeholder="Reason" required style="min-width:200px;max-width:300px">
          <button id="banSubmit" class="danger">Ban</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr auto;gap:8px;margin:8px 0;align-items:end">
          <input id="unbanUsername" placeholder="Username to unban" style="max-width:200px">
          <button id="unbanSubmit" class="secondary">Unban</button>
        </div>
        <h5>Active bans</h5>
        <div class="banList">${bansResult.active.length ? bansResult.active.map(ban => `<div class="shopRow"><b>${esc(ban.username)}</b><span class="muted">${ban.permanent ? 'Permanent' : `Expires ${new Date(ban.expiresAt).toLocaleString()}`} · ${esc(ban.reason)}</span><small>By ${esc(ban.byUsername)} · ${new Date(ban.createdAt).toLocaleString()}</small><button class="danger" data-unban="${esc(ban.username)}">Unban</button></div>`).join('') : '<p class="muted">No active bans.</p>'}</div>
        <h5 style="margin-top:12px">All bans (recent)</h5>
        <div class="banList">${bansResult.bans.length ? bansResult.bans.map(ban => `<div class="shopRow"><b>${esc(ban.username)}</b>${ban.active ? '' : '<span class="muted"> (revoked/expired)</span>'}<span class="muted">${ban.permanent ? 'Permanent' : ban.expiresAt ? `Expires ${new Date(ban.expiresAt).toLocaleString()}` : ''} · ${esc(ban.reason)}</span><small>By ${esc(ban.byUsername)} · ${new Date(ban.createdAt).toLocaleString()}${ban.revokedAt ? ` · Revoked by ${esc(ban.revokedByUsername)} · ${new Date(ban.revokedAt).toLocaleString()}` : ''}</small></div>`).join('') : '<p class="muted">No ban records.</p>'}</div>
      `;
      section.querySelectorAll('[data-save-role]').forEach(button => button.onclick = async () => {
        const username = button.dataset.saveRole;
        const select = section.querySelector(`[data-role-user="${CSS.escape(username)}"]`);
        const nextRole = select.value;
        const currentRole = usersResult.users.find(user => user.username === username)?.role;
        if (nextRole === currentRole) return;
        const isPrivilegedChange = ['developer', 'moderator', 'administrator'].includes(nextRole)
          || ['developer', 'moderator', 'administrator'].includes(currentRole);
        if (isPrivilegedChange && !confirm(`Change ${username} from ${labels[currentRole]} to ${labels[nextRole]}? This privileged change is recorded in the role audit.`)) return;
        try {
          await mergeRequest(`/api/admin/users/${encodeURIComponent(username)}/role`, { role: nextRole });
          await refreshRoleAdmin();
        } catch (error) { alert(error.message); }
      });
      section.querySelectorAll('[data-unban]').forEach(button => button.onclick = async () => {
        if (!confirm(`Unban ${button.dataset.unban}?`)) return;
        try {
          await fetchJson(`/api/admin/bans/${encodeURIComponent(button.dataset.unban)}`, { method: 'DELETE' });
          await refreshRoleAdmin();
        } catch (error) { alert(error.message); }
      });
      $('banSubmit').onclick = async () => {
        const username = $('banUsername').value.trim();
        const duration = $('banDuration').value.trim();
        const reason = $('banReason').value.trim();
        if (!username || !reason) return alert('Username and reason are required.');
        try {
          const body = { command: `/app${duration ? 'temp' : ''}ban ${username} ${duration ? duration + ' ' : ''}${reason}` };
          const res = await fetchJson('/api/admin/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          $('banUsername').value = '';
          $('banDuration').value = '';
          $('banReason').value = '';
          alert(res.action === 'unban' ? 'Unbanned.' : `${res.action} applied to ${res.username}.`);
          await refreshRoleAdmin();
        } catch (error) { alert(error.message); }
      };
      $('unbanSubmit').onclick = async () => {
        const username = $('unbanUsername').value.trim();
        if (!username) return alert('Username is required.');
        if (!confirm(`Unban ${username}?`)) return;
        try {
          await fetchJson(`/api/admin/bans/${encodeURIComponent(username)}`, { method: 'DELETE' });
          $('unbanUsername').value = '';
          alert('Unbanned.');
          await refreshRoleAdmin();
        } catch (error) { alert(error.message); }
      };
    } catch (error) {
      section.innerHTML = `<h3>App Owner: account roles</h3><p class="muted">${esc(error.message)}</p>`;
    }
  }
  $('profileBtn').addEventListener('click', () => {
    updateMergeDestination();
    refreshRoleAdmin();
    loadMergeArchives();
  });

  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const mergeToken = hash.get('merge-preview');
  if (query.has('account_link') || query.has('account_link_error') || hash.has('merge-target-verified') || hash.has('merge-preview') || hash.has('merge-error')) {
    show('settingsModal');
    if (query.has('account_link')) $('accountLinkSettings')?.querySelector('#accountLinkError') && ($('accountLinkSettings').querySelector('#accountLinkError').textContent = 'Account linked successfully.');
    if (query.has('account_link_error')) $('accountLinkSettings')?.querySelector('#accountLinkError') && ($('accountLinkSettings').querySelector('#accountLinkError').textContent = 'Account linking failed. Verify provider setup and try again.');
    if (hash.has('merge-target-verified')) $('mergeNotice').textContent = 'Destination verified. Enter the source MineCord username and verify it with its own linked provider or password.';
    if (hash.has('merge-error')) {
      const mergeError = hash.get('merge-error');
      $('mergeNotice').textContent = Object.hasOwn(mergeErrorMessages, mergeError) ? mergeErrorMessages[mergeError] : 'Merge verification failed. Both MineCord accounts are unchanged.';
    }
    if (hash.has('merge-target-verified') || hash.has('merge-error') || mergeToken) {
      const category = $('settingsCategory');
      if (category && category.value !== 'account') {
        category.value = 'account';
        category.dispatchEvent(new Event('change'));
      }
      focusMergeNotice();
    }
    if (mergeToken) fetchJson(`/api/accounts/merge/preview/${encodeURIComponent(mergeToken)}`)
      .then(result => {
        $('mergeNotice').textContent = 'Both accounts verified. Review which account will be kept before confirming.';
        showMergePreview(mergeToken, result.preview);
      })
      .catch(error => { $('mergeNotice').textContent = error.message; });
    history.replaceState({}, '', '/app');
  }
  if (me) {
    updateMergeDestination();
    refreshRoleAdmin();
    loadMergeArchives();
  }

  }

  // ===== Worlds Tab =====
  let currentWorldsTab = 'my';
  async function switchWorldsTab(tab) {
    currentWorldsTab = tab;
    // Update sidebar tabs
    $('worldsTabMy').classList.toggle('active', tab === 'my');
    $('worldsTabFriends').classList.toggle('active', tab === 'friends');
    $('drawerWorldsTabMy').classList.toggle('active', tab === 'my');
    $('drawerWorldsTabFriends').classList.toggle('active', tab === 'friends');
    // Update worlds page tabs
    $('worldsPageTabMy').classList.toggle('active', tab === 'my');
    $('worldsPageTabFriends').classList.toggle('active', tab === 'friends');
    // Update worlds page tab styles
    if (tab === 'my') {
      $('worldsPageTabMy').style.background = 'var(--hover)';
      $('worldsPageTabMy').style.color = '#fff';
      $('worldsPageTabFriends').style.background = '';
      $('worldsPageTabFriends').style.color = 'var(--muted)';
    } else {
      $('worldsPageTabFriends').style.background = 'var(--hover)';
      $('worldsPageTabFriends').style.color = '#fff';
      $('worldsPageTabMy').style.background = '';
      $('worldsPageTabMy').style.color = 'var(--muted)';
    }
    await renderWorlds();
  }

  async function renderWorlds() {
    const container = $('worldsGrid') || $('worldsList') || $('drawerWorldsList');
    const emptyContainer = $('worldsEmpty');
    if (!container) return;

    container.innerHTML = '<div class="muted" style="padding:20px;text-align:center">Loading worlds…</div>';
    if (emptyContainer) emptyContainer.style.display = 'none';

    try {
      const res = await fetchJson('/api/games/worlds/discover');
      const worlds = res.worlds || [];

      // Filter by current tab
      const filtered = worlds.filter(w => {
        if (w.edition === 'eaglercraft' && !window.MineCordEaglerPlatform?.allowsControls) return false;
        if (currentWorldsTab === 'my') return w.owner === me.username;
        return w.owner !== me.username; // Friends' worlds
      });

      if (!filtered.length) {
        container.innerHTML = '';
        if (emptyContainer) {
          emptyContainer.innerHTML = currentWorldsTab === 'my'
            ? '<svg class="uiIcon" style="width:48px;height:48px;color:var(--muted);margin-bottom:16px;opacity:0.5"><use href="#icon-server"></use></svg><p>No worlds yet. Add a server in Settings → Games.</p>'
            : '<svg class="uiIcon" style="width:48px;height:48px;color:var(--muted);margin-bottom:16px;opacity:0.5"><use href="#icon-users"></use></svg><p>No shared worlds from friends yet.</p>';
          emptyContainer.style.display = 'block';
        }
        return;
      }

      if (emptyContainer) emptyContainer.style.display = 'none';

      container.innerHTML = filtered.map(w => {
        const isOwner = w.owner === me.username;
        const isShared = w.sharedFrom && w.sharedBy;
        const isSharedWithMe = w.sharedFrom && w.sharedBy === me.username;
        const edition = w.edition;
        const connectString = w.joinInfo?.connectString || (w.port ? `${w.address}:${w.port}` : w.address);
        const isEaglercraft = edition === 'eaglercraft';

        return `
          <article class="worldCard">
            <div class="worldCardHeader">
              <div class="worldCardTitle">
                <h3>${esc(w.name)}</h3>
                <span class="editionBadge ${edition}">${editionLabel(edition)}</span>
              </div>
              <span class="visibilityBadge ${w.visibility || 'private'}">${(w.visibility || 'private').charAt(0).toUpperCase() + (w.visibility || 'private').slice(1)}</span>
            </div>
            <div class="worldCardMeta">
              <div class="worldCardMetaRow">
                <span class="worldCardMetaLabel">Address:</span>
                <span class="worldCardMetaValue">${esc(w.address)}</span>
                <button class="copyBtn" onclick="copyToClipboard('${esc(w.address)}', 'IP address copied')" title="Copy IP"><svg class="uiIcon"><use href="#icon-copy"></use></svg></button>
              </div>
              ${w.port ? `
              <div class="worldCardMetaRow">
                <span class="worldCardMetaLabel">Port:</span>
                <span class="worldCardMetaValue">${esc(w.port)}</span>
                <button class="copyBtn" onclick="copyToClipboard('${esc(w.port)}', 'Port copied')" title="Copy Port"><svg class="uiIcon"><use href="#icon-copy"></use></svg></button>
              </div>
              ` : ''}
              <div class="worldCardMetaRow">
                <span class="worldCardMetaLabel">Full Address:</span>
                <span class="worldCardMetaValue">${esc(connectString)}</span>
                <button class="copyBtn" onclick="copyToClipboard('${esc(connectString)}', 'Full address copied')" title="Copy Full Address"><svg class="uiIcon"><use href="#icon-copy"></use></svg></button>
              </div>
            </div>
            <div class="worldCardOwner">
              <div class="avatar" style="width:24px;height:24px;font-size:12px">${avatar({username: w.owner, displayName: w.owner})}</div>
              <span>Owner: ${esc(w.owner)}${isSharedWithMe ? ' <span class="sharedBadge">Shared with you</span>' : ''}${isShared ? ' <span class="sharedBadge">Shared by ' + esc(w.sharedBy) + '</span>' : ''}</span>
            </div>
            <div class="worldCardJoinInfo">
              <div class="joinInstruction">${isEaglercraft ? 'Click to open in browser' : 'Copy the address above and use Direct Connect (Java) or Add Server (Bedrock)'}</div>
              <div class="connectString">
                ${esc(connectString)}
                <button class="copyBtn" onclick="copyToClipboard('${esc(connectString)}', 'Connection address copied')"><svg class="uiIcon"><use href="#icon-copy"></use></svg></button>
              </div>
            </div>
            <div class="worldCardActions">
              ${isEaglercraft
                ? `<button class="btn primary" type="button" data-eagler-launch="${esc(w.address)}">Open in Browser</button>`
                : `<button class="btn primary" onclick="copyToClipboard('${esc(connectString)}', 'Connection address copied'); showJoinInstructions('${esc(edition)}')">Join</button>`}
              <button class="btn secondary" onclick="shareWorld('${esc(w.id)}')">Share</button>
            </div>
          </article>
        `;
      }).join('');

      for (const button of container.querySelectorAll('[data-eagler-launch]')) {
        button.addEventListener('click', () => {
          if (!window.MineCordEaglerPlatform?.allowsControls) return;
          let target;
          try { target = new URL(button.dataset.eaglerLaunch); } catch { return; }
          if (target.protocol !== 'https:' || target.username || target.password) return;
          window.open(target.href, '_blank', 'noopener,noreferrer');
        });
      }

      // Add copy to clipboard functionality
      window.copyToClipboard = function(text, message) {
        navigator.clipboard.writeText(text).then(() => {
          // Show toast notification
          const toast = document.createElement('div');
          toast.textContent = message;
          toast.style.cssText = 'position:fixed;bottom:24px;right:24px;background:var(--green);color:#fff;padding:12px 20px;border-radius:8px;z-index:10000;box-shadow:0 4px 20px rgba(0,0,0,0.3);font-weight:500';
          document.body.appendChild(toast);
          setTimeout(() => toast.remove(), 2000);
        }).catch(() => {});
      };

      window.showJoinInstructions = function(edition) {
        const instructions = {
          java: 'Copied! Paste into Minecraft Java Edition → Multiplayer → Direct Connect',
          bedrock: 'Copied! Paste into Minecraft Bedrock → Play → Servers → Add Server. Works on Nintendo Switch by entering address and port separately.'
        };
        alert(instructions[edition] || 'Copied!');
      };

      window.shareWorld = async function(serverId) {
        const username = prompt('Friend\'s MineCord username?');
        if (!username) return;
        try {
          const res = await fetchJson('/api/games/servers/' + serverId + '/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username })
          });
          alert('World shared with ' + username + '!');
        } catch (e) {
          alert(e.message);
        }
      };
    } catch (e) {
      container.innerHTML = '<div class="muted" style="padding:20px;text-align:center">Failed to load worlds: ' + esc(e.message) + '</div>';
    }
  }

  function editionLabel(edition) {
    const labels = { java: 'Java Edition', bedrock: 'Bedrock Edition', eaglercraft: 'Eaglercraft' };
    return labels[edition] || edition;
  }

  function showWorldsPage(on) {
    if (on) {
      showHome(false);
      setAppPane('worlds');
      closeDrawer('side');
      closeDrawer('right');
    } else if (appPane === 'worlds') {
      setAppPane('chat');
    }
  }

  function switchWorldsTab(tab) {
    currentWorldsTab = tab;
    // Update sidebar tabs
    $('worldsTabMy').classList.toggle('active', tab === 'my');
    $('worldsTabFriends').classList.toggle('active', tab === 'friends');
    $('drawerWorldsTabMy').classList.toggle('active', tab === 'my');
    $('drawerWorldsTabFriends').classList.toggle('active', tab === 'friends');
    // Update worlds page tabs
    $('worldsPageTabMy').classList.toggle('active', tab === 'my');
    $('worldsPageTabFriends').classList.toggle('active', tab === 'friends');
    // Update worlds page tab styles
    if (tab === 'my') {
      $('worldsPageTabMy').style.background = 'var(--hover)';
      $('worldsPageTabMy').style.color = '#fff';
      $('worldsPageTabFriends').style.background = '';
      $('worldsPageTabFriends').style.color = 'var(--muted)';
    } else {
      $('worldsPageTabFriends').style.background = 'var(--hover)';
      $('worldsPageTabFriends').style.color = '#fff';
      $('worldsPageTabMy').style.background = '';
      $('worldsPageTabMy').style.color = 'var(--muted)';
    }
    showWorldsPage(true);
    renderWorlds();
  }

  // Expose navigation helpers used by inline HTML event handlers.
  window.showWorldsPage = showWorldsPage;
  window.switchWorldsTab = switchWorldsTab;
  window.renderWorlds = renderWorlds;
})();
