const STATIC_CACHE_NAME = 'krikbuzz-static-v2';
const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache authentication, WebSocket upgrades, or sensitive API responses
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(STATIC_CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(async () => {
          const cachedShell = (await caches.match(request)) || (await caches.match('/'));
          if (cachedShell) {
            return cachedShell;
          }
          return new Response('Offline — open Krikbuzz while online once to cache the shell.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Krikbuzz Live — Wicket!',
    body: 'A wicket just fell in the live match.',
    tag: 'krikbuzz-wicket',
    url: '/matches',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed.title === 'string') {
        payload = {
          title: parsed.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
          tag: typeof parsed.tag === 'string' ? parsed.tag : payload.tag,
          url: typeof parsed.url === 'string' ? parsed.url : payload.url,
        };
      }
    }
  } catch {
    const raw = event.data ? event.data.text() : '';
    if (raw) payload.body = raw;
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      renotify: false,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/matches';
  const safePath = rawUrl.startsWith('/') ? rawUrl : '/matches';
  const targetUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          if (client.url === targetUrl && 'focus' in client) {
            return client.focus();
          }
        }
        for (const client of windowClients) {
          if ('focus' in client) {
            if ('navigate' in client && client.url !== targetUrl) {
              await client.navigate(targetUrl).catch(() => undefined);
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});
