// Fest like the Best — offline support (service worker).
//
// After a patron's first visit the core site is kept on their phone so it opens with no signal on
// the festival grounds. common.js registers this file after window.load.
//
//   Schedule + map data (data/*.json, assets/poster-routes.json): network first with a 1.5 s cap
//     for flaky "lie-fi" festival cell networks; if the network stalls or fails, the saved copy is
//     used and marked with an X-FIL-Saved header (the time it was saved), which pages show as a note.
//   Static media, self-hosted Leaflet & web fonts (assets/vendor/*, assets/fonts/*, assets/map/*,
//     assets/artists/*, assets/icons/*, logo/swirl): true cache-first once saved (zero background
//     radio chatter on repeat navigations; bump VERSION when replacing an existing asset filename).
//   Pages, scripts, styles & lazy locales (HTML, root JS/CSS, i18n/*.json, manifest): stale-while-revalidate
//     (saved copy straight away, refreshed quietly in the background for the next visit; i18n/*.json
//     is not in CORE so only the language(s) a patron actually uses are cached offline).
//   Not handled: tools/, data/preview/, tests/, non-GET requests, and third-party origins.
var VERSION = 'fil-v11';
var CORE = [
  './', 'index.html', 'lineup.html', 'itinerary.html', 'planner.html', 'print.html',
  'brand.css', 'embed.js', 'i18n.js', 'routes.js', 'common.js', 'plan.js', 'card.js', 'artist.js', 'overlay.js', 'site-overlay.js',
  'data/schedule.json', 'data/artists.json', 'assets/poster-routes.json', 'assets/map/base.webp',
  'assets/logo.png', 'assets/swirl.png', 'manifest.json', 'assets/icons/icon-192.png',
  'assets/vendor/leaflet.min.css', 'assets/vendor/leaflet.min.js', 'assets/fonts/fonts-print.css'
];
var NETWORK_WAIT = 1500; // ms to wait for fresh schedule data before falling back to saved copy
var INSTALL_CONCURRENCY = 4;

// Cloudflare Pages redirects *.html -> clean URLs; browsers reject redirected responses on navigate requests.
function cleanResponse(r) {
  var c = r.clone();
  if (!c.redirected) return Promise.resolve(c);
  return c.blob().then(function (b) {
    var h = new Headers(c.headers);
    h.delete('content-encoding');
    h.delete('content-length');
    return new Response(b, { status: c.status, statusText: c.statusText, headers: h });
  });
}

function cachePool(cache, urls, concurrency) {
  var idx = 0;
  function worker() {
    if (idx >= urls.length) return Promise.resolve();
    var url = urls[idx++];
    var k = keyOf(new URL(url, self.registration.scope).href, false);
    // Reuse fresh HTTP cache from initial page load instead of forcing cache:'reload' over congested cell towers.
    return fetch(url).then(function (r) {
      if (!r.ok) return;
      return cleanResponse(r).then(function (c) { return cache.put(k, c); });
    }).catch(function () {}).then(worker);
  }
  var runners = [];
  for (var i = 0; i < Math.min(concurrency, urls.length); i++) runners.push(worker());
  return Promise.all(runners);
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (cache) {
    return cachePool(cache, CORE, INSTALL_CONCURRENCY);
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('fil-') === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// The pages send the files they loaded before this worker took over (self-hosted fonts, photos), to save them too.
self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type !== 'save' || !Array.isArray(d.urls)) return;
  e.waitUntil(caches.open(VERSION).then(function (cache) {
    return Promise.all(d.urls.filter(handled).map(function (url) {
      var k = keyOf(url, false);
      return cache.match(k).then(function (hit) {
        if (hit) return;
        return fetch(url, { mode: 'same-origin' }).then(function (r) {
          if (!r.ok) return;
          return cleanResponse(r).then(function (c) { return cache.put(k, c); });
        }).catch(function () {});
      });
    }));
  }));
});

