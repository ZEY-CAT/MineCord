'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const panel = byId('mcPlayer');
  const media = byId('mcPlayerMedia');
  const files = byId('mcPlayerFiles');
  const launchers = [...document.querySelectorAll('[data-mc-player-open]')];
  const editor = byId('mcPlayerQueueEditor');
  const editorSelect = byId('mcPlayerQueueEdit');
  if (!panel || !media?.canPlayType || !files || !editor || !editorSelect ||
      typeof URL.createObjectURL !== 'function') return;

  const button = name => panel.querySelector('[data-player-action="' + name + '"]');
  const queueSelect = byId('mcPlayerQueue');
  const track = byId('mcPlayerTrack');
  const status = byId('mcPlayerStatus');
  const seek = byId('mcPlayerSeek');
  const volume = byId('mcPlayerVolume');
  const shuffle = byId('mcPlayerShuffle');
  const repeat = byId('mcPlayerRepeat');
  const callMode = byId('mcPlayerCallMode');
  const localPane = byId('mcPlayerLocal');
  const servicesPane = byId('mcPlayerServices');
  const localSource = button('source-local');
  const servicesSource = button('source-services');
  const hasSourcePicker = localPane && servicesPane && localSource && servicesSource;
  const session = navigator.mediaSession;
  const sessionActions = ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward'];
  const maxFiles = 50;
  let queue = [];
  let index = -1;
  let history = [];
  let upNext = [];
  let url = null;
  let ownsSession = false;
  let sessionGeneration = 0;
  let lastDisplayedSecond = -1;
  let opener = null;
  let volumeSupported = false;
  let inCall = false;
  let autoResumeSource = null;
  // iOS implementations may expose volume but ignore all writes.
  const initialVolume = media.volume;
  try {
    const probe = initialVolume === 0.5 ? 0.25 : 0.5;
    media.volume = probe;
    volumeSupported = media.volume === probe;
    media.volume = initialVolume;
  } catch {}
  volume.value = String(media.volume);
  byId('mcPlayerVolumeLabel').hidden = !volumeSupported;
  if (!volumeSupported) callMode.querySelector('[value=quiet]').remove();

  const message = text => {
    status.textContent = text;
    status.hidden = !text;
  };
  const nameOf = item => item.file.name || 'Local file';
  const duration = () => Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
  const time = seconds => {
    const n = Math.floor(Math.max(seconds, 0));
    return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  };
  function syncPosition() {
    if (!ownsSession || !session?.setPositionState) return;
    const length = duration();
    try {
      if (!url || !length || !Number.isFinite(media.currentTime) ||
          !Number.isFinite(media.playbackRate) || media.playbackRate <= 0) {
        session.setPositionState();
      } else {
        session.setPositionState({ duration: length, playbackRate: media.playbackRate,
          position: Math.min(length, Math.max(0, media.currentTime)) });
      }
    } catch {} // Engine availability and metadata timing vary.
  }
  const updateTime = (force = false) => {
    const length = duration();
    const position = Number.isFinite(media.currentTime) ? media.currentTime : 0;
    const seconds = Math.floor(position);
    if (force || !seek.matches(':active')) seek.value = String(position);
    if (force || seconds !== lastDisplayedSecond) {
      lastDisplayedSecond = seconds;
      syncPosition();
      byId('mcPlayerTime').textContent = time(position) + ' / ' + time(length);
    }
    if (force) {
      seek.max = String(length);
      seek.value = String(position);
      seek.disabled = !length;
    }
  };

  const mediaAction = (action, handler) => {
    const generation = sessionGeneration;
    try { session?.setActionHandler(action, handler && (event => {
      if (ownsSession && url && generation === sessionGeneration) handler(event);
    })); } catch {} // Available actions vary by engine.
  };
  function syncState() {
    button('play').textContent = media.paused ? 'Play' : 'Pause';
    if (ownsSession) {
      try { session.playbackState = media.paused ? 'paused' : 'playing'; } catch {}
      syncPosition();
    }
  }
  function syncTrackControls() {
    const item = queue[index];
    byId('mcPlayerNow').hidden = !item;
    byId('mcPlayerDetails').hidden = !item;
    byId('mcPlayerQueueLabel').hidden = !item;
    queueSelect.value = String(index);
    track.textContent = item ? nameOf(item) : '';
    track.title = item ? nameOf(item) : '';
    media.hidden = !item?.video;
    button('fullscreen').hidden = !item?.video || !(document.fullscreenEnabled && media.requestFullscreen
      || media.webkitSupportsFullscreen && media.webkitEnterFullscreen);
    button('pip').hidden = !item?.video || !document.pictureInPictureEnabled || !media.requestPictureInPicture;
    button('previous').hidden = button('next').hidden = shuffle.closest('label').hidden = queue.length < 2;
    if (item && session && !ownsSession) {
      ownsSession = true;
      sessionGeneration++;
      // Do not surface personal filenames in lock-screen metadata.
      try { if (typeof MediaMetadata === 'function') session.metadata = new MediaMetadata({ title: 'MineCord Player' }); } catch {}
      mediaAction('play', userPlay);
      mediaAction('pause', userPause);
      mediaAction('seekto', event => {
        if (Number.isFinite(event?.seekTime) && duration()) seekTo(event.seekTime);
      });
      const relativeSeek = direction => event => {
        const offset = Number.isFinite(event?.seekOffset) && event.seekOffset > 0 ? event.seekOffset : 10;
        seekTo(media.currentTime + direction * offset);
      };
      mediaAction('seekbackward', relativeSeek(-1));
      mediaAction('seekforward', relativeSeek(1));
    }
    if (item && ownsSession) {
      mediaAction('previoustrack', queue.length > 1 ? () => move(-1, false) : null);
      mediaAction('nexttrack', queue.length > 1 ? () => move(1, false) : null);
    }
    updateTime(true);
    syncState();
  }

  function release() {
    autoResumeSource = null;
    if (!url) return;
    media.pause();
    if (document.pictureInPictureElement === media) document.exitPictureInPicture().catch(() => {});
    if (document.fullscreenElement === media) document.exitFullscreen().catch(() => {});
    if (media.webkitDisplayingFullscreen) {
      try { media.webkitExitFullscreen(); } catch {}
    }
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
    url = null;
    syncPosition();
  }
  function clearQueue() {
    release();
    queue = [];
    history = [];
    upNext = [];
    index = -1;
    files.value = '';
    renderQueue();
    editor.open = false;
    if (ownsSession) {
      ownsSession = false;
      sessionActions.forEach(action => mediaAction(action, null));
      try { session.setPositionState?.(); } catch {}
      try { session.metadata = null; session.playbackState = 'none'; } catch {}
    }
    message('');
    syncTrackControls();
  }
  function setSource(source) {
    if (!hasSourcePicker) return;
    const local = source === 'local';
    localPane.hidden = !local;
    servicesPane.hidden = local;
    localSource.setAttribute('aria-pressed', String(local));
    servicesSource.setAttribute('aria-pressed', String(!local));
  }
  if (hasSourcePicker) {
    localSource.addEventListener('click', () => setSource('local'));
    servicesSource.addEventListener('click', () => setSource('services'));
  }
  function close(focus = true) {
    clearQueue();
    setSource('local');
    panel.hidden = true;
    launchers.forEach(item => item.setAttribute('aria-expanded', 'false'));
    if (focus) (opener?.closest('#sideDrawer') ? byId('sideDrawerBtn') : opener)?.focus();
    opener = null;
  }
  function setView(mode) {
    panel.dataset.view = mode;
    button('view').textContent = mode === 'mini' ? 'Expand' : 'Minimize';
    launchers.forEach(item => item.setAttribute('aria-expanded', String(!panel.hidden && mode === 'full')));
  }
  function open(event) {
    if (panel.closest('[inert]')) return;
    opener = event.currentTarget;
    if (opener.closest('#sideDrawer') && typeof closeDrawer === 'function') closeDrawer('side');
    panel.hidden = false;
    setView('full');
    byId('mcPlayerTitle').focus();
  }
  async function play() {
    const current = url;
    if (!current) return;
    try { await media.play(); }
    catch {
      if (url === current && !media.error) message('Playback did not start. Press Play to retry.');
    }
  }
  function userPlay() {
    autoResumeSource = null;
    play();
  }
  function userPause() {
    autoResumeSource = null;
    media.pause();
  }
  function updateVolume() {
    if (volumeSupported) media.volume = Number(volume.value) * (inCall && callMode.value === 'quiet' ? 0.25 : 1);
  }
  function applyCallPause() {
    if (inCall && callMode.value === 'pause' && url && !media.paused) {
      autoResumeSource = url;
      media.pause();
    }
  }
  document.addEventListener('minecord:player-call-active', event => {
    if (typeof event.detail !== 'boolean' || inCall === event.detail) return;
    inCall = event.detail;
    updateVolume();
    if (inCall) {
      applyCallPause();
    } else {
      const shouldResume = autoResumeSource && autoResumeSource === url && callMode.value === 'pause';
      autoResumeSource = null;
      if (shouldResume && !panel.hidden && media.paused) play();
    }
  });
  callMode.addEventListener('change', () => {
    autoResumeSource = null;
    updateVolume();
    applyCallPause();
  });
  function seekTo(position) {
    if (duration()) media.currentTime = Math.min(duration(), Math.max(0, position));
  }
  function refillShuffle() {
    upNext = queue.map((_, candidate) => candidate).filter(candidate => candidate !== index);
    for (let i = upNext.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [upNext[i], upNext[j]] = [upNext[j], upNext[i]];
    }
  }
  function select(next, autoplay) {
    if (!queue[next]) return;
    release();
    index = next;
    try { url = URL.createObjectURL(queue[index].file); }
    catch {
      message('Could not open this local file.');
      syncTrackControls();
      return;
    }
    message('');
    media.src = url;
    syncTrackControls();
    if (autoplay) play();
  }
  function move(delta, ended) {
    if (index < 0) return;
    if (ended && repeat.checked) {
      seekTo(0);
      play();
      return;
    }
    if (shuffle.checked && queue.length > 1) {
      let next;
      if (delta < 0) {
        next = history.pop();
        if (next === undefined) { seekTo(0); return; }
        upNext.unshift(index);
      } else {
        if (!upNext.length && ended) { syncState(); return; }
        if (!upNext.length) refillShuffle();
        next = upNext.shift();
        history.push(index);
        if (history.length > maxFiles) history.shift();
      }
      select(next, true);
    } else if (!ended || index + 1 < queue.length) {
      select((index + delta + queue.length) % queue.length, true);
    } else {
      syncState();
    }
  }

  function editedIndex() {
    return editorSelect.selectedIndex;
  }
  function syncEditor() {
    const selected = editedIndex();
    editor.hidden = !queue.length;
    button('remove').disabled = selected < 0;
    button('move-up').disabled = selected <= 0;
    button('move-down').disabled = selected < 0 || selected >= queue.length - 1;
  }
  function renderQueue(selected = 0) {
    queueSelect.replaceChildren(...queue.map((item, position) => new Option(nameOf(item), String(position))));
    editorSelect.replaceChildren(...queue.map((item, position) =>
      new Option(`${position + 1}. ${nameOf(item)}`, String(position))));
    if (queue.length) editorSelect.selectedIndex = Math.min(selected, queue.length - 1);
    syncEditor();
  }
  function editQueue(next, selected) {
    const previous = queue;
    const currentItem = previous[index];
    const nextIndex = next.indexOf(currentItem);
    const remap = positions => positions.map(position => next.indexOf(previous[position])).filter(position => position >= 0);
    queue = next;
    history = remap(history);
    upNext = remap(upNext);
    renderQueue(selected);
    if (nextIndex >= 0) {
      // Preserve the decoder, playback position and any pending call auto-resume.
      index = nextIndex;
      syncTrackControls();
    } else {
      select(Math.min(selected, next.length - 1), false);
      history = [];
      refillShuffle();
    }
  }
  function shiftSelected(delta) {
    const selected = editedIndex();
    const to = selected + delta;
    if (selected < 0 || to < 0 || to >= queue.length) return;
    const next = queue.slice();
    [next[selected], next[to]] = [next[to], next[selected]];
    editQueue(next, to);
    if (button(delta < 0 ? 'move-up' : 'move-down').disabled) editorSelect.focus();
    message(`Track moved to position ${to + 1}.`);
  }
  editorSelect.addEventListener('change', syncEditor);
  button('move-up').addEventListener('click', () => shiftSelected(-1));
  button('move-down').addEventListener('click', () => shiftSelected(1));
  button('remove').addEventListener('click', () => {
    const selected = editedIndex();
    if (selected < 0) return;
    const removedActive = selected === index;
    const next = queue.filter((_, position) => position !== selected);
    if (next.length) {
      editQueue(next, selected);
      message(removedActive ? 'Track removed. Press Play to start the selected track.' : 'Track removed.');
    } else {
      clearQueue();
      files.focus();
      message('Queue is empty.');
    }
  });
  button('clear').addEventListener('click', () => {
    clearQueue();
    files.focus();
    message('Queue cleared.');
  });

  function classify(file) {
    const extension = file.name.split('.').at(-1)?.toLowerCase() || '';
    const types = {
      mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg',
      oga: 'audio/ogg', ogv: 'video/ogg', opus: 'audio/ogg', m4a: 'audio/mp4',
      mp4: 'video/mp4', webm: 'video/webm', aac: 'audio/aac', mov: 'video/quicktime'
    };
    const declared = /^(audio|video)\//i.test(file.type) ? file.type : '';
    const type = [declared, types[extension]].find(candidate => candidate && media.canPlayType(candidate));
    return type && file.size ? { file, video: type.startsWith('video/') } : null;
  }

  files.addEventListener('change', () => {
    const chosen = Array.from(files.files || []);
    files.value = '';
    if (!chosen.length) return;
    const first = queue.length;
    if (first >= maxFiles) {
      message('Queue is full. Remove a track before adding more.');
      return;
    }
    const playable = [];
    for (const file of chosen) {
      if (first + playable.length >= maxFiles) break;
      const item = classify(file);
      if (item) playable.push(item);
    }
    if (!playable.length) {
      message('No playable files selected. Try a format your browser supports, such as WAV or WebM.');
      return;
    }
    if (first === 0) {
      queue = playable;
      renderQueue();
      select(0, false);
      refillShuffle();
    } else {
      const selected = editedIndex();
      queue = queue.concat(playable);
      for (let i = first; i < queue.length; i++) {
        upNext.splice(Math.floor(Math.random() * (upNext.length + 1)), 0, i);
      }
      renderQueue(selected);
      syncTrackControls();
      message(playable.length === 1 ? '1 track added.' : `${playable.length} tracks added.`);
    }
    if (playable.length < chosen.length) {
      message('Some files were skipped. The queue accepts up to ' + maxFiles + ' supported files.');
    }
  });
  queueSelect.addEventListener('change', () => {
    select(Number(queueSelect.value), !media.paused);
    history = [];
    refillShuffle();
  });
  shuffle.addEventListener('change', () => { history = []; refillShuffle(); });
  seek.addEventListener('input', () => seekTo(Number(seek.value)));
  volume.addEventListener('input', updateVolume);
  media.addEventListener('volumechange', () => {
    if (volumeSupported && !(inCall && callMode.value === 'quiet')) volume.value = String(media.volume);
  });
  ['loadedmetadata', 'durationchange'].forEach(name => media.addEventListener(name, () => syncTrackControls()));
  media.addEventListener('timeupdate', () => updateTime());
  media.addEventListener('seeked', () => updateTime(true));
  media.addEventListener('ratechange', syncPosition);
  media.addEventListener('playing', () => {
    // Fullscreen/native controls can resume the element without our Play handler.
    // Do not restart it later if the user subsequently pauses it again.
    if (!media.paused) autoResumeSource = null;
    message('');
    syncState();
  });
  media.addEventListener('pause', syncState);
  media.addEventListener('ended', () => move(1, true));
  media.addEventListener('error', () => {
    if (url && media.error) {
      message('This file could not be played. Its format or codec may not be supported.');
      syncState();
    }
  });

  button('play').addEventListener('click', () => media.paused ? userPlay() : userPause());
  button('previous').addEventListener('click', () => move(-1, false));
  button('next').addEventListener('click', () => move(1, false));
  button('close').addEventListener('click', () => close());
  button('view').addEventListener('click', () => {
    if (!queue.length) { close(); return; }
    setView(panel.dataset.view === 'mini' ? 'full' : 'mini');
  });
  button('fullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenEnabled && media.requestFullscreen) await media.requestFullscreen();
      else media.webkitEnterFullscreen();
    } catch { message('Fullscreen is unavailable for this video.'); }
  });
  button('pip').addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement === media) await document.exitPictureInPicture();
      else await media.requestPictureInPicture();
    } catch { message('Picture-in-picture is unavailable for this video.'); }
  });
  const syncFullscreenControls = () => {
    media.controls = document.fullscreenElement === media || !!media.webkitDisplayingFullscreen;
  };
  document.addEventListener('fullscreenchange', syncFullscreenControls);
  ['webkitbeginfullscreen', 'webkitendfullscreen'].forEach(name =>
    media.addEventListener(name, syncFullscreenControls));
  ['enterpictureinpicture', 'leavepictureinpicture'].forEach(name =>
    media.addEventListener(name, () => {
      button('pip').textContent = document.pictureInPictureElement === media ? 'Exit picture-in-picture' : 'Picture-in-picture';
    }));
  launchers.forEach(item => { item.hidden = false; item.addEventListener('click', open); });
  byId('signOut')?.addEventListener('click', () => close(false), true);
  // Clear file handles even if the browser keeps this page in its back/forward cache.
  addEventListener('pagehide', () => close(false));
})();
