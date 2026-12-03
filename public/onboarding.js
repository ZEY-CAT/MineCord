(() => {
  const dialog = $('onboardingModal');
  const form = $('onboardingForm');
  const ready = $('completeOnboarding');
  const leave = $('leaveOnboarding');
  const guidelines = $('onboardingGuidelines');
  const displayName = $('onboardingDisplayName');
  const status = $('onboardingStatus');

  function sync(required) {
    if (required && !dialog.open) {
      form.reset();
      status.textContent = '';
      dialog.showModal();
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
    status.textContent = 'Saving your agreement…';
    try {
      const response = await fetch('/api/onboarding/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptedGuidelines: true, displayName: displayName.value.trim() })
      });
      // Another open tab may have completed the same onboarding first.
      const finalResponse = response.status === 409 ? await fetch('/api/auth/me', { cache: 'no-store' }) : response;
      const result = await finalResponse.json();
      if (!finalResponse.ok || result.user?.requiresGuidelines !== false) {
        throw new Error(result.error || 'Could not save the agreement. Try again.');
      }
      me = result.user;
      renderUser();
      sync(false);
    } catch (error) {
      status.textContent = error.message || 'Could not save the agreement. Try again.';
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
