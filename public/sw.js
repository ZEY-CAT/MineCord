'use strict';

// Worker and manifest are delivered by the app origin. The manifest changes
// with every shell release, even when the lifecycle implementation is unchanged.
importScripts('/pwa-shell-release.js');

const { revision, assets: SHELL } = self.MineCordShellRelease;
const CACHE_NAME = `minecord-shell-pinned-${revision}`;
const CACHE_PREFIX = 'minecord-shell-';
const MAX_ASSET_SIZE = 4 * 1024 * 1024;
const hasAsset = path => Object.prototype.hasOwnProperty.call(SHELL, path);
const keyFor = path => new URL(path, self.location.origin).href;

async function verifiedAsset(path) {
  const request = new Request(keyFor(path), {
    cache: 'reload',
    credentials: 'omit',
    redirect: 'error'
  });
  const response = await fetch(request);
  if (!response.ok || response.redirected || response.type === 'opaque') {
    throw new Error('MineCord shell asset unavailable');
  }
  const spec = SHELL[path];
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!spec.mime.includes(contentType)) throw new Error('MineCord shell type mismatch');
  const length = Number(response.headers.get('content-length'));
  if (length > MAX_ASSET_SIZE) throw new Error('MineCord shell asset is too large');
  const data = await response.clone().arrayBuffer();
  if (data.byteLength > MAX_ASSET_SIZE) throw new Error('MineCord shell asset is too large');
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== spec.sha256) throw new Error('MineCord shell integrity check failed');
  return response;
}

async function stageShell() {
  const assets = Object.keys(SHELL);
  // Nothing becomes active until the complete build has passed its checks.
  const responses = await Promise.all(assets.map(verifiedAsset));
  const existed = (await caches.keys()).includes(CACHE_NAME);
  try {
    const cache = await caches.open(CACHE_NAME);
    // Wait for all writes to settle before cleaning a rejected staging cache.
    const writes = await Promise.allSettled(assets.map((path, i) => cache.put(keyFor(path), responses[i])));
    if (writes.some(item => item.status === 'rejected')) throw new Error('MineCord shell storage failed');
  } catch (error) {
    // Reinstalling the same release must not remove its last usable copy.
    if (!existed) await caches.delete(CACHE_NAME).catch(() => {});
    throw error;
  }
}

self.addEventListener('install', event => {
  event.waitUntil(stageShell());
  // Let a first install activate naturally. Upgrades wait for the old tabs to
  // close or for a deliberate restart from the only open MineCord app tab.
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
    .map(key => caches.delete(key).catch(() => {})))));
  // Do not claim an uncontrolled first-load page halfway through its scripts.
});

function isAppWindow(client) {
  if (client?.type !== 'window') return false;
  try {
    const url = new URL(client.url);
    return url.origin === self.location.origin && url.pathname === '/app';
  } catch {
    return false;
  }
}

self.addEventListener('message', event => {
  const port = event.ports?.[0];
  const source = event.source;
  if (event.data?.type !== 'MINECORD_ACTIVATE_WAITING_RELEASE' || !port || !isAppWindow(source)) return;
  event.waitUntil((async () => {
    try {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (!windows.some(client => client.id === source.id && isAppWindow(client))) {
        port.postMessage({ status: 'unavailable' });
        return;
      }
      if (windows.some(client => client.id !== source.id && isAppWindow(client))) {
        port.postMessage({ status: 'other-app-tabs' });
        return;
      }
      port.postMessage({ status: 'activating' });
      await self.skipWaiting();
    } catch {
      port.postMessage({ status: 'unavailable' });
    }
  })());
});

async function pinnedAsset(path) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const saved = await cache.match(keyFor(path));
    if (saved) return saved;
    // Storage may have been evicted; repair only with matching bytes. Never
    // substitute an asset from a different deployment in a running shell.
    const response = await verifiedAsset(path);
    await cache.put(keyFor(path), response.clone()).catch(() => {});
    return response;
  } catch {
    if (path === '/app') {
      return new Response(
        'MineCord’s saved app files are unavailable. Reconnect, close all MineCord tabs, and reopen the app.',
        { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }
      );
    }
    return Response.error();
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')
      || url.pathname.startsWith('/auth/') || url.pathname === '/ws' || url.pathname.startsWith('/download')) return;
  if (request.mode === 'navigate' ? url.pathname === '/app' : hasAsset(url.pathname)) {
    event.respondWith(pinnedAsset(url.pathname));
  }
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const allowedKinds = new Set(['message', 'friendOnline', 'call', 'invite']);
  const kind = allowedKinds.has(payload.kind) ? payload.kind : 'message';
  const messages = {
    message: 'You have a new message in MineCord.',
    friendOnline: 'A friend just came online.',
    call: 'You have a MineCord call notification.',
    invite: 'You have a new MineCord invitation.'
  };
  event.waitUntil(self.registration.showNotification('MineCord', {
    body: messages[kind],
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `minecord-${kind}`,
    renotify: false,
    data: { url: '/app' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    const existing = clients.find(client => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && url.pathname === '/app';
    });
    return existing ? existing.focus() : self.clients.openWindow('/app');
  }));
});
