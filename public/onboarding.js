(() => {
  const dialog = $('onboardingModal');
  const form = $('onboardingForm');
  const ready = $('completeOnboarding');
  const leave = $('leaveOnboarding');
  const guidelines = $('onboardingGuidelines');
  const username = $('onboardingUsername');
  const usernameHint = $('onboardingUsernameHint');
  const status = $('onboardingStatus');

  function sync(required) {
    if (required && !dialog.open) {
      form.reset();
      status.textContent = '';
      const canChoose = me?.canChooseOnboardingUsername === true;
      username.readOnly = !canChoose;
      username.value = canChoose ? '' : (me?.username || '');
      usernameHint.textContent = canChoose
        ? 'Use 3–24 letters, numbers, or underscores.'
        : 'This is the username you chose at sign-up. Friends can add you with it.';
      dialog.showModal();
      (canChoose ? username : guidelines).focus();
    } else if (!required && dialog.open) {
      dialog.close();
    }
  }

  function setBusy(busy) {
    ready.disabled = busy;
    leave.disabled = busy;
  }

  dialog.addEventListener('cancel', event => event.preventDefault());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!guidelines.checked || ready.disabled) return;
    setBusy(true);
    status.textContent = 'Finishing setup…';
    try {
      const response = await fetch('/api/onboarding/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptedGuidelines: true, username: username.value.trim() })
      });
      // Another open tab may have completed the same onboarding first.
      let result = await response.json();
      let ok = response.ok;
      if (response.status === 409 && result.code === 'onboarding_complete') {
        const current = await fetch('/api/auth/me', { cache: 'no-store' });
        ok = current.ok;
        result = await current.json();
      }
      if (!ok || result.user?.requiresGuidelines !== false) {
        throw new Error(result.error || 'Could not finish setup. Try again.');
      }
      me = result.user;
      renderUser();
      sync(false);
    } catch (error) {
      status.textContent = error.message || 'Could not finish setup. Try again.';
    } finally {
      setBusy(false);
    }
  });

  leave.addEventListener('click', async () => {
    if (leave.disabled) return;
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not sign out. Try again.');
      location.reload();
    } catch (error) {
      status.textContent = error.message;
      setBusy(false);
    }
  });

  const baseHandle = handle;
  handle = function (message) {
    if (message.type === 'error' && message.code === 'guidelines_required') {
      sync(true);
      return;
    }
    baseHandle(message);
    if (message.type === 'ready' || message.type === 'profile') sync(me?.requiresGuidelines === true);
  };
  sync(me?.requiresGuidelines === true);
})();