function sameSite(url) { return url.indexOf(self.registration.scope) === 0; }
function handled(url) {
  if (!sameSite(url)) return false;
  var path = url.slice(self.registration.scope.length).split(/[?#]/)[0];
  return !/^(tools|data\/preview|tests|\.)/.test(path) && path !== 'sw.js';
}
function isImmutable(path) {
  return /^assets\/(vendor|fonts|map|artists|icons)\//.test(path) ||
    path === 'assets/logo.png' || path === 'assets/swirl.png';
}
// Pages are saved without their ?lang=… / ?day=… part and without .html (Cloudflare Pages pretty URLs),
// so /lineup and /lineup.html share one saved copy.
function keyOf(url, isNav) {
  var u = url.split(/[?#]/)[0];
  if (isNav || /\.html$|\/$/.test(u)) return u.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return url;
}
function key(req) { return keyOf(req.url, req.mode === 'navigate'); }

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !handled(req.url)) return;
  var path = req.url.slice(self.registration.scope.length).split(/[?#]/)[0];
  if (/^data\/[^/]+\.json$|^assets\/poster-routes\.json$/.test(path)) e.respondWith(networkFirst(req, e));
  else if (/^i18n\/[^/]+\.json$/.test(path)) e.respondWith(savedFirst(req, e));
  else if (isImmutable(path)) e.respondWith(cacheFirst(req, e));
  else e.respondWith(savedFirst(req, e));
});

function save(k, r) {
  if (!r || !r.ok) return Promise.resolve();
  return cleanResponse(r).then(function (copy) {
    return caches.open(VERSION).then(function (cache) { return cache.put(k, copy); });
  });
}

// Navigate requests carry redirect:'manual', so fetch(req) on Cloudflare Pages' *.html -> /* 308 returns
// an opaqueredirect (ok:false) that would never refresh the cache; follow redirects explicitly instead.
function fetchAndSave(req, k, e) {
  var target = req.mode === 'navigate'
    ? new Request(req.url, { credentials: 'same-origin', redirect: 'follow' })
    : req;
  var fresh = fetch(target);
  e.waitUntil(fresh.then(function (r) { return save(k, r); }).catch(function () {}));
  return fresh;
}

// True cache-first for static media, vendor libs and fonts: zero background network chatter on repeat views.
function cacheFirst(req, e) {
  var k = key(req);
  return caches.match(k).then(function (hit) {
    if (hit) return hit;
    return fetchAndSave(req, k, e).catch(function () { return Response.error(); });
  });
}

function savedFirst(req, e) {
  var k = key(req), fresh = fetchAndSave(req, k, e);
  return caches.match(k).then(function (hit) {
    if (hit) return (req.mode === 'navigate' && hit.redirected) ? cleanResponse(hit) : hit;
    return fresh.then(function (r) {
      return (req.mode === 'navigate' && r.ok && r.redirected) ? cleanResponse(r) : r;
    }).catch(function () {
      // Offline and never saved: for a page, fall back to the Lineup page rather than an error.
      return req.mode === 'navigate'
        ? caches.match(self.registration.scope + 'lineup').then(function (r) {
            return r ? (r.redirected ? cleanResponse(r) : r) : Response.error();
          })
        : Response.error();
    });
  });
}

function networkFirst(req, e) {
  var k = req.url.split('?')[0];
  var fresh = fetchAndSave(req, k, e);
  var timer = null;
  var fallback = new Promise(function (resolve) {
    timer = setTimeout(resolve, NETWORK_WAIT);
    fresh.then(function (r) {
      clearTimeout(timer);
      if (!r || !r.ok) resolve();
    }, function () {
      clearTimeout(timer);
      resolve();
    });
  }).then(function () {
    return caches.match(k).then(function (hit) {
      if (!hit) return fresh;   // nothing saved yet: keep waiting for the network
      var h = new Headers(hit.headers);
      h.delete('content-encoding');
      h.delete('content-length');
      h.set('X-FIL-Saved', hit.headers.get('Date') || '');
      return hit.blob().then(function (b) { return new Response(b, { status: 200, headers: h }); });
    });
  });
  return Promise.race([fresh.then(function (r) { return r.ok ? r : fallback; }, function () { return fallback; }), fallback]);
}
