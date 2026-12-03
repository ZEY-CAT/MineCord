const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForMineCord(origin, {
  cancelled = () => false,
  onWaiting = () => {},
  request = fetch,
  wait = sleep,
  now = Date.now
} = {}) {
  const started = now();
  const health = new URL('/health', origin);
  let lastStatus;
  while (!cancelled()) {
    try {
      const response = await request(health, {
        headers: { 'Cache-Control': 'no-cache' },
        redirect: 'error',
        signal: AbortSignal.timeout(7000)
      });
      if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
        const status = await response.json();
        if (status.ok === true && status.service === 'minecord') return !cancelled();
      }
    } catch {
      // DNS errors and cold starts use the same local waiting screen.
    }
    if (cancelled()) break;
    const elapsed = now() - started;
    const status = elapsed >= 75000
      ? 'Still waiting for the server. Check your internet connection. MineCord will keep trying while this window is open.'
      : elapsed >= 12000
        ? 'The MineCord server may be waking up. We’ll open your chats when it’s ready.'
        : null;
    if (status && status !== lastStatus) {
      lastStatus = status;
      onWaiting(status);
    }
    await wait(elapsed >= 75000 ? 12000 : 3000);
  }
  return false;
}

module.exports = { waitForMineCord };
