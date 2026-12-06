// Fest like the Best — shared helpers for every page.
//
// Load order on each page: embed.js (in <head>), then at the end of <body> i18n.js, routes.js (and
// schedule.js where needed), then this file, then the page's own script. Exposes window.FIL:
//
//   FIL.esc(text)                 HTML-escape text before putting it in innerHTML
//   FIL.toMin('19:45')            clock string -> minutes since midnight
//   FIL.store.get(key, fallback)  JSON read of a saved value (never throws). FIL.store is embed.js's FILStore:
//   FIL.store.set(key, value)     localStorage normally, the festival page's storage when the planner is
//   FIL.store.raw(key) / FIL.store.setRaw(key, value)   embedded there. Always save through it, never localStorage.
//   FIL.embed                     null, or { origin, page, copy } of the festival web page holding the planner (embed.js)
//   FIL.stages                    stages in display order: { id, name, shortName, color, ink, lat, lng } from locations.json
//                                 (via routes.js); FIL.ready overlays full sponsored display names from schedule.json ("stages")
//   FIL.stageById[id]
//   FIL.stageColor(id)            colour for a stage id (falls back to brand purple)
//   FIL.stageInk(id)              the same colour, darkened only as much as needed for white text to pass
//                                 WCAG AA (4.5:1): use it for fills that carry text (time bars, picked sets)
//   FIL.walk(a, b)                { meters, seconds } walking between two stages or a stage and a shop, or null:
//                                 measured along the route drawn on the festival map (assets/poster-routes.json
//                                 "metres", set by the route editor), else the street router's figure (routes.js).
//                                 seconds at the router's walking pace (~4.5 km/h); pages apply FIL.crowd.
//   FIL.crowd                     how much slower festival crowds make a walk (fixed, from locations.json; was a slider)
//   FIL.ready(fn)                 loads data/schedule.json (data/preview/… with ?preview=1) into
//                                 window.SCHEDULE_DATA and, on map pages, the traced map routes into
//                                 window.POSTER_ROUTES, then calls fn(). Pages wrap their code in this.
//   FIL.stamp(iso)                "Nov 16, 7:37 PM" in the current language, for "schedule updated" lines
//   FIL.timeRange(s, e)           "4–5:15 PM" from minutes since midnight (English drops the first AM/PM when both match)
//   FIL.plan.encode(edition, { picks, modes, shops, by }) / FIL.plan.decode(location.hash)
//                                 a whole plan in a share link (see "share links" below)
//   FIL.plan.loadShops()          the patron's shopping stops, once each over the festival:
//                                 { merch|arts|monde: 'none' | { date, slot, booth } } (localStorage fil-shops;
//                                 older saves kept one stop per day in fil-merch and are carried over)
//   FIL.loadError(detail)         translated "couldn't load" text for the page; the detail goes to the console
//
// It also registers sw.js (offline support) on the public site; see "offline support" below.
//
// The brand bar (logo, product name, page links) is built here from a placeholder:
//   <div class="brand-bar" data-page="lineup"></div>
// so the three pages share one copy. i18n.js fills in the link text and adds the language menu.
(function () {
  var R = window.ROUTE_DATA;
  var FALLBACK = '#542e91';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function toMin(t) { var a = t.split(':'); return +a[0] * 60 + +a[1]; }

  var store = window.FILStore;   // embed.js
  var EMBED = window.FILEmbed;

  // Poster colours like Fais Do Do orange are too light for small white text, so each stage also gets
  // an "ink" shade: the same hue, darkened step by step until white on it reaches 4.6:1.
  function inkOf(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return FALLBACK;
    var rgb = [0, 2, 4].map(function (i) { return parseInt(m[1].substr(i, 2), 16); });
    function lum(c) {
      var l = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
    }
    for (var k = 0; k <= 50; k++) {
      var d = rgb.map(function (v) { return Math.round(v * (1 - k / 50)); });
      if (1.05 / (lum(d) + 0.05) >= 4.6) return '#' + d.map(function (v) { return (v < 16 ? '0' : '') + v.toString(16); }).join('');
    }
    return '#000000';
  }
  var stages = (R && R.locations ? R.locations : []).map(function (l) {
    var color = l.color || FALLBACK;
    return { id: l.id, name: l.name, shortName: l.name, color: color, ink: inkOf(color), lat: l.lat, lng: l.lng };
  });
  var stageById = Object.create(null);
  stages.forEach(function (s) { stageById[s.id] = s; });
  function applyStageNames(map) {
    if (!map || typeof map !== 'object') return;
    stages.forEach(function (s) {
      var v = own(map, s.id);
      if (typeof v === 'string' && v.trim()) s.name = v.trim();
    });
  }
  function stageColor(id) { return stageById[id] ? stageById[id].color : FALLBACK; }
  function stageInk(id) { return stageById[id] ? stageById[id].ink : FALLBACK; }

  // ---------- walking distances ----------
  function own(obj, k) { return obj && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined; }
  var PACE = (function () {                     // metres per second, from the street router's own figures
    var m = 0, s = 0;
    Object.keys(R && R.routes || {}).forEach(function (k) { m += R.routes[k].meters; s += R.routes[k].seconds; });
    return s ? m / s : 1.39;
  })();
  function walk(a, b) {
    if (a === b) return { meters: 0, seconds: 0 };
    var PR = window.POSTER_ROUTES, M = PR && PR.metres;
    var m = M ? (own(M, a + '|' + b) != null ? own(M, a + '|' + b) : own(M, b + '|' + a)) : null;
    if (m != null) return { meters: m, seconds: m / PACE };
    var r = R && R.routes && (own(R.routes, a + '|' + b) || own(R.routes, b + '|' + a));
    return r ? { meters: r.meters, seconds: r.seconds } : null;
  }

  // ---------- brand bar ----------
  var PAGES = [
    { id: 'lineup', href: 'lineup.html', key: 'nav_lineup', label: 'Lineup' },
    { id: 'itinerary', href: 'itinerary.html', key: 'nav_myday', label: 'My day' },
    { id: 'planner', href: 'planner.html', key: 'nav_map', label: 'Stage map' }
  ];
  // Preview strip: this is a prototype shared for feedback. The link opens the Monday feedback form and
  // tells it which page and language the person came from (hidden fields on the form).
  var FEEDBACK_URL = 'https://forms.monday.com/forms/d0d5bb45f9bd831a861b61a473bfdeea?r=use1';
  function feedbackHref(page) {
    var lang = window.I18N ? I18N.lang : 'en';
    return FEEDBACK_URL + '&page=' + encodeURIComponent(page || '') + '&lang=' + encodeURIComponent(lang);
  }
  function mountBrandBar() {
    document.querySelectorAll('.brand-bar[data-page]').forEach(function (bar) {
      if (bar.children.length) return;
      var current = bar.getAttribute('data-page');
      bar.innerHTML =
        '<p class="preview-note"><span data-i18n="preview_note">Preview · sample lineup from 2026</span> ' +
          '<a href="' + feedbackHref(current) + '" target="_blank" rel="noopener" data-i18n="preview_feedback">Tell us what you think</a></p>' +
        '<a class="brand-logo" href="lineup.html"><img src="assets/logo.png" alt="Festival International de Louisiane, presented by LFT Fiber"></a>' +
        '<span class="brand-tag">Fest like the Best</span>' +
        '<nav class="brand-nav" aria-label="Pages">' +
        PAGES.map(function (p) {
          return '<a href="' + p.href + '"' + (p.id === current ? ' aria-current="page"' : '') +
            ' data-i18n="' + p.key + '">' + p.label + '</a>';
        }).join('') +
        '</nav>';
    });
  }
  mountBrandBar();

  // ---------- embedded in the festival website (embed.js) ----------
  // In the frame, print links open a print copy in a new tab: printing from inside a frame is unreliable
  // (Safari on iPhone prints the whole page around it), and a new tab of the planner's own site would not
  // have the patron's picks, so they travel in its address. In a print copy, links back to the planner's
  // pages go to the festival page that holds it.
  if (EMBED) document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented) return;
    var href = a.getAttribute('href');
    if (!EMBED.copy && /^print(?:\.html)?(?:[?#]|$)/.test(href)) {
      e.preventDefault();
      var url = new URL(href, location.href).href.split('#')[0] + EMBED.printHash();
      if (!window.open(url, '_blank')) location.href = href;   // pop-ups blocked: print from the frame instead
    } else if (EMBED.copy && /^(lineup|itinerary|planner)(?:\.html)?(?:[?#]|$)/.test(href)) {
      e.preventDefault();
      location.href = EMBED.page;
    }
  });

  // ---------- schedule data ----------
  // The schedule is a JSON file written by build_feed.py, fetched at runtime so data and code can
  // change independently. ?preview=1 reads the local preview build (never on the public site).
  var preview = /[?&]preview=1\b/.test(location.search);
  var DATA_URL = (preview ? 'data/preview/' : 'data/') + 'schedule.json';
  var loading = null;
  function ready(fn) {
    if (!loading) {
      var schedule = fetch(DATA_URL, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
        // No signal: sw.js answered with the copy saved on this phone (and when it was saved).
        var saved = r.headers.get('X-FIL-Saved');
        if (saved !== null) showSaved(saved);
        return r.json();
      }).then(function (d) { window.SCHEDULE_DATA = d; applyStageNames(d && d.stages); }, function (err) {
        window.SCHEDULE_DATA = null;
        window.SCHEDULE_ERROR = DATA_URL + ' — ' + (err && err.message || err);
      });
      // Pages with the festival map (overlay.js loaded) also need the routes traced on it.
      var routes = window.OVERLAY_CONFIG && window.OVERLAY_CONFIG.routes
        ? fetch(window.OVERLAY_CONFIG.routes, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { window.POSTER_ROUTES = d; }, function () { window.POSTER_ROUTES = null; })
        : Promise.resolve();
      loading = Promise.all([schedule, routes]);
    }
    loading.then(function () {
      fn();
      if (EMBED && EMBED.syncSize) EMBED.syncSize();
    });
  }
  // A strip at the top of the brand bar (the preview strip's place) saying the schedule is the saved copy.
  function showSaved(when) {
    var d = when ? new Date(when) : null;
    var txt = d && !isNaN(d) ? I18N.t('offline_saved', { when: stamp(d.toISOString()) }) : I18N.t('offline_saved_nodate');
    document.querySelectorAll('.brand-bar').forEach(function (bar) {
      var note = bar.querySelector('.preview-note');
      if (!note) { note = document.createElement('p'); bar.insertBefore(note, bar.firstChild); }
      note.className = 'preview-note offline-note';
      note.setAttribute('role', 'status');
      note.textContent = txt;
    });
  }

  // ---------- offline support (sw.js) ----------
  // On the public site every page registers sw.js, which keeps the site on the phone for use without
  // signal. On this computer (localhost) it stays off so edits show at once; ?sw=1 switches it on for
  // testing in that browser, ?sw=0 off again (and clears the saved copies).
  // Not in a frame (the festival website's embed, see embed.js): the festival page itself needs signal,
  // and browsers keep a frame's saved files apart and often throw them away, so it would only cost data.
  (function () {
    if (!('serviceWorker' in navigator) || /\/tools\//.test(location.pathname) || window.parent !== window) return;
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    var flag = /[?&]sw=([01])\b/.exec(location.search);
    if (flag) store.setRaw('fil-sw', flag[1]);
    if (local && store.raw('fil-sw') !== '1') {
      navigator.serviceWorker.getRegistrations().then(function (regs) { regs.forEach(function (r) { r.unregister(); }); });
      if (window.caches) caches.keys().then(function (ks) { ks.forEach(function (k) { if (k.indexOf('fil-') === 0) caches.delete(k); }); });
      return;
    }
    var src = document.currentScript && document.currentScript.src;
    var url = src ? new URL('sw.js', src).href : 'sw.js';
    window.addEventListener('load', function () {
      navigator.serviceWorker.register(url).then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
        // Files this page loaded before the worker was running (fonts, the map library, photos): save them too.
        var urls = performance.getEntriesByType('resource').map(function (e) { return e.name; });
        urls.push(location.href.split(/[?#]/)[0]);
        if (reg.active) reg.active.postMessage({ type: 'save', urls: urls });
      }).catch(function () {});
    });
  })();

  var stampFmt = null;
  function stamp(iso) {
    if (!iso) return '';
    if (!stampFmt) stampFmt = new Intl.DateTimeFormat(window.I18N ? I18N.locale : undefined,
      { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return stampFmt.format(new Date(iso));
  }

  function timeRange(s, e) {
    var a = I18N.time(s, true), b = I18N.time(e, true);
    if (I18N.lang === 'en' && (s < 720) === (e < 720)) a = a.replace(/\s?(AM|PM)$/, '');
    return a + '–' + b;
  }

  // ---------- share links ----------
  // A patron's whole plan fits in the part of the link after '#', which browsers never send to a
  // server: nothing is stored online, and the link itself is the backup. Example:
  //   itinerary.html#e=2026&p=0423faisdodo1830.0423lafayette2000&o=0~1~h&m=0423~b~merch-pavillon&by=Sam
  //   e  edition (year); set ids are '<year>-<MM>-<DD>-<stage>-<HHMM>', so only MMDD+stage+HHMM is kept
  //   p  picks, '.'-separated
  //   o  overlap choices: pick index ~ pick index ~ e (leave early) | h (split) | s (stay to the end)
  //   s  shopping stops, once each over the festival: kind~n (no thanks) | kind~MMDD~b|a~shop (before
  //      first / after last set that day) | kind~MMDD~i_j~shop (between picks i and j). kind: merch, arts, monde
  //   m  (older links) one shopping stop per day: MMDD~n | MMDD~b|a~shop | MMDD~i_j~shop
  //   by optional first name, shown to whoever opens the link
  // Only unreserved URL characters are used, so mail and chat apps keep the link in one piece.
  var MODE_CODE = { early: 'e', split: 'h', end: 's' }, CODE_MODE = { e: 'early', h: 'split', s: 'end' };
  var SLOT_CODE = { before: 'b', after: 'a' }, CODE_SLOT = { b: 'before', a: 'after' };
  function mmdd(date) { return date.slice(5, 7) + date.slice(8, 10); }
  function encodePlan(edition, plan) {
    var ids = plan.picks.slice().sort(), idx = {};
    ids.forEach(function (id, i) { idx[id] = i; });
    var p = ids.map(function (id) { var m = /^\d{4}-(\d\d)-(\d\d)-(.+)-(\d{4})$/.exec(id); return m[1] + m[2] + m[3] + m[4]; });
    var o = [];
    Object.keys(plan.modes || {}).forEach(function (k) {
      var ab = k.split('>');
      if (idx[ab[0]] != null && idx[ab[1]] != null && MODE_CODE[plan.modes[k]]) o.push(idx[ab[0]] + '~' + idx[ab[1]] + '~' + MODE_CODE[plan.modes[k]]);
    });
    var days = {}; ids.forEach(function (id) { days[id.slice(0, 10)] = 1; });
    var s = [];
    Object.keys(plan.shops || {}).forEach(function (kind) {
      var c = plan.shops[kind];
      if (!/^[a-z]+$/.test(kind) || !c) return;
      if (c === 'none') { s.push(kind + '~n'); return; }
      if (!days[c.date]) return;
      var slot = SLOT_CODE[c.slot];
      if (!slot) { var ab = c.slot.split('>'); if (idx[ab[0]] == null || idx[ab[1]] == null) return; slot = idx[ab[0]] + '_' + idx[ab[1]]; }
      s.push(kind + '~' + mmdd(c.date) + '~' + slot + '~' + c.booth);
    });
    var h = 'e=' + edition + '&p=' + p.join('.');
    if (o.length) h += '&o=' + o.join('.');
    if (s.length) h += '&s=' + s.join('.');
    var by = (plan.by || '').trim().slice(0, 30);
    if (by) h += '&by=' + encodeURIComponent(by);
    return h;
  }
  // -> null if the text isn't a plan link, else { edition, picks, modes, shops, by }
  // A link can be typed or damaged by hand, so every part is checked against what the app itself
  // writes; lookups use own properties only, so names like "constructor" or "__proto__" match nothing.
  var SHOP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;      // as the route editor names them: merch-1, merch-pavillon, arts-2
  var SHOP_KIND = /^(merch|arts|monde)$/;
  function decodePlan(hash) {
    var q = Object.create(null);
    String(hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
      var i = kv.indexOf('='); if (i > 0) q[kv.slice(0, i)] = kv.slice(i + 1);
    });
    if (!/^\d{4}$/.test(own(q, 'e') || '') || own(q, 'p') == null) return null;
    var e = q.e, picks = [];
    q.p.split('.').forEach(function (t) {
      var m = /^(\d\d)(\d\d)([a-z0-9-]+?)(\d{4})$/.exec(t);
      if (m) picks.push(e + '-' + m[1] + '-' + m[2] + '-' + m[3] + '-' + m[4]);
    });
    function pick(i) { return /^\d+$/.test(i || '') ? picks[+i] : undefined; }
    var modes = {};
    (own(q, 'o') || '').split('.').forEach(function (t) {
      var a = t.split('~'), mode = own(CODE_MODE, a[2]);
      if (a.length === 3 && pick(a[0]) && pick(a[1]) && mode) modes[pick(a[0]) + '>' + pick(a[1])] = mode;
    });
    var merch = {};
    (own(q, 'm') || '').split('.').forEach(function (t) {
      var a = t.split('~');
      if (!/^\d{4}$/.test(a[0] || '')) return;
      var date = e + '-' + a[0].slice(0, 2) + '-' + a[0].slice(2);
      if (a[1] === 'n') { merch[date] = 'none'; return; }
      if (a.length !== 3 || !SHOP_ID.test(a[2])) return;
      var slot = own(CODE_SLOT, a[1]);
      if (!slot) { var ij = a[1].split('_'); if (!pick(ij[0]) || !pick(ij[1])) return; slot = pick(ij[0]) + '>' + pick(ij[1]); }
      merch[date] = { slot: slot, booth: a[2] };
    });
    var shops = {};
    (own(q, 's') || '').split('.').forEach(function (t) {
      var a = t.split('~');
      if (!SHOP_KIND.test(a[0] || '')) return;
      if (a.length === 2 && a[1] === 'n') { shops[a[0]] = 'none'; return; }
      if (a.length !== 4 || !/^\d{4}$/.test(a[1]) || !SHOP_ID.test(a[3])) return;
      var slot = own(CODE_SLOT, a[2]);
      if (!slot) { var ij = a[2].split('_'); if (!pick(ij[0]) || !pick(ij[1])) return; slot = pick(ij[0]) + '>' + pick(ij[1]); }
      shops[a[0]] = { date: e + '-' + a[1].slice(0, 2) + '-' + a[1].slice(2), slot: slot, booth: a[3] };
    });
    if (own(q, 's') == null) shops = shopsFromMerch(merch);
    var by = '';
    try { by = decodeURIComponent(own(q, 'by') || '').trim().slice(0, 30); } catch (err) {}
    return { edition: e, picks: picks, modes: modes, shops: shops, by: by };
  }
  // Older saves and links kept one shopping stop per day ({ date: 'none' | { slot, booth } }); now each kind
  // of shop is planned once over the festival. The kind is the start of the shop's id (merch-1, arts-2…).
  function shopsFromMerch(merch) {
    var out = {};
    Object.keys(merch || {}).sort().forEach(function (date) {
      var c = own(merch, date);
      if (!c || c === 'none' || typeof c.booth !== 'string' || !SHOP_ID.test(c.booth)) return;
      var kind = c.booth.split('-')[0];
      if (!SHOP_KIND.test(kind)) return;
      if (!own(out, kind)) out[kind] = { date: date, slot: c.slot, booth: c.booth };
    });
    return out;
  }
  function loadShops() {
    var s = store.get('fil-shops', null);
    if (!s || typeof s !== 'object') return shopsFromMerch(store.get('fil-merch', {}));
    var out = {};
    Object.keys(s).forEach(function (k) {
      if (!SHOP_KIND.test(k)) return;
      var c = own(s, k);
      if (c === 'none') { out[k] = 'none'; return; }
      if (c && typeof c === 'object' && typeof c.booth === 'string' && SHOP_ID.test(c.booth) && typeof c.date === 'string' && typeof c.slot === 'string') {
        out[k] = { date: c.date, slot: c.slot, booth: c.booth };
      }
    });
    return out;
  }

  // ---------- load errors ----------
  // When the schedule or routes.js didn't load: patrons get a plain message in their language; the
  // technical detail and how to fix it go to the browser console for whoever runs the site.
  function loadError(detail) {
    if (window.console) console.error('Fest like the Best could not start: ' + detail + '. Run python build_feed.py ' +
      '(schedule) or python build_routes.py (routes.js), and open the site through python serve.py.');
    return window.I18N ? I18N.t('err_load') : 'The festival schedule could not be loaded. Please reload the page.';
  }

  var crowd = (R && R.crowd_factor_default) || 1.3;
  window.FIL = { esc: esc, toMin: toMin, store: store, embed: EMBED, stages: stages, stageById: stageById, stageColor: stageColor, stageInk: stageInk, walk: walk, crowd: crowd,
                 ready: ready, stamp: stamp, timeRange: timeRange, loadError: loadError,
                 plan: { encode: encodePlan, decode: decodePlan, loadShops: loadShops, shopsFromMerch: shopsFromMerch } };
})();
