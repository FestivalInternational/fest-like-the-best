// Fest like the Best — where the planner saves things, and its embedded mode.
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
//   window.FILEmbed   null on the planner's own site, else { origin, page, copy, printHash() }: the festival
//                     page holding the planner; copy is true in a print copy; printHash() is the
//                     '#fil-embed=…' that opens a print copy of what is saved now.
// <html> gets the class "fil-embed" in the frame and "fil-copy" in a print copy (styles in brand.css).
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
  // A saved copy -> { origin, page, store }, or null if it is not one to trust
  function readCopy(text) {
    try {
      var d = JSON.parse(text);
      if (!d || d.v !== 1 || !allowed(d.origin) || typeof d.page !== 'string' || d.page.indexOf(d.origin + '/') !== 0) return null;
      var store = {};
      if (d.store && typeof d.store === 'object') {
        Object.keys(d.store).forEach(function (k) { if (typeof d.store[k] === 'string') store[k] = d.store[k]; });
      }
      return { origin: d.origin, page: d.page, store: store };
    } catch (e) { return null; }
  }

  var framed = window.parent !== window;
  var host = null, copy = false;
  if (framed && typeof window.name === 'string' && window.name.indexOf(MARK) === 0) {
    host = readCopy(window.name.slice(MARK.length));
    var anc = location.ancestorOrigins;   // the real parent's origin (Chrome, Safari; not Firefox)
    if (host && anc && anc.length && anc[0] !== host.origin) host = null;
  } else if (!framed && location.hash.indexOf(HASH) === 0 && /\/print\.html$/.test(location.pathname)) {
    try { host = readCopy(decodeURIComponent(location.hash.slice(HASH.length))); } catch (e) { host = null; }
    copy = !!host;
  }

  var raw, setRaw, remove;
  if (host) {
    var mem = host.store;
    var copyText = function () { return JSON.stringify({ v: 1, origin: host.origin, page: host.page, store: mem }); };
    // Keep the copy with this frame (or, in a print copy, in this tab's address) and tell the festival page.
    var keep = function (msg) {
      if (copy) {
        try { history.replaceState(history.state, '', location.pathname + location.search + HASH + encodeURIComponent(copyText())); } catch (e) {}
        return;
      }
      try { window.name = MARK + copyText(); } catch (e) {}
      try { window.parent.postMessage(msg, host.origin); } catch (e) {}
    };
    raw = function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; };
    setRaw = function (k, v) { v = String(v); mem[k] = v; keep({ fil: 1, type: 'set', key: k, value: v }); };
    remove = function (k) { delete mem[k]; keep({ fil: 1, type: 'remove', key: k }); };
    window.FILEmbed = {
      origin: host.origin, page: host.page, copy: copy,
      printHash: function () { return HASH + encodeURIComponent(copyText()); }
    };
    document.documentElement.classList.add(copy ? 'fil-copy' : 'fil-embed');

    // The festival page switched language (Weglot): show the planner in it too.
    if (!copy) window.addEventListener('message', function (e) {
      var m = e.data;
      if (e.origin !== host.origin || e.source !== window.parent || !m || m.fil !== 1 || m.type !== 'lang') return;
      if (typeof m.lang !== 'string' || !/^[a-z]{2}$/.test(m.lang) || m.lang === raw('fil-lang')) return;
      setRaw('fil-lang', m.lang);
      var u = new URL(location.href); u.searchParams.delete('lang');
      location.replace(u.toString());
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
})();
