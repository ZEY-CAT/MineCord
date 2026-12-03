// Give the app the visible height while a phone keyboard is open. Desktop
// zoom and phone pinch zoom are left alone.
(() => {
  const phone = matchMedia('(max-width: 768px), (max-width: 980px) and (max-height: 480px) and (pointer: coarse)');
  const viewport = window.visualViewport;
  const root = document.documentElement;
  const profile = document.querySelector('.app > .side > .userBar');
  const desktop = profile?.parentElement;
  const drawer = document.getElementById('sideDrawer');
  if (!profile || !desktop || !drawer) return;

  function syncProfile() {
    const destination = phone.matches ? drawer : desktop;
    if (profile.parentElement !== destination) destination.append(profile);
  }

  function syncHeight() {
    const editor = document.activeElement;
    const typing = editor?.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]');
    if (phone.matches && viewport && typing && Math.abs(viewport.scale - 1) < .02) {
      root.style.setProperty('--phone-visible-height', Math.round(viewport.height) + 'px');
    } else {
      root.style.removeProperty('--phone-visible-height');
    }
  }

  function syncLayout() {
    syncProfile();
    syncHeight();
  }
  phone.addEventListener('change', syncLayout);
  viewport?.addEventListener('resize', syncHeight, { passive: true });
  document.addEventListener('focusin', syncHeight);
  document.addEventListener('focusout', () => requestAnimationFrame(syncHeight));
  profile.querySelector('#profileBtn')?.addEventListener('click', () => {
    if (phone.matches) closeDrawer('side');
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = document.querySelector('.sideDrawer.open, .rightDrawer.open');
    if (!open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const side = open.id === 'sideDrawer';
    closeDrawer(side ? 'side' : 'right');
    document.getElementById(side ? 'sideDrawerBtn' : 'membersDrawerBtn')?.focus();
  }, true);
  syncLayout();
})();
