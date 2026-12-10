// Always show the latest version: check the server for the page, css, js, data and PDF instead of trusting
// the browser's saved copy. Unchanged files cost only a short "not modified" reply. Offline, the saved copy is used.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (r.mode !== 'navigate' && !/\.(html|css|js|json|pdf)$/.test(u.pathname)) return;
  // Asked for by URL, because a page-load request cannot be given a cache mode. Redirects are left to the browser.
  e.respondWith(fetch(u.href, { cache: 'no-cache' }).then(a => a.redirected ? fetch(r) : a).catch(() => fetch(r)));
});
