(() => {
  'use strict';

  const skins = {
    slime: { label: 'Moss Slime', color: '#7ad987', dark: '#378d57', light: '#b8f4a8', eyes: '#283a42' },
    fox: { label: 'Ember Fox', color: '#f39a52', dark: '#b95838', light: '#fff0cf', eyes: '#3e2c31' },
    bee: { label: 'Honey Bee', color: '#f4cf4e', dark: '#4c3c33', light: '#fff2a7', eyes: '#332e35' },
    axolotl: { label: 'Bubble Axolotl', color: '#ed9fbd', dark: '#b85f8b', light: '#ffe0ed', eyes: '#413342' },
    misty: { label: 'Misty Tabby', color: '#a48d7d', dark: '#634f49', light: '#f1d8c1', eyes: '#38543c' },
    cat: { label: 'Moonlight Cat', color: '#626e8f', dark: '#383e64', light: '#e3dcff', eyes: '#25273d' },
    dog: { label: 'Biscuit Dog', color: '#cd925e', dark: '#73442e', light: '#f5d4a8', eyes: '#3b2a24' },
    wolf: { label: 'Frost Wolf', color: '#93a4b5', dark: '#4f6074', light: '#f0f6ff', eyes: '#334255' },
    rabbit: { label: 'Clover Rabbit', color: '#efe4de', dark: '#a3818e', light: '#ffeef2', eyes: '#473747' }
  };
  const accessories = { none: 'None', bandana: 'Bandana', flower: 'Flower' };
  const shopAccessories = { 'pet-accessory-crown': 'Shop Crown', 'pet-accessory-bow': 'Shop Bow' };
  const toys = {
    ball: { label: 'Ball', art: '●', animation: 'excited', text: 'Chasing the ball!', notes: [440, 660, 880] },
    feather: { label: 'Feather', art: '✦', animation: 'playful', text: 'Pounce!', notes: [660, 523, 784] },
    treat: { label: 'Treat', art: '◆', animation: 'happy', text: 'Crunch! Thanks for the treat.', notes: [392, 523] }
  };
  const labelOptions = (items) => Object.entries(items).map(([id, item]) => `<option value="${id}">${item.label || item}</option>`).join('');
  const overlaySizes = { small: 'Small', medium: 'Medium', large: 'Large' };
  const cloudFields = ['enabled', 'name', 'skin', 'animation', 'animationsEnabled', 'reactionsEnabled', 'ambientEnabled', 'resting', 'styleAccessory', 'toy', 'soundsEnabled', 'friendWavesEnabled'];
  let cloud = null;
  const animations = ['idle', 'walking', 'running', 'sitting', 'jumping', 'sleeping', 'happy', 'excited', 'playful'];
  const reactions = {
    happy: ['A new message! ✨', 'That made my day!', 'Sending a tiny wave!'],
    excited: ['A friend is here!', 'Adventure time!', 'Yay, a familiar face!'],
    playful: ['Boop!', 'Catch me if you can!', 'Hehe!'],
    missed: ['I hope they call again.', 'A little quiet moment.', 'We can try again soon.'],
    invite: ['A new adventure awaits!', 'Let’s go together!', 'Someone saved you a spot!'],
    ringing: ['Incoming call!', 'Someone’s calling!']
  };
  const defaults = { enabled: false, name: 'Sprout', skin: 'slime', animation: 'idle', animationsEnabled: true, reactionsEnabled: true, ambientEnabled: true, resting: false, styleAccessory: 'none', toy: 'ball', soundsEnabled: false, friendWavesEnabled: false, pauseWhileGaming: false, overlayEnabled: false, overlaySize: null, x: null, y: null };
  let preferences = { ...defaults };
  let accountId = 'guest';
  let localAccountPreferences = false;
  let equippedAccessory = null;
  let ownGameActive = false;
  let audioContext;
  let lastSound = 0;
  let temporaryAnimation = '';
  let returnTimer = 0;
  let bubbleTimer = 0;
  let ambientTimer = 0;
  let lastReaction = -Infinity;
  let dragged = false;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ambientMoves = ['stretch', 'peek'];
  let channel = null;
  let dragging = null;
  const overlayMode = new URLSearchParams(location.search).get('companionOverlay') === '1';

  const styleLink = document.createElement('link');
  styleLink.rel = 'stylesheet';
  styleLink.href = '/companion.css';
  document.head.append(styleLink);

  function petSvg(skinName, resting, accessory, premium) {
    const skin = Object.hasOwn(skins, skinName) ? skins[skinName] : skins.slime;
    const feline = ['cat', 'misty'].includes(skinName);
    const canine = ['dog', 'wolf'].includes(skinName);
    const earMarkup = skinName === 'fox' || feline || skinName === 'wolf'
      ? `<path d="M8 14 9 3l8 8M24 11 31 3l1 12" fill="${skin.dark}"/><path d="m11 10 1-3 2 4m13-1 3-4v5" fill="${skin.light}"/>`
      : skinName === 'axolotl'
        ? `<path d="M7 16 2 10l2-4 5 6m20 4 5-6-2-4-6 6" fill="${skin.dark}"/><path d="m5 9 3 4m20 0 3-4" stroke="${skin.light}" stroke-width="2"/>`
        : skinName === 'rabbit'
          ? `<path d="M10 16V3h5v10h8V3h5v13" fill="${skin.color}" stroke="${skin.dark}" stroke-width="2"/><path d="M12 5v8m14-8v8" stroke="#e9aebc" stroke-width="2"/>`
          : '';
    const wings = skinName === 'bee'
      ? `<path d="M8 17 3 13l-2 5 7 4m19-5 5-4 2 5-7 4" fill="#dff5ff" opacity=".85"/>`
      : '';
    const bands = skinName === 'bee'
      ? `<path d="M9 22h19v4H8zM11 28h15v3H11z" fill="${skin.dark}"/>`
      : '';
    const eyes = resting
      ? `<path d="m11 22 2 2 2-2m8 0 2 2 2-2" fill="none" stroke="${skin.eyes}" stroke-width="1.5"/>`
      : `<rect x="11" y="20" width="4" height="5" fill="${skin.eyes}"/><rect x="23" y="20" width="4" height="5" fill="${skin.eyes}"/>`;
    const face = `${eyes}<rect x="17" y="28" width="4" height="2" fill="${skin.dark}"/><rect x="7" y="26" width="3" height="2" fill="${skin.light}"/><rect x="28" y="26" width="3" height="2" fill="${skin.light}"/>`;
    const body = skinName === 'slime'
      ? `<path d="M7 16h25v13l-3 5H10l-3-5z" fill="${skin.color}"/><path d="M10 30h3v3h14v-3h3v4H10z" fill="${skin.dark}"/><rect x="10" y="16" width="5" height="3" fill="${skin.light}" opacity=".8"/>`
      : `<rect x="7" y="15" width="25" height="17" rx="2" fill="${skin.color}"/><rect x="11" y="30" width="5" height="4" fill="${skin.dark}"/><rect x="24" y="30" width="5" height="4" fill="${skin.dark}"/>`;
    const extra = skinName === 'fox' ? `<path d="M27 29 34 32l-7 2" fill="${skin.light}"/>` : '';
    const details = skinName === 'misty'
      ? `<path data-pet-detail="tabby" d="M12 16h2v3h2v-2h2v2h2v-2h2v2h2v-3h2M8 21h4m-4 4h4m15-4h4m-4 4h4" fill="none" stroke="${skin.dark}" stroke-width="1.5"/>`
      : skinName === 'dog' ? `<path d="M5 16h6v9H5zm23 0h6v9h-6z" fill="${skin.dark}"/>`
      : skinName === 'wolf' ? `<path d="m12 27 3-3h8l4 3-3 5H15z" fill="${skin.light}"/>`
      : '';
    const whiskers = feline ? `<path d="M7 28h5m-5 2h5m15-2h5m-5 2h5" stroke="${skin.light}"/>` : '';
    const muzzle = canine ? `<rect x="16" y="25" width="7" height="3" fill="${skin.dark}"/>` : '';
    const acc = accessory === 'bandana' ? '<path data-pet-accessory="bandana" d="M9 30h22l-3 4-7 5-7-5z" fill="#ef725d"/>'
      : accessory === 'flower' ? '<path data-pet-accessory="flower" d="M28 11h3V8h3v3h3v3h-3v3h-3v-3h-3z" fill="#f696c7"/><rect x="31" y="11" width="3" height="3" fill="#ffd879"/>' : '';
    const shop = premium === 'pet-accessory-crown' ? '<path data-pet-accessory="crown" d="m11 7 5 3 4-6 4 6 5-3-2 8H13z" fill="#ffd65e" stroke="#b47835"/>'
      : premium === 'pet-accessory-bow' ? '<path data-pet-accessory="bow" d="m7 9 7 3 6-3v7l-6-3-7 3z" fill="#f38dbd" stroke="#9c4373"/>' : '';
    return `<svg viewBox="0 0 40 40" role="img" aria-label="${skin.label}" xmlns="http://www.w3.org/2000/svg">${wings}${earMarkup}${body}${bands}${extra}${details}${face}${whiskers}${muzzle}${acc}${shop}</svg>`;
  }

  const toggle = document.createElement('button');
  toggle.id = 'minecordCompanionToggle';
  toggle.type = 'button';
  toggle.title = 'MineCord Companion';
  toggle.setAttribute('aria-label', 'Open MineCord Companion settings');
  toggle.textContent = '🐾';
  const userBar = document.querySelector('.userBar');
  const profile = document.getElementById('profileBtn');
  if (userBar && profile) userBar.insertBefore(toggle, profile);
  const mobileToggle = document.createElement('button');
  mobileToggle.id = 'minecordCompanionMobileToggle';
  mobileToggle.type = 'button';
  mobileToggle.className = 'navItem';
  mobileToggle.textContent = 'Companion Pets';
  if (!overlayMode) document.querySelector('#sideDrawer .sidebarScroll')?.prepend(mobileToggle);
  const toggles = [toggle, mobileToggle];
  for (const button of toggles) {
    button.setAttribute('aria-controls', 'minecordCompanionMenu');
    button.setAttribute('aria-expanded', 'false');
  }


  const widget = document.createElement('section');
  widget.id = 'minecordCompanion';
  widget.hidden = true;
  widget.setAttribute('aria-label', 'MineCord Companion');
  widget.innerHTML = `<div class="mc-pet-bubble" id="minecordPetBubble" role="status" aria-live="polite"></div><div class="mc-pet-card"><button class="mc-pet-art mc-pet-animation-idle" id="minecordPetArt" type="button" aria-label="Pet your companion"></button><span class="mc-pet-name" id="minecordPetName"></span></div><div id="minecordCompanionMenu" role="region" aria-labelledby="minecordPetSettingsTitle" hidden><header class="mc-pet-menu-header"><h3 id="minecordPetSettingsTitle" tabindex="-1">Companion Pets</h3><button id="minecordPetClose" type="button">Done</button></header>
    <div class="mc-pet-preview">
      <button class="mc-pet-pick" id="minecordPetPrev" type="button" aria-label="Previous pet">‹</button>
      <div class="mc-pet-preview-content">
        <button class="mc-pet-art" id="minecordPetPreviewArt" type="button" aria-label="Pet your companion"></button>
        <strong id="minecordPetPreviewName"></strong>
        <span id="minecordPetPreviewSpecies"></span>
        <span id="minecordPetPreviewState"></span>
      </div>
      <button class="mc-pet-pick" id="minecordPetNext" type="button" aria-label="Next pet">›</button>
    </div>
    <p class="mc-pet-hint mc-pet-preview-help">Tap your pet to say hi. An on-screen pet is optional.</p>
    <div class="mc-pet-actions"><button id="minecordPetPlay" type="button">Play</button><button id="minecordPetRest" type="button">Nap</button></div><p id="minecordPetActionStatus" role="status" class="mc-pet-hint"></p><label class="mc-pet-field">Name<input id="minecordPetNameInput" type="text" maxlength="24" autocomplete="off"></label><label class="mc-pet-field">Appearance<select id="minecordPetSkin">${labelOptions(skins)}</select></label><label class="mc-pet-field">Accessory<select id="minecordPetAccessory">${labelOptions(accessories)}</select></label><p id="minecordPetShopAccessory" class="mc-pet-hint" hidden></p><label class="mc-pet-field">Toy<select id="minecordPetToy">${labelOptions(toys)}</select></label><label class="mc-pet-field">Animation<select id="minecordPetAnimation"><option value="idle">Idle</option><option value="walking">Walking</option><option value="running">Running</option><option value="sitting">Sitting</option><option value="jumping">Jumping</option><option value="sleeping">Sleeping</option><option value="happy">Happy</option><option value="excited">Excited</option><option value="playful">Playful</option></select></label><label><input id="minecordPetVisible" type="checkbox"> Show pet in MineCord</label><label><input id="minecordPetReactions" type="checkbox"> React to MineCord activity</label><label><input id="minecordPetAnimations" type="checkbox"> Enable animations</label><label><input id="minecordPetAmbient" type="checkbox"> Animate on its own</label><label><input id="minecordPetSounds" type="checkbox"> Play sounds when I interact</label><label><input id="minecordPetFriendWaves" type="checkbox"> Let accepted friends send pet waves</label><label><input id="minecordPetGaming" type="checkbox"> Pause while my game activity is active</label><label id="minecordOverlayRow"><input id="minecordPetOverlay" type="checkbox"> Show a floating desktop pet</label><label class="mc-pet-field" id="minecordOverlaySizeRow">Desktop pet size<select id="minecordPetOverlaySize">${labelOptions(overlaySizes)}</select></label></div>`;
  const menu = widget.querySelector('#minecordCompanionMenu');
  document.body.append(widget, menu);

  function storageKey() { return `minecord.companion.v1.${accountId}`; }
  function publishOverlayState(visible = preferences.overlayEnabled) {
    channel?.postMessage({ type: 'state', state: { ...preferences, overlayEnabled: visible, accountId, equippedAccessory, ownGameActive: pausedByGame() } });
  }
  function save(field) {
    try { localStorage.setItem(storageKey(), JSON.stringify(preferences)); } catch {}
    publishOverlayState();
    if (cloud && cloudFields.includes(field)) {
      cloud.dirty.set(field, preferences[field]);
      clearTimeout(cloud.timer);
      cloud.timer = setTimeout(() => syncCloud(cloud), 450);
    }
  }
  function configureCloud() {
    if (cloud) {
      clearTimeout(cloud.timer);
      cloud.controller.abort();
    }
    cloud = overlayMode || accountId === 'guest' ? null : {
      dirty: new Map(), timer: 0, busy: false, loaded: false, unavailable: false,
      controller: new AbortController(), existing: localAccountPreferences
    };
    if (cloud) void syncCloud(cloud);
  }
  function applyCloud(state, result) {
    const received = result.cosmetics?.accessory;
    equippedAccessory = Object.hasOwn(shopAccessories, received) ? received : null;
    for (const field of cloudFields) {
      if (!state.dirty.has(field) && Object.hasOwn(result.preferences || {}, field)) preferences[field] = result.preferences[field];
    }
    save();
    render();
  }
  async function syncCloud(state, reload = false) {
    if (!state || cloud !== state || state.unavailable) return;
    if (state.busy) {
      state.reloadPending ||= reload;
      return;
    }
    state.busy = true;
    let completed = false;
    const request = (options = {}) => fetch('/api/companion/preferences', {
      cache: 'no-store', credentials: 'same-origin', signal: state.controller.signal, ...options
    });
    try {
      if (!state.loaded || reload) {
        let response = await request();
        if (response.status === 404) { state.unavailable = true; return; }
        if (!response.ok) return;
        let result = await response.json();
        if (cloud !== state) return;
        if (result.preferences === null && state.existing && !state.loaded) {
          const previous = Object.fromEntries(cloudFields.map(field => [field, preferences[field]]));
          response = await request({ method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }, body: JSON.stringify(previous) });
          if (response.status === 412) response = await request();
          if (!response.ok) return;
          result = await response.json();
          if (cloud !== state) return;
        }
        state.loaded = true;
        applyCloud(state, result);
      }
      if (state.dirty.size) {
        const changes = new Map(state.dirty);
        const response = await request({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(changes)) });
        if (!response.ok) return;
        const result = await response.json();
        if (cloud !== state) return;
        for (const [field, value] of changes) {
          if (state.dirty.get(field) === value) state.dirty.delete(field);
        }
        applyCloud(state, result);
      }
      completed = true;
    } catch {
      // This device keeps its saved choices if cloud preferences are unavailable.
    } finally {
      state.busy = false;
      if (completed && cloud === state && (state.dirty.size || state.reloadPending)) {
        const pending = state.reloadPending;
        state.reloadPending = false;
        void syncCloud(state, pending);
      }
    }
  }
  function desktopOverlayAvailable() {
    const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return !mobile && (typeof window.__TAURI__?.core?.invoke === 'function'
      || typeof window.minecordDesktop?.setCompanionOverlay === 'function');
  }
  function updateDesktopOverlay(visible, { size = preferences.overlaySize } = {}) {
    if (typeof window.minecordDesktop?.setCompanionOverlay === 'function') {
      return size ? window.minecordDesktop.setCompanionOverlay(visible, { size }) : window.minecordDesktop.setCompanionOverlay(visible);
    }
    return window.__TAURI__.core.invoke('set_companion_overlay', size ? { visible, size } : { visible });
  }
  async function restoreDesktopOverlay(previouslyEnabled = false) {
    if (!desktopOverlayAvailable() || accountId === 'guest') return;
    if (!preferences.overlayEnabled && !previouslyEnabled) return;
    try {
      await updateDesktopOverlay(Boolean(preferences.overlayEnabled));
    } catch (error) {
      // Keep the saved opt-in but give the user a chance to toggle it manually.
      console.warn('MineCord could not restore the desktop pet.', error?.message || error);
    }
  }
  function load() {
    localAccountPreferences = false;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || 'null');
      localAccountPreferences = Boolean(saved && typeof saved === 'object' && !Array.isArray(saved));
      preferences = { ...defaults, ...(localAccountPreferences ? saved : {}) };
    } catch { preferences = { ...defaults }; }
    preferences.name = String(preferences.name || 'Sprout').slice(0, 24);
    if (!Object.hasOwn(skins, preferences.skin)) preferences.skin = 'slime';
    if (!Object.hasOwn(accessories, preferences.styleAccessory)) preferences.styleAccessory = 'none';
    if (!Object.hasOwn(toys, preferences.toy)) preferences.toy = 'ball';
    preferences.soundsEnabled = preferences.soundsEnabled === true;
    if (!Object.hasOwn(overlaySizes, preferences.overlaySize)) preferences.overlaySize = null;
    if (!animations.includes(preferences.animation)) preferences.animation = 'idle';
    render();
  }
  function setPosition() {
    if (overlayMode || widget.hidden) return;
    const maxX = Math.max(4, innerWidth - widget.offsetWidth - 8);
    const maxY = Math.max(4, innerHeight - widget.offsetHeight - 8);
    if (!Number.isFinite(preferences.x)) preferences.x = maxX - 18;
    if (!Number.isFinite(preferences.y)) preferences.y = maxY - 78;
    preferences.x = Math.min(maxX, Math.max(4, preferences.x));
    preferences.y = Math.min(maxY, Math.max(4, preferences.y));
    widget.style.left = `${preferences.x}px`;
    widget.style.top = `${preferences.y}px`;
    widget.style.right = 'auto';
    widget.style.bottom = 'auto';
  }
  function renderPetArt(art, animate, animation, visible) {
    art.innerHTML = petSvg(preferences.skin, preferences.resting, preferences.styleAccessory, equippedAccessory);
    art.setAttribute('aria-label', `${preferences.resting ? 'Wake' : 'Pet'} ${preferences.name}`);
    art.className = `mc-pet-art${animate ? ' mc-pet-animation-' + animation : ''}`;
    art.querySelector('svg').style.animationPlayState = visible && document.visibilityState === 'visible' && animate ? 'running' : 'paused';
  }
  function choosePet(skin) {
    if (!Object.hasOwn(skins, skin) || skin === preferences.skin) return;
    preferences.skin = skin;
    resetMood();
    document.getElementById('minecordPetActionStatus').textContent = '';
    save('skin');
    render();
  }
  function selectRelativePet(step) {
    const choices = Object.keys(skins);
    const current = Math.max(0, choices.indexOf(preferences.skin));
    choosePet(choices[(current + step + choices.length) % choices.length]);
  }
  function render() {
    widget.hidden = overlayMode
      ? !preferences.overlayEnabled
      : !preferences.enabled || !menu.hidden;
    document.getElementById('minecordPetName').textContent = preferences.name;
    widget.dataset.resting = String(preferences.resting);
    if (!overlayMode) {
      const nameField = document.getElementById('minecordPetNameInput');
      if (document.activeElement !== nameField) nameField.value = preferences.name;
      document.getElementById('minecordPetSkin').value = preferences.skin;
      document.getElementById('minecordPetAccessory').value = preferences.styleAccessory;
      document.getElementById('minecordPetToy').value = preferences.toy;
      document.getElementById('minecordPetSounds').checked = preferences.soundsEnabled;
      document.getElementById('minecordPetFriendWaves').checked = preferences.friendWavesEnabled;
      document.getElementById('minecordPetGaming').checked = preferences.pauseWhileGaming;
      const toy = toys[preferences.toy];
      document.getElementById('minecordPetPlay').textContent = `Play with ${toy.label.toLowerCase()}`;
      const accessoryHint = document.getElementById('minecordPetShopAccessory');
      accessoryHint.hidden = !equippedAccessory;
      accessoryHint.textContent = equippedAccessory ? `Also wearing: ${shopAccessories[equippedAccessory]}` : '';
      document.getElementById('minecordPetAnimation').value = preferences.animation;
      document.getElementById('minecordPetVisible').checked = preferences.enabled;
      document.getElementById('minecordPetReactions').checked = preferences.reactionsEnabled;
      document.getElementById('minecordPetAnimations').checked = preferences.animationsEnabled;
      document.getElementById('minecordPetOverlay').checked = preferences.overlayEnabled;
      document.getElementById('minecordPetOverlaySize').value = preferences.overlaySize || 'medium';
      document.getElementById('minecordPetAmbient').checked = preferences.ambientEnabled;
      document.getElementById('minecordPetAmbient').disabled = !preferences.animationsEnabled || motion.matches;
      document.getElementById('minecordPetRest').textContent = preferences.resting ? 'Wake up' : 'Nap';
      document.getElementById('minecordPetPlay').disabled = preferences.resting;
    }
    const animation = preferences.resting ? 'sleeping' : temporaryAnimation || preferences.animation;
    const animate = preferences.animationsEnabled && !motion.matches && !pausedByGame();
    renderPetArt(document.getElementById('minecordPetArt'), animate, animation, !widget.hidden);
    if (!overlayMode && !menu.hidden) {
      const preview = document.getElementById('minecordPetPreviewArt');
      document.getElementById('minecordPetPreviewName').textContent = preferences.name;
      document.getElementById('minecordPetPreviewSpecies').textContent = skins[preferences.skin].label;
      document.getElementById('minecordPetPreviewState').textContent = preferences.resting ? 'Napping' : pausedByGame() ? 'Paused for game' : 'Awake';
      renderPetArt(preview, animate, animation, true);
    } else if (!overlayMode) {
      document.getElementById('minecordPetPreviewArt').replaceChildren();
    }
    setPosition();
    scheduleAmbient();
  }
  function pausedByGame() { return preferences.pauseWhileGaming === true && ownGameActive; }
  function activePet() {
    return !pausedByGame() && document.visibilityState === 'visible' && (overlayMode ? preferences.overlayEnabled : preferences.enabled);
  }
  function canAnimateAmbient() {
    return activePet() && preferences.ambientEnabled && preferences.animationsEnabled
      && !preferences.resting && !motion.matches && preferences.animation === 'idle' && !temporaryAnimation;
  }
  function scheduleAmbient() {
    if (!canAnimateAmbient()) {
      clearTimeout(ambientTimer);
      ambientTimer = 0;
      return;
    }
    if (ambientTimer) return;
    ambientTimer = setTimeout(() => {
      ambientTimer = 0;
      if (canAnimateAmbient()) action(ambientMoves[Math.floor(Math.random() * ambientMoves.length)], 1550);
    }, 18000 + Math.floor(Math.random() * 12000));
  }
  function resetMood() {
    clearTimeout(returnTimer);
    clearTimeout(bubbleTimer);
    temporaryAnimation = '';
    const node = document.getElementById('minecordPetBubble');
    node.textContent = '';
    node.classList.remove('is-visible');
  }
  function action(animation, duration, text) {
    clearTimeout(returnTimer);
    temporaryAnimation = animation;
    render();
    if (text) bubble(text);
    returnTimer = setTimeout(() => { temporaryAnimation = ''; render(); }, duration);
  }
  function setResting(resting) {
    if (overlayMode) return;
    resetMood();
    preferences.resting = resting;
    save('resting');
    if (resting) { render(); bubble('Zzz…'); }
    else action('happy', 1350, 'I’m awake!');
  }
  function interactionSound(notes) {
    if (!preferences.soundsEnabled || pausedByGame() || Date.now() - lastSound < 400) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      audioContext ||= new Audio();
      lastSound = Date.now();
      void audioContext.resume().then(() => {
        if (!preferences.soundsEnabled) return;
        const now = audioContext.currentTime;
        notes.forEach((frequency, index) => {
          const tone = audioContext.createOscillator();
          const volume = audioContext.createGain();
          const start = now + index * .085;
          tone.type = 'sine';
          tone.frequency.value = frequency;
          volume.gain.setValueAtTime(.045, start);
          volume.gain.exponentialRampToValueAtTime(.001, start + .12);
          tone.connect(volume);
          volume.connect(audioContext.destination);
          tone.start(start);
          tone.stop(start + .13);
          tone.onended = () => { tone.disconnect(); volume.disconnect(); };
        });
      }).catch(() => {});
    } catch {}
  }
  function play(event, useToy = false) {
    if (dragged) return;
    if (preferences.resting) {
      if (!overlayMode) setResting(false);
      return;
    }
    const toy = useToy ? toys[preferences.toy] : null;
    action(toy?.animation || 'playful', 1600, toy?.text || 'Boop!');
    if (!overlayMode && toy) {
      const status = document.getElementById('minecordPetActionStatus');
      status.textContent = `${toy.art} ${toy.text}`;
    }
    // Never make sounds in response to messages, broadcasts, timers, or synthetic clicks.
    if (event?.isTrusted === true) interactionSound(toy?.notes || [550, 740]);
    if (!overlayMode && preferences.overlayEnabled) channel?.postMessage({ type: 'companion-play' });
  }
  function bubble(text) {
    if (!overlayMode && !menu.hidden) {
      document.getElementById('minecordPetActionStatus').textContent = text;
      return;
    }
    const node = document.getElementById('minecordPetBubble');
    node.textContent = text;
    node.classList.add('is-visible');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => node.classList.remove('is-visible'), 2300);
  }
  function react(kind) {
    if (!activePet() || !preferences.reactionsEnabled || preferences.resting ||
        !Object.prototype.hasOwnProperty.call(reactions, kind) || Date.now() - lastReaction < 7000) return;
    lastReaction = Date.now();
    const choices = reactions[kind];
    const next = kind === 'missed' ? 'sleeping' : kind === 'invite' ? 'playful' : kind === 'ringing' ? 'excited' : kind;
    action(next, 2200, choices[Math.floor(Math.random() * choices.length)]);
  }
  function announce(kind) {
    if (pausedByGame() || !preferences.reactionsEnabled || preferences.resting ||
        (!preferences.enabled && !preferences.overlayEnabled)) return;
    const detail = { kind };
    window.dispatchEvent(new CustomEvent('minecord:pet-reaction', { detail }));
    channel?.postMessage({ type: 'reaction', kind });
  }

  function currentOnlineUsers() {
    return typeof online !== 'undefined' && Array.isArray(online) ? online : [];
  }

  function currentFriends() {
    return typeof friendsList !== 'undefined' && Array.isArray(friendsList) ? friendsList : [];
  }

  let lastToggle = toggle;
  let returnToDrawer = false;
  function openSettings(button) {
    if (overlayMode) return;
    if (!menu.hidden) return closeSettings();
    lastToggle = button;
    returnToDrawer = Boolean(button.closest('#sideDrawer.open'));
    if (returnToDrawer && typeof closeDrawer === 'function') closeDrawer('side');
    menu.hidden = false;
    menu.scrollTop = 0;
    document.getElementById('minecordPetActionStatus').textContent = '';
    for (const control of toggles) control.setAttribute('aria-expanded', 'true');
    render();
    // Focus the heading, not a text field, so a phone opens the whole panel without the keyboard.
    document.getElementById('minecordPetSettingsTitle').focus({ preventScroll: true });
    if (typeof syncCloud === 'function') void syncCloud(cloud, true);
  }
  function closeSettings() {
    menu.hidden = true;
    for (const control of toggles) control.setAttribute('aria-expanded', 'false');
    render();
    if (returnToDrawer && lastToggle.closest('#sideDrawer') && typeof openDrawer === 'function') openDrawer('side');
    returnToDrawer = false;
    lastToggle.focus({ preventScroll: true });
  }
  for (const button of toggles) button.addEventListener('click', () => openSettings(button));
  document.getElementById('minecordPetClose').addEventListener('click', closeSettings);
  document.getElementById('minecordPetPrev').addEventListener('click', () => selectRelativePet(-1));
  document.getElementById('minecordPetNext').addEventListener('click', () => selectRelativePet(1));
  document.getElementById('minecordPetPreviewArt').addEventListener('click', play);
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSettings(); }
  });
  document.getElementById('minecordPetNameInput').addEventListener('input', event => {
    preferences.name = event.target.value.slice(0, 24).trim() || 'Sprout';
    save('name');
    document.getElementById('minecordPetName').textContent = preferences.name;
    document.getElementById('minecordPetArt').setAttribute('aria-label', `${preferences.resting ? 'Wake' : 'Pet'} ${preferences.name}`);
    document.getElementById('minecordPetPreviewName').textContent = preferences.name;
    document.getElementById('minecordPetPreviewArt').setAttribute('aria-label', `${preferences.resting ? 'Wake' : 'Pet'} ${preferences.name}`);
  });
  document.getElementById('minecordPetPlay').addEventListener('click', event => play(event, true));
  document.getElementById('minecordPetRest').addEventListener('click', () => setResting(!preferences.resting));
  document.getElementById('minecordPetAmbient').addEventListener('change', event => {
    preferences.ambientEnabled = event.target.checked;
    if (ambientMoves.includes(temporaryAnimation)) resetMood();
    save('ambientEnabled'); render();
  });
  document.getElementById('minecordPetAccessory').addEventListener('change', event => { preferences.styleAccessory = event.target.value; save('styleAccessory'); render(); });
  document.getElementById('minecordPetToy').addEventListener('change', event => {
    preferences.toy = event.target.value;
    document.getElementById('minecordPetActionStatus').textContent = '';
    save('toy'); render();
  });
  document.getElementById('minecordPetGaming').addEventListener('change', event => {
    preferences.pauseWhileGaming = event.target.checked;
    if (pausedByGame()) resetMood();
    save(); render();
  });
  document.getElementById('minecordPetFriendWaves').addEventListener('change', event => { preferences.friendWavesEnabled = event.target.checked; save('friendWavesEnabled'); });
  document.getElementById('minecordPetSounds').addEventListener('change', event => { preferences.soundsEnabled = event.target.checked; save('soundsEnabled'); });
  document.getElementById('minecordPetSkin').addEventListener('change', event => choosePet(event.target.value));
  document.getElementById('minecordPetAnimation').addEventListener('change', event => { preferences.animation = event.target.value; temporaryAnimation = ''; save('animation'); render(); });
  document.getElementById('minecordPetVisible').addEventListener('change', event => { preferences.enabled = event.target.checked; save('enabled'); render(); });
  document.getElementById('minecordPetReactions').addEventListener('change', event => { preferences.reactionsEnabled = event.target.checked; save('reactionsEnabled'); render(); });
  document.getElementById('minecordPetAnimations').addEventListener('change', event => { preferences.animationsEnabled = event.target.checked; save('animationsEnabled'); render(); });
  document.getElementById('minecordPetOverlaySize').addEventListener('change', async event => {
    const select = event.target;
    const next = select.value;
    if (!desktopOverlayAvailable() || !Object.hasOwn(overlaySizes, next)) return;
    select.disabled = true;
    try {
      if (preferences.overlayEnabled) await updateDesktopOverlay(true, { size: next });
      preferences.overlaySize = next;
      save();
    } catch {
      select.value = preferences.overlaySize || 'medium';
      bubble('Could not resize the floating pet.');
    } finally {
      select.disabled = false;
    }
  });
  document.getElementById('minecordPetOverlay').addEventListener('change', async event => {
    if (!desktopOverlayAvailable()) { event.target.checked = false; return; }
    const visible = event.target.checked;
    event.target.disabled = true;
    try {
      await updateDesktopOverlay(visible);
      preferences.overlayEnabled = visible;
      save();
    } catch (error) {
      event.target.checked = false;
      preferences.overlayEnabled = false;
      save();
      bubble(error?.message || 'Desktop pet is unavailable on this device.');
    } finally {
      event.target.disabled = false;
    }
  });
  document.getElementById('minecordPetArt').addEventListener('click', play);
  document.getElementById('minecordPetArt').addEventListener('pointerdown', event => {
    if (overlayMode || event.button !== 0) return;
    dragged = false;
    dragging = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: preferences.x, y: preferences.y };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  });
  document.getElementById('minecordPetArt').addEventListener('pointermove', event => {
    if (!dragging || dragging.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragging.startX;
    const dy = event.clientY - dragging.startY;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    dragged = true;
    preferences.x = dragging.x + dx;
    preferences.y = dragging.y + dy;
    setPosition();
  });
  document.getElementById('minecordPetArt').addEventListener('pointerup', event => {
    if (!dragging || dragging.pointerId !== event.pointerId) return;
    dragging = null;
    if (dragged) save();
    setTimeout(() => { dragged = false; }, 0);
  });
  document.getElementById('minecordPetArt').addEventListener('pointercancel', () => { dragging = null; dragged = false; });
  window.addEventListener('resize', setPosition, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetMood(); render(); });
  function updateMotionPreference() {
    if (motion.matches && ambientMoves.includes(temporaryAnimation)) resetMood();
    render();
  }
  if (typeof motion.addEventListener === 'function') motion.addEventListener('change', updateMotionPreference);
  else motion.addListener?.(updateMotionPreference);
  window.addEventListener('minecord:pet-reaction', event => react(event.detail?.kind));
  window.addEventListener('minecord:pet-wave', () => { if (preferences.friendWavesEnabled) announce('excited'); });
  window.addEventListener('minecord:shop-updated', () => { if (cloud) void syncCloud(cloud, true); });

  if ('BroadcastChannel' in window) {
    channel = new BroadcastChannel('minecord-companion-v1');
    channel.onmessage = event => {
      const message = event.data;
      if (message?.type === 'reaction') react(message.kind);
      if (overlayMode && message?.type === 'companion-play' && activePet() && !preferences.resting) play();
      if (!overlayMode && message?.type === 'overlay-ready') publishOverlayState();
    };
  }

  const previousHandle = typeof window.handle === 'function' ? window.handle : null;
  if (previousHandle) {
    window.handle = function (message) {
      const oldOnline = new Set(currentOnlineUsers());
      const result = previousHandle.apply(this, arguments);
      if (message?.type === 'ready' || (message?.type === 'activity_update' && typeof me !== 'undefined' && message.username === me?.username)) {
        const nowActive = message.type === 'ready'
          ? message.activities?.[message.me?.username]?.active === true
          : message.activity?.active === true;
        if (nowActive !== ownGameActive) {
          ownGameActive = nowActive;
          if (pausedByGame()) resetMood();
          if (message.type !== 'ready' || String(message.me?.id) === accountId) {
            render();
            publishOverlayState();
          }
        }
      }
      if (message?.type === 'ready' && message.me?.id && String(message.me.id) !== accountId) {
        const previouslyEnabled = preferences.overlayEnabled;
        accountId = String(message.me.id);
        resetMood();
        lastReaction = -Infinity;
        equippedAccessory = null;
        load();
        configureCloud();
        publishOverlayState();
        restoreDesktopOverlay(previouslyEnabled);
      }
      if (message?.type === 'presence' || message?.type === 'ready') {
        const incoming = Array.isArray(message.online) ? message.online : [];
        const friends = new Set(currentFriends());
        if ([...incoming].some(name => !oldOnline.has(name) && friends.has(name))) announce('excited');
      }
      if (['message', 'dm', 'group_dm_message'].includes(message?.type)) {
        const author = message.item?.from || message.message?.sender || message.message?.from || message.from || message.sender;
        if (author !== me?.username) announce('happy');
      }
      if (message?.type === 'incoming_call') announce('ringing');
      if (message?.type === 'call_cancelled' && message.reason === 'timeout') announce('missed');
      if (message?.type === 'friend_request' || message?.type === 'friend_invite') announce('invite');
      return result;
    };
  }

  if (overlayMode) {
    menu.remove(); toggle.remove();
    widget.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:grid;place-items:center;filter:none;';
    widget.querySelector('.mc-pet-card').style.cssText = 'border:0;background:transparent;filter:drop-shadow(0 3px 4px #0008);';
    widget.addEventListener('pointerdown', () => window.__TAURI__?.window?.getCurrentWindow?.().startDragging?.().catch?.(() => {}));
    if (channel) channel.postMessage({ type: 'overlay-ready' });
    channel?.addEventListener('message', event => {
      if (event.data?.type !== 'state') return;
      if (event.data.state?.accountId !== accountId || event.data.state?.resting || !event.data.state?.overlayEnabled) {
        resetMood();
        lastReaction = -Infinity;
      }
      preferences = { ...defaults, ...event.data.state };
      ownGameActive = event.data.state?.ownGameActive === true;
      if (pausedByGame()) resetMood();
      const received = event.data.state?.equippedAccessory;
      equippedAccessory = Object.hasOwn(shopAccessories, received) ? received : null;
      preferences.enabled = Boolean(preferences.overlayEnabled);
      accountId = event.data.state.accountId || accountId;
      render();
    });
    widget.addEventListener('click', () => channel?.postMessage({ type: 'reaction', kind: 'playful' }));
  } else {
    const row = document.getElementById('minecordOverlayRow');
    row.hidden = !desktopOverlayAvailable();
    document.getElementById('minecordOverlaySizeRow').hidden = row.hidden;
    document.getElementById('signOut')?.addEventListener('click', () => {
      publishOverlayState(false);
      accountId = 'guest';
      configureCloud();
      if (desktopOverlayAvailable()) updateDesktopOverlay(false).catch(() => {});
    });
    load();
  }
})();
