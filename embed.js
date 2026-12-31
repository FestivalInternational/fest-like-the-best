// Fest Like The Best — where the planner saves things, and its embedded mode.
// Loaded first, in <head>, on every page (before i18n.js), so every other script saves through FILStore.
//
// Normally FILStore is this browser's own storage (localStorage, keys fil-*). The planner can also sit
// inside a page of the festival's website: embed/squarespace-code-block.html, pasted into a Squarespace
// Code Block, shows it in a frame. Browsers keep a framed page's storage apart from everything else, and
// Safari (every iPhone browser) throws it away when Safari closes, so in a frame the festival page keeps
// the patron's picks instead:
//   - the code block writes what it has saved into the frame's name:
//       'fil-embed:' + JSON { v: 1, origin: 'https://www.festivalinternational.org', page: '<page address>', store: { key: 'text' } }
//   - FILStore reads that copy. Each write updates it (the name stays with the frame while it moves between
//     the planner's pages) and is posted to the festival page, which saves it under 'fil-embed:' + key.
//   Embedded mode needs all three: this page in a frame, that name, and an origin in EMBED_ORIGINS that is
//   the real parent's (checked with location.ancestorOrigins where the browser has it; the posted writes
//   only ever go to that origin, so another site that frames the planner gets nothing).
// Print links in the frame open print.html in a new tab with the same copy after '#fil-embed=' (a "print
// copy": read from the address, changes kept in that tab's address only; see common.js).
//
//   window.FILStore   get(key, fallback) / set(key, value)   JSON, never throws
//                     raw(key) / setRaw(key, text) / remove(key)
//   window.FILEmbed   null on the planner's own site, else { origin, page, copy, resize, flow,
//                     printHash(), scrollTo(y, smooth), showModal(dlg) }: the festival page holding
//                     the planner; copy is true in a print copy; resize is true when the host resizes
//                     the frame to fit; flow is true on pages currently in seamless auto-height mode.
// <html> gets "fil-embed" in the frame ("fil-copy" in a print copy), plus "fil-embed-auto" when the
// host resizes the frame and "fil-embed-flow" while the page is in seamless auto-height mode (driven by
// <html data-embed-flow="all|<maxWidthPx>">; styles in brand.css and each page).
(function () {
  var MARK = 'fil-embed:', HASH = '#fil-embed=';
  // Sites allowed to hold the planner: the festival's own (www. or a language subdomain), its Squarespace
  // address (the site preview while editing) and this computer (tools/embed-test.html and the tests).
  var EMBED_ORIGINS = [
    /^https:\/\/([a-z0-9-]+\.)?festivalinternational\.org$/,
    /^https:\/\/[a-z0-9-]+\.squarespace\.com$/,
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/
  ];
  function allowed(origin) {
    return typeof origin === 'string' && EMBED_ORIGINS.some(function (re) { return re.test(origin); });
  }
  // A saved copy -> { origin, page, store, resize }, or null if it is not one to trust
  function readCopy(text) {
    try {
      var d = JSON.parse(text);
      if (!d || d.v !== 1 || !allowed(d.origin) || typeof d.page !== 'string' || d.page.indexOf(d.origin + '/') !== 0) return null;
      var store = {};
      if (d.store && typeof d.store === 'object') {
        Object.keys(d.store).forEach(function (k) { if (typeof d.store[k] === 'string') store[k] = d.store[k]; });
      }
      return { origin: d.origin, page: d.page, store: store, resize: !!d.resize };
    } catch (e) { return null; }
  }

  var framed = window.parent !== window;
  var host = null, copy = false;
  if (framed && typeof window.name === 'string' && window.name.indexOf(MARK) === 0) {
    host = readCopy(window.name.slice(MARK.length));
    var anc = location.ancestorOrigins;   // the real parent's origin (Chrome, Safari; not Firefox)
    if (host && anc && anc.length && anc[0] !== host.origin) host = null;
  } else if (!framed && location.hash.indexOf(HASH) === 0 && /\/print(?:\.html)?$/.test(location.pathname)) {
    try { host = readCopy(decodeURIComponent(location.hash.slice(HASH.length))); } catch (e) { host = null; }
    copy = !!host;
  }

  var raw, setRaw, remove;
  if (host) {
    var root = document.documentElement;
    var mem = host.store;
    var canResize = !copy && !!host.resize;
    var copyText = function (forPrint) {
      var out = { v: 1, origin: host.origin, page: host.page, store: mem };
      if (canResize && !forPrint) out.resize = 1;
      return JSON.stringify(out);
    };
    // Keep the copy with this frame (or, in a print copy, in this tab's address) and tell the festival page.
    var post = function (msg) { try { window.parent.postMessage(msg, host.origin); } catch (e) {} };
    var keep = function (msg) {
      if (copy) {
        try { history.replaceState(history.state, '', location.pathname + location.search + HASH + encodeURIComponent(copyText(true))); } catch (e) {}
        return;
      }
      try { window.name = MARK + copyText(false); } catch (e) {}
      post(msg);
    };
    raw = function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; };
    setRaw = function (k, v) { v = String(v); mem[k] = v; keep({ fil: 1, type: 'set', key: k, value: v }); };
    remove = function (k) { delete mem[k]; keep({ fil: 1, type: 'remove', key: k }); };

    // Seamless auto-height mode: <html data-embed-flow="all"> (Lineup) or "<maxWidthPx>" (mobile My Day / Stage Map).
    // Pages outside that width (desktop My Day / Stage Map) ask the host to fill the visible viewport instead.
    var flowSpec = canResize ? (root.getAttribute('data-embed-flow') || '') : '';
    var flowMq = /^\d+$/.test(flowSpec) && window.matchMedia ? window.matchMedia('(max-width: ' + flowSpec + 'px)') : null;
    function isFlow() { return canResize && (flowSpec === 'all' || !!(flowMq && flowMq.matches)); }

    var view = null, lastVh = 0, lastMode = null, lastHeight = 0, sizeRaf = 0, readySized = false;
    function syncSize() {
      sizeRaf = 0;
      if (!canResize) return;
      var flow = isFlow();
      root.classList.toggle('fil-embed-flow', flow);
      if (flow) {
        // Wait for initial data render (FIL.ready -> syncSize) before shrinking from the screen-sized default
        if (!readySized && window.SCHEDULE_DATA === undefined) return;
        if (!document.body) return;
        var h = Math.ceil(document.body.getBoundingClientRect().height) + 2;
        if (h < 100) return;
        if (lastMode !== 'auto' || Math.abs(lastHeight - h) >= 2) {
          lastMode = 'auto'; lastHeight = h;
          post({ fil: 1, type: 'size', mode: 'auto', height: h });
        }
      } else if (lastMode !== 'viewport') {
        lastMode = 'viewport'; lastHeight = 0;
        post({ fil: 1, type: 'size', mode: 'viewport' });
      }
    }
    function scheduleSize() { if (!sizeRaf) sizeRaf = requestAnimationFrame(syncSize); }

    root.classList.add(copy ? 'fil-copy' : 'fil-embed');
    if (canResize) {
      root.classList.add('fil-embed-auto');
      root.classList.toggle('fil-embed-flow', isFlow());
      var startSizing = function () {
        syncSize();
        post({ fil: 1, type: 'needView' });
        if (window.ResizeObserver && document.body) {
          new ResizeObserver(scheduleSize).observe(document.body);
        }
        window.addEventListener('load', syncSize);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncSize);
        setTimeout(function () { if (!readySized) { readySized = true; syncSize(); } }, 1500);
        if (flowMq) {
          var onMq = function () { lastMode = null; syncSize(); };
          if (flowMq.addEventListener) flowMq.addEventListener('change', onMq);
          else if (flowMq.addListener) flowMq.addListener(onMq);
        }
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startSizing, { once: true });
      else startSizing();
    }

    var openModal = null, needModalPos = false;
    function clearModalPos(dlg) {
      dlg.style.top = dlg.style.bottom = dlg.style.marginTop = dlg.style.marginBottom = dlg.style.maxHeight = '';
    }
    function positionModal(dlg) {
      if (!dlg || !dlg.open || !isFlow()) return;
      var v = view || { top: 0, height: Math.min(window.innerHeight || 720, 800), vh: window.innerHeight || 720, frameH: 0 };
      var isSheet = dlg.classList.contains('artist-sheet') && window.innerWidth <= 600;
      var maxH = isSheet ? Math.min(Math.round(v.height * 0.92), Math.max(240, v.height - 16))
                         : Math.min(900, Math.max(240, v.height - 28));
      dlg.style.maxHeight = maxH + 'px';
      dlg.style.bottom = 'auto';
      dlg.style.marginTop = '0';
      dlg.style.marginBottom = '0';
      var h = dlg.offsetHeight || 300;
      var fh = Math.max(document.body ? document.body.offsetHeight : 0, window.innerHeight || 0);
      var y = isSheet ? v.top + v.height - h : v.top + Math.round((v.height - h) / 2);
      y = Math.max(8, Math.min(y, Math.max(8, fh - h - (isSheet ? 0 : 8))));
      dlg.style.top = y + 'px';
    }

    var embedApi = {
      origin: host.origin, page: host.page, copy: copy, resize: canResize,
      printHash: function () { return HASH + encodeURIComponent(copyText(true)); },
      syncSize: function () { readySized = true; syncSize(); },
      scrollTo: function (y, smooth) {
        if (!isFlow()) return false;
        post({ fil: 1, type: 'scroll', y: Math.max(0, Math.round(y || 0)), smooth: !!smooth });
        return true;
      },
      // Open a modal <dialog> inside the parent page's visible viewport slice when in tall auto-height mode.
      showModal: function (dlg) {
        if (!dlg) return;
        clearModalPos(dlg);
        if (!dlg.showModal) { dlg.setAttribute('open', ''); return; }
        if (!isFlow()) { dlg.showModal(); return; }
        var v = view || { top: 0, height: Math.min(window.innerHeight || 720, 800), vh: window.innerHeight || 720, frameH: 0 };
        dlg.style.top = (v.top + 14) + 'px';
        dlg.style.bottom = 'auto';
        dlg.style.marginTop = '0';
        dlg.style.marginBottom = '0';
        dlg.showModal();
        openModal = dlg;
        needModalPos = true;
        positionModal(dlg);
        post({ fil: 1, type: 'needView' });
        dlg.addEventListener('close', function () {
          if (openModal === dlg) { openModal = null; needModalPos = false; }
          clearModalPos(dlg);
        }, { once: true });
      }
    };
    Object.defineProperty(embedApi, 'flow', { get: isFlow, enumerable: true });
    window.FILEmbed = embedApi;

    // Messages from the festival page: Weglot language switch and visible viewport slice.
    if (!copy) window.addEventListener('message', function (e) {
      var m = e.data;
      if (e.origin !== host.origin || e.source !== window.parent || !m || m.fil !== 1) return;
      if (m.type === 'lang') {
        if (typeof m.lang !== 'string' || !/^[a-z]{2}$/.test(m.lang) || m.lang === raw('fil-lang')) return;
        setRaw('fil-lang', m.lang);
        var u = new URL(location.href); u.searchParams.delete('lang');
        location.replace(u.toString());
      } else if (canResize && m.type === 'view' && typeof m.top === 'number' && typeof m.height === 'number' &&
                 isFinite(m.top) && isFinite(m.height)) {
        view = {
          top: Math.max(0, m.top),
          height: Math.max(200, m.height),
          vh: typeof m.vh === 'number' && isFinite(m.vh) && m.vh > 0 ? m.vh : m.height,
          frameH: typeof m.frameH === 'number' && isFinite(m.frameH) && m.frameH > 0 ? m.frameH : 0
        };
        if (view.vh !== lastVh) {
          lastVh = view.vh;
          root.style.setProperty('--fltb-vh', view.vh + 'px');
        }
        if (openModal && openModal.open && needModalPos) {
          needModalPos = false;
          positionModal(openModal);
        }
      }
    });
  } else {
    raw = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
    setRaw = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
    remove = function (k) { try { localStorage.removeItem(k); } catch (e) {} };
    window.FILEmbed = null;
  }

  window.FILStore = {
    raw: raw, setRaw: setRaw, remove: remove,
    get: function (k, d) { var v = raw(k); if (v === null) return d; try { return JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { setRaw(k, JSON.stringify(v)); }
  };

  // Apply saved display preferences before first paint (zero flash across standalone, embed, and ?app=1).
  if (raw('fil-cb') === '1') document.documentElement.dataset.cb = '1';
  if (raw('fil-text') === 'lg') document.documentElement.dataset.text = 'lg';

  // Mobile app / in-app WebView detection (Grandstand InAppBrowser on Android/iOS, ?app=1, or social in-app browsers):
  // - window.FILWebView: true in any in-app WebView (so print.html avoids <a href="blob:..." download>, which
  //   triggers "This link type is not supported" in Grandstand's InAppBrowser).
  // - window.FILApp + <html class="fil-app">: true for ?app=1 or native app WebViews (Android "; wv)" / iOS
  //   WKWebView, excluding social apps), collapsing the duplicate festival logo row on phones.
  var ua = navigator.userAgent || '';
  var social = /FBAN|FBAV|Instagram|Line\//i.test(ua);
  var androidWv = /;\s*wv\)/i.test(ua);
  var iosWv = /(iPhone|iPad|iPod)/i.test(ua) && !/Safari\//i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  var paramApp = /[?&]app=1\b/.test(location.search);
  var paramOff = /[?&]app=0\b/.test(location.search);
  var storedApp = false;
  try {
    if (paramApp) sessionStorage.setItem('fil-app', '1');
    else if (paramOff) sessionStorage.removeItem('fil-app');
    storedApp = sessionStorage.getItem('fil-app') === '1';
  } catch (e) {}
  var inApp = !paramOff && (paramApp || storedApp || (!social && (androidWv || iosWv)));
  window.FILApp = inApp;
  window.FILWebView = inApp || social;
  if (inApp) document.documentElement.classList.add('fil-app');

  // Start fetching schedule (and poster routes on map/print pages) right here in <head> so JSON
  // downloads in parallel with the remaining scripts instead of waiting until FIL.ready() at the end
  // of <body>. common.js consumes window.__filPreload if present; i18n.js consumes window.__filLocalePreload.
  if (typeof fetch === 'function' && !/\/tools\//.test(location.pathname)) {
    var preview = /[?&]preview=1\b/.test(location.search);
    var schedUrl = (preview ? 'data/preview/' : 'data/') + 'schedule.json';
    var schedReq = fetch(schedUrl);
    schedReq.catch(function () {});
    var preload = { scheduleUrl: schedUrl, schedule: schedReq };
    if (document.documentElement.hasAttribute('data-preload-routes')) {
      var routesUrl = 'assets/poster-routes.json';
      var routesReq = fetch(routesUrl);
      routesReq.catch(function () {});
      preload.routesUrl = routesUrl;
      preload.routes = routesReq;
    }
    window.__filPreload = preload;

    var NON_EN_LANGS = { fr: 1, es: 1, vi: 1, pt: 1, de: 1, ht: 1 };
    var urlLang = new URLSearchParams(location.search).get('lang');
    var activeLang = Object.prototype.hasOwnProperty.call(NON_EN_LANGS, urlLang)
      ? urlLang
      : (urlLang === 'en' ? 'en' : raw('fil-lang'));
    if (Object.prototype.hasOwnProperty.call(NON_EN_LANGS, activeLang)) {
      var localeUrl = 'i18n/' + activeLang + '.json';
      var localeReq = fetch(localeUrl);
      localeReq.catch(function () {});
      window.__filLocalePreload = { lang: activeLang, url: localeUrl, req: localeReq };
    }
  }
})();
