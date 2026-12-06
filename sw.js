// Offline-Cache: App-Dateien sofort, Texterkennung beim ersten Gebrauch
const VERSION = 'rk-v19';
const APP = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/calc.js', 'js/db.js', 'js/excel.js', 'js/ocr.js', 'js/pdf.js', 'js/cloud.js', 'js/config.js',
  'vendor/jszip.min.js', 'vendor/pdf-lib.min.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vorlage.xlsx', 'data/bmf-2026.json',
  'manifest.webmanifest', 'datenschutz.html', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(APP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== 'rk-share').map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // Android-„Teilen“: Dateien zwischenspeichern und App öffnen
  if (e.request.method === 'POST' && u.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const fd = await e.request.formData(); const cache = await caches.open('rk-share'); let i = 0;
      for (const f of fd.getAll('files')) {
        if (!(f instanceof File)) continue;
        await cache.put(new Request(`share/${Date.now()}-${i++}`), new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || 'beleg') } }));
      }
      return Response.redirect('./#/share', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    // Netzwerk zuerst ohne Browser-Cache (GitHub Pages cached 10 min), sonst Offline-Cache
    e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then((r) => { const c = r.clone(); caches.open(VERSION).then((ca) => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
