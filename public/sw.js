/* GURME PRO hizmet çalışanı: çevrimdışı sayfası, statik önbellek, push bildirimleri. Fiyat ve stok içeren sayfalar önbelleğe alınmaz. */
const C = 'gp-1', OFF = '/offline.html';
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.add(OFF)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (r.mode === 'navigate') return e.respondWith(fetch(r).catch(() => caches.match(OFF)));
  if (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/medya/')) e.respondWith(caches.match(r).then((h) => h || fetch(r).then((x) => { if (x.ok && !/no-store/.test(x.headers.get('cache-control') || '')) { const y = x.clone(); caches.open(C).then((c) => c.put(r, y)); } return x; })));
});
self.addEventListener('push', (e) => { let d = {}; try { d = e.data.json(); } catch { d = { title: 'Yeni bildirim' }; } e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: d.icon, badge: d.icon, tag: d.tag, lang: 'tr', data: { url: d.url } })); });
self.addEventListener('notificationclick', (e) => { e.notification.close(); const url = e.notification.data && e.notification.data.url; if (!url) return; e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((l) => { const w = l.find((c) => 'navigate' in c && c.focused) || l[0]; return w ? w.navigate(url).then((x) => x && x.focus()).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url); })); });
