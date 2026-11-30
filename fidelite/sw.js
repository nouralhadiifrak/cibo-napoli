/* Service worker: makes the card installable and opens fast. Never caches API answers (always fresh stamps). */
var VERSION = 'loyalty-v3';
var SHELL = ['/card/', '/join/', '/css/app.css?v=3', '/config.js?v=3', '/js/i18n.js?v=3', '/js/core.js?v=3', '/js/demo.js?v=3',
             '/js/card.js?v=3', '/js/join.js?v=3', '/vendor/qrcode/qrcode-1.4.4.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.indexOf('/staff') === 0) return;
  // network first (fresh pages), cache as fallback when offline
  e.respondWith(fetch(e.request).then(function (res) {
    if (res.ok && SHELL.indexOf(u.pathname + u.search) >= 0) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(e.request, copy); });
    }
    return res;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: false }); }));
});
