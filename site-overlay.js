// The festival map (used by planner.html and itinerary.html).
// Needs: Leaflet, i18n.js and overlay.js (window.OVERLAY_CONFIG) loaded first, and
// window.POSTER_ROUTES (assets/poster-routes.json, loaded by FIL.ready in common.js).
//
// The map IS the festival's illustrated site map (assets/sitemap.svg), shown upright as printed,
// with pan and zoom. There are no street tiles. Pins and routes are placed in poster coordinates
// (points on the 774 x 603 page): Leaflet's "simple" coordinate system with lat = -y, lng = x.
//
//   var sm = SiteMap.create('map', { layersBox, status });
//   sm.map                      the Leaflet map
//   sm.pt(stageId)              LatLng of a stage's pin
//   sm.shape(a, b)              { lines: [[LatLng…]], hops: [[LatLng, LatLng]…], all: [LatLng…] }
//                               lines = route along the drawn streets (solid), hops = pin <-> street (dotted)
//   SiteMap.join(s1, s2)        one shape from two (a merch detour)
//   sm.shape(a, b, points)      the same, along given points instead of the main route (an alternate)
//   sm.alternates(a, b)         the route's alternates (assets/poster-routes.json "alts"), oriented a -> b:
//                               [{ label, days, from, to, tip, points, metres }]
//   sm.variant(a, b, date, min) the alternate whose days and times cover that moment, or null
//   sm.tip(a, b)                the route's tip for patrons, or ''
//   SiteMap.whenText(alt)       "Fri, Sat, Sun · 8 PM–close" in the current language
//   sm.draw(shape, group, opts) draws a shape into a layer group; returns a FeatureGroup of the solid
//                               lines (for highlighting / fitting). Zoomed in, the lines leave a gap where
//                               they run along a street name printed on the map (poster-routes.json "labels").
(function () {
  var style = document.createElement('style');
  style.textContent =
    '.site-map{background:#162061}' +
    '.map-layers{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:8px}' +
    '.map-layers label{display:inline-flex;align-items:center;gap:5px;font-size:.82rem;color:var(--ink,#1c1b22);cursor:pointer;text-transform:none;letter-spacing:0;margin:0}' +
    '.map-layers input{accent-color:var(--fil-purple,#542e91);width:15px;height:15px;margin:0}' +
    '.shop-pin{display:inline-block;transform:translate(-50%,-50%);background:#f26631;color:#fff;border:2px solid #fff;border-radius:6px;' +
    'padding:1px 6px;font:700 10px system-ui,sans-serif;letter-spacing:.05em;box-shadow:0 2px 5px rgba(0,0,0,.3);white-space:nowrap}' +
    '.shop-pin.arts{background:#c2187a}.shop-pin.monde{background:#11867a}.shop-pin.off{opacity:.55}';
  document.head.appendChild(style);

  var LAYERS = ['streets', 'zones', 'features', 'labels', 'legend', 'logo'];
  var DEFAULT_LAYERS = { streets: true, zones: true, features: true, labels: true, legend: false, logo: false };

  function msg(key, vars) { return window.I18N ? I18N.t(key, vars) : key; }
  function recallJSON(k, d) { return FILStore.get(k, d); }   // embed.js
  function store(k, v) { FILStore.set(k, v); }

  function create(el, ui) {
    ui = ui || {};
    var OC = window.OVERLAY_CONFIG, PR = window.POSTER_ROUTES || { routes: {}, entrances: {} };
    var W = OC.width, H = OC.height;
    function ll(p) { return L.latLng(-p[1], p[0]); }        // poster point [x, y] -> LatLng
    var bounds = L.latLngBounds([[-H, 0], [0, W]]);

    var map = L.map(el, { crs: L.CRS.Simple, zoomSnap: 0.25, zoomDelta: 0.5, minZoom: -3, maxZoom: 3,
                          attributionControl: false, maxBounds: bounds.pad(0.25), maxBoundsViscosity: 0.9 });
    map.getContainer().classList.add('site-map');
    map.createPane('sitemap');
    map.getPane('sitemap').style.zIndex = 350;              // below icons (355), routes (400) and pins (600)
    map.getPane('sitemap').style.pointerEvents = 'none';
    map.createPane('sitemap-icons');
    map.getPane('sitemap-icons').style.zIndex = 355;        // filterable vector icons above the WebP base
    map.getPane('sitemap-icons').style.pointerEvents = 'none';
    var zoomOffset = typeof ui.zoomOffset === 'number' ? ui.zoomOffset : 0;
    function fitAll() {
      map.setMinZoom(-3);
      map.fitBounds(bounds, { padding: [8, 8], animate: false });
      var fitZoom = map.getZoom();
      if (zoomOffset) map.setView(bounds.getCenter(), Math.max(-3, fitZoom + zoomOffset), { animate: false });
      map.setMinZoom(Math.min(fitZoom, map.getZoom()) - 0.5);
    }
    fitAll();
    // Keep Leaflet's viewport in sync if CSS changes the map's height (e.g. embedded mobile --fltb-vh), without re-zooming.
    if (window.ResizeObserver) {
      var box = map.getContainer(), lastW = box.offsetWidth, lastH = box.offsetHeight;
      new ResizeObserver(function () {
        var w = box.offsetWidth, h = box.offsetHeight;
        if (w > 0 && h > 0 && (w !== lastW || h !== lastH)) {
          var wasEmpty = !(lastW > 0 && lastH > 0);
          lastW = w; lastH = h;
          map.invalidateSize({ pan: false });
          if (wasEmpty) fitAll();
        }
      }).observe(box);
    }

    // ---------- the illustration ----------
    // Patrons get the lightweight WebP base map plus a separate vector icons overlay (g.icon[data-kind],
    // ready for filtering by type). Tools or pages with layer checkboxes keep the full vector SVG,
    // which is also the fallback if the WebP fails to load.
    var svgEl = null, iconsSvgEl = null;
    // Layer choices only apply where the page offers the toggles (none do now), so a layer someone hid
    // earlier can't stay hidden with no way to bring it back.
    var layersOn = (ui.layersBox && recallJSON('fil-maplayers', null)) || DEFAULT_LAYERS;
    function applyLayers() {
      if (!svgEl) return;
      LAYERS.forEach(function (name) {
        var g = svgEl.querySelector('#layer-' + name);
        if (g) g.style.display = layersOn[name] === false ? 'none' : '';
      });
    }
    function filterIcons(allowedKinds) {
      var root = iconsSvgEl || svgEl;
      if (!root) return;
      var allow = allowedKinds ? Object.create(null) : null;
      if (allow) allowedKinds.forEach(function (k) { allow[k] = true; });
      root.querySelectorAll('g.icon[data-kind]').forEach(function (g) {
        g.style.display = (!allow || allow[g.getAttribute('data-kind')]) ? '' : 'none';
      });
    }
    function loadVectorSvg() {
      fetch(OC.svg).then(function (r) {
        if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
        return r.text();
      }).then(function (text) {
        var doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        if (!doc.documentElement || doc.documentElement.nodeName.toLowerCase() !== 'svg') throw new Error('not an SVG');
        svgEl = document.importNode(doc.documentElement, true);
        svgEl.setAttribute('preserveAspectRatio', 'none');
        L.svgOverlay(svgEl, bounds, { pane: 'sitemap', interactive: false }).addTo(map);
        applyLayers();
        if (ui.status) ui.status.textContent = msg('overlay_note');
      }).catch(function (err) {
        if (ui.status) ui.status.textContent = msg('overlay_fail', { err: err && err.message || err });
      });
    }
    if (ui.status) ui.status.textContent = msg('overlay_loading');
    if (!ui.layersBox && OC.mapImage) {
      var imgOverlay = L.imageOverlay(OC.mapImage, bounds, { pane: 'sitemap', interactive: false });
      imgOverlay.on('load', function () { if (ui.status) ui.status.textContent = msg('overlay_note'); });
      imgOverlay.on('error', function () { map.removeLayer(imgOverlay); loadVectorSvg(); });
      imgOverlay.addTo(map);
      if (OC.mapIcons) {
        fetch(OC.mapIcons).then(function (r) { return r.ok ? r.text() : null; }).then(function (text) {
          if (!text) return;
          var doc = new DOMParser().parseFromString(text, 'image/svg+xml');
          if (!doc.documentElement || doc.documentElement.nodeName.toLowerCase() !== 'svg') return;
          iconsSvgEl = document.importNode(doc.documentElement, true);
          iconsSvgEl.setAttribute('preserveAspectRatio', 'none');
          L.svgOverlay(iconsSvgEl, bounds, { pane: 'sitemap-icons', interactive: false }).addTo(map);
        }).catch(function () {});
      }
    } else {
      loadVectorSvg();
    }

    if (ui.layersBox) {
      ui.layersBox.classList.add('map-layers');
      LAYERS.forEach(function (name) {
        var l = document.createElement('label'), cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = layersOn[name] !== false; cb.dataset.layer = name;
        cb.addEventListener('change', function () { layersOn[name] = cb.checked; store('fil-maplayers', layersOn); applyLayers(); });
        l.appendChild(cb); l.appendChild(document.createTextNode(msg('layer_' + name)));
        ui.layersBox.appendChild(l);
      });
    }

    // ---------- pins and routes ----------
    // Pins placed in the route editor (poster-routes.json) win over the defaults in overlay.js.
    function pinPoint(id) {
      if (PR.pins && PR.pins[id]) return PR.pins[id];
      var f = OC.stages[id] || [0.5, 0.5]; return [f[0] * W, f[1] * H];
    }
    function pt(id) { return ll(pinPoint(id)); }
    // A route runs between the two stages' entrances (a stage can have several; the route file already
    // picked the pair with the shortest walk). The dotted hops join each pin to the route's ends.
    function shape(a, b, points) {
      if (a === b) return { lines: [], hops: [], all: [] };
      var pts = points || (PR.routes && PR.routes[a + '|' + b]), rev = false;
      if (!pts) { pts = PR.routes && PR.routes[b + '|' + a]; rev = !!pts; }
      if (pts) pts = rev ? pts.slice().reverse() : pts;
      else pts = [pinPoint(a), pinPoint(b)];                  // no traced route yet: straight line
      var line = pts.map(ll);
      var hops = [[pt(a), line[0]], [line[line.length - 1], pt(b)]].filter(function (h) { return h[0].distanceTo(h[1]) > 1; });
      return { lines: [line], hops: hops, all: [pt(a)].concat(line, [pt(b)]) };
    }

    // ---------- street names stay readable ----------
    // Routes run down the middle of the streets, where the poster prints the street names. Where a line runs
    // along a name (PR.labels, found by the route editor) it stops before the name and starts again after it,
    // once the map is zoomed in far enough to read the names (NAME_ZOOM screen px per poster point).
    var NAMES = (PR.labels || []).filter(function (l) { return l.at && l.dir && l.half; });
    var NAME_ZOOM = 0.9, ALONG = 0.85;            // ALONG: |cos| of the angle between line and name (about 30 degrees)
    function nameGap(a, b, l, pad) {              // [t0, t1] of segment a-b (poster points) over name l, or null
      var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), u = l.dir;
      if (len < 1e-6 || Math.abs((dx * u[0] + dy * u[1]) / len) < ALONG) return null;   // crossing the street, not along it
      function frame(p) { var x = p[0] - l.at[0], y = p[1] - l.at[1]; return [x * u[0] + y * u[1], -x * u[1] + y * u[0]]; }
      var p = frame(a), q = frame(b), t0 = 0, t1 = 1, lim = [l.half[0] + pad, l.half[1] + pad];
      for (var k = 0; k < 2; k++) {               // Liang-Barsky against the name's box, padded by half the line
        var d = q[k] - p[k];
        if (Math.abs(d) < 1e-9) { if (Math.abs(p[k]) > lim[k]) return null; continue; }
        var ta = (-lim[k] - p[k]) / d, tb = (lim[k] - p[k]) / d;
        t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
        if (t0 >= t1) return null;
      }
      return [t0, t1];
    }
    // A line (LatLngs) as the pieces left between the street names, for a line strokePx wide on screen.
    function aroundNames(line, strokePx) {
      var scale = map.getZoomScale(map.getZoom(), 0);   // screen px per poster point
      if (!NAMES.length || scale < NAME_ZOOM || line.length < 2) return [line];
      var pad = (strokePx / 2 + 2) / scale, pts = line.map(function (q) { return [q.lng, -q.lat]; });
      var out = [], cur = [pts[0]];
      function at(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1], b = pts[i];
        var gaps = [];                            // the stretches of a-b over names, merged where they overlap
        NAMES.map(function (l) { return nameGap(a, b, l, pad); }).filter(Boolean).sort(function (x, y) { return x[0] - y[0]; })
          .forEach(function (g) { var last = gaps[gaps.length - 1]; if (last && g[0] <= last[1]) last[1] = Math.max(last[1], g[1]); else gaps.push(g.slice()); });
        gaps.forEach(function (g) {
          if (cur.length) { cur.push(at(a, b, g[0])); out.push(cur); }
          cur = g[1] < 1 ? [at(a, b, g[1])] : [];
        });
        if (cur.length) cur.push(b); else if (i < pts.length - 1) cur = [b];
      }
      if (cur.length) out.push(cur);
      // Drop specks shorter than the line is wide (left between two names, or at a name's very end).
      out = out.filter(function (piece) {
        var L = 0; for (var j = 1; j < piece.length; j++) L += Math.hypot(piece[j][0] - piece[j - 1][0], piece[j][1] - piece[j - 1][1]);
        return L * scale > strokePx;
      });
      return out.length ? out.map(function (piece) { return piece.map(ll); }) : [line];   // all name: keep it whole
    }

    // ---------- transit-map parallel lanes & directional arrowheads ----------
    // When multiple routes are drawn into the same layer group (e.g. a multi-leg day on My Day, or a
    // main route + alternate on Stage Map), shared street segments are offset laterally into parallel
    // lanes (whether traversed in the same or opposite direction) so lines never bury each other.
    // Crisp directional arrowheads follow the offset lane geometry from origin -> destination.
    var SAMPLE_STEP = 6;       // poster points between resampled lane points
    var OVERLAP_DIST = 6;      // max poster-point distance to count two parallel segments as shared
    var PARALLEL_COS = 0.85;   // |cos(angle)| threshold (~31 deg) so street crossings don't trigger lanes
    var groupTracks = Object.create(null);

    function toPoster(line) {
      return line.map(function (q) { return [q.lng, -q.lat]; });
    }
    function polyLen(pts) {
      var L = 0;
      for (var i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      return L;
    }
    function cleanRawPts(pts) {
      if (pts.length < 3) return pts.slice();
      var out = [pts[0]];
      for (var i = 1; i < pts.length - 1; i++) {
        var prev = out[out.length - 1], cur = pts[i], next = pts[i + 1];
        var dx1 = cur[0] - prev[0], dy1 = cur[1] - prev[1], d1 = Math.hypot(dx1, dy1);
        var dx2 = next[0] - cur[0], dy2 = next[1] - cur[1], d2 = Math.hypot(dx2, dy2);
        if (d1 < 1e-4) continue;
        // Drop tiny route-editor backtracks/jitter (e.g. 1-3pt micro-kinks) that otherwise skew tangents and arrows.
        if ((d1 < 4 || d2 < 4) && d2 > 1e-4 && (dx1 * dx2 + dy1 * dy2) / (d1 * d2) < -0.2) continue;
        out.push(cur);
      }
      out.push(pts[pts.length - 1]);
      return out;
    }
    function resampleLine(pts, step) {
      if (pts.length < 2) return pts.slice();
      var out = [pts[0]];
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1], b = pts[i];
        var d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (d < 1e-4) continue;
        var n = Math.max(1, Math.round(d / step));
        for (var k = 1; k <= n; k++) {
          var t = k / n;
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
      return out;
    }
    function segDir(a, b) {
      var dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
      return d > 1e-6 ? [dx / d, dy / d] : null;
    }
    function frameAt(pts, i) {
      var tIn = i > 0 ? segDir(pts[i - 1], pts[i]) : null;
      var tOut = i + 1 < pts.length ? segDir(pts[i], pts[i + 1]) : null;
      if (!tIn && !tOut) return { tIn: [1, 0], tOut: [1, 0], tan: [1, 0], left: [0, -1], isCorner: false };
      if (!tIn) tIn = tOut;
      if (!tOut) tOut = tIn;
      var tx = tIn[0] + tOut[0], ty = tIn[1] + tOut[1], td = Math.hypot(tx, ty);
      var tan = td > 1e-4 ? [tx / td, ty / td] : tOut;
      var dot = tIn[0] * tOut[0] + tIn[1] * tOut[1];
      // Continuous left-hand normal in poster coords (+x right, +y down), mitered cleanly around corners.
      var lIn = [tIn[1], -tIn[0]], lOut = [tOut[1], -tOut[0]];
      var bx = lIn[0] + lOut[0], by = lIn[1] + lOut[1], bLen = Math.hypot(bx, by);
      var left;
      if (bLen > 1e-4) {
        var nx = bx / bLen, ny = by / bLen;
        var cosHalf = lIn[0] * nx + lIn[1] * ny;
        var miter = Math.min(1.5, 1 / Math.max(cosHalf, 0.5));
        left = [nx * miter, ny * miter];
      } else {
        left = lIn;
      }
      return { tIn: tIn, tOut: tOut, tan: tan, left: left, isCorner: dot < 0.92 };
    }
    function buildSegs(pts) {
      var segs = [];
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
        if (len < 1e-4) continue;
        segs.push({ ax: a[0], ay: a[1], dx: dx, dy: dy, len2: len * len, ux: dx / len, uy: dy / len,
                    minX: Math.min(a[0], b[0]) - OVERLAP_DIST, maxX: Math.max(a[0], b[0]) + OVERLAP_DIST,
                    minY: Math.min(a[1], b[1]) - OVERLAP_DIST, maxY: Math.max(a[1], b[1]) + OVERLAP_DIST });
      }
      return segs;
    }
    // Returns +1 if a nearby parallel segment runs in the same direction, -1 if opposite, 0 if none.
    function matchDir(px, py, ux, uy, segs) {
      var bestD2 = OVERLAP_DIST * OVERLAP_DIST + 1e-6, bestSign = 0;
      for (var i = 0; i < segs.length; i++) {
        var s = segs[i];
        if (px < s.minX || px > s.maxX || py < s.minY || py > s.maxY) continue;
        var dot = ux * s.ux + uy * s.uy;
        if (Math.abs(dot) < PARALLEL_COS) continue;
        var t = ((px - s.ax) * s.dx + (py - s.ay) * s.dy) / s.len2;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        var ex = px - (s.ax + s.dx * t), ey = py - (s.ay + s.dy * t);
        var d2 = ex * ex + ey * ey;
        if (d2 <= bestD2) {
          bestD2 = d2;
          bestSign = dot >= 0 ? 1 : -1;
        }
      }
      return bestSign;
    }
    function matchPeer(px, py, fr, segs) {
      if (!fr.isCorner) return matchDir(px, py, fr.tan[0], fr.tan[1], segs);
      var dIn = matchDir(px, py, fr.tIn[0], fr.tIn[1], segs);
      var dOut = matchDir(px, py, fr.tOut[0], fr.tOut[1], segs);
      if (dIn !== 0 && dIn === dOut) return dIn;
      return matchDir(px, py, fr.tan[0], fr.tan[1], segs);
    }
    function computeOffsetLines(tracks, scale) {
      var n = tracks.length;
      if (n <= 1) return tracks.map(function (tr) { return tr.line; });
      // Target ~6.5 screen px center-to-center between adjacent lanes (capped in poster pts when far zoomed out).
      var maxW = 5;
      for (var i = 0; i < n; i++) if (tracks[i].weight > maxW) maxW = tracks[i].weight;
      var lanePitch = Math.min((maxW + 1.5) / Math.max(scale, 0.25), 11);
      var out = [];
      for (var ti = 0; ti < n; ti++) {
        var tr = tracks[ti], pts = tr.sampled, m = pts.length;
        if (m < 2) { out.push(tr.line); continue; }
        var disp = new Array(m), peerKeys = new Array(m), corners = new Array(m), anyOverlap = false;
        for (var k = 0; k < m; k++) {
          var p = pts[k], fr = frameAt(pts, k);
          corners[k] = fr.isCorner;
          var peers = [ti], signs = Object.create(null);
          signs[ti] = 1;
          for (var tj = 0; tj < n; tj++) {
            if (tj === ti) continue;
            var dirSign = matchPeer(p[0], p[1], fr, tracks[tj].segs);
            if (dirSign !== 0) {
              peers.push(tj);
              signs[tj] = dirSign;
            }
          }
          if (peers.length > 1) {
            anyOverlap = true;
            peers.sort(function (a, b) { return a - b; });
            peerKeys[k] = peers.join(',');
            // Orient all tracks in the peer set to the reference track's continuous left-hand normal so
            // parallel lanes never flip sides around corners (whether same-direction or opposite-direction).
            var ref = peers[0];
            var refSign = signs[ref] || 1;
            var slot = peers.indexOf(ti) - (peers.length - 1) / 2;
            var offset = slot * refSign * lanePitch;
            disp[k] = [fr.left[0] * offset, fr.left[1] * offset];
          } else {
            peerKeys[k] = '';
            disp[k] = [0, 0];
          }
        }
        if (!anyOverlap) { out.push(tr.line); continue; }
        // Taper endpoints smoothly to the stage entrance so dotted hops stay anchored cleanly.
        disp[0] = [0, 0];
        disp[m - 1] = [0, 0];
        // Smooth displacement vectors for clean lane merges while preserving crisp mitered shared corners.
        for (var pass = 0; pass < 2; pass++) {
          var next = new Array(m);
          next[0] = [0, 0];
          next[m - 1] = [0, 0];
          for (var s = 1; s < m - 1; s++) {
            if (corners[s] && peerKeys[s] && peerKeys[s] === peerKeys[s - 1] && peerKeys[s] === peerKeys[s + 1]) {
              next[s] = disp[s];
            } else {
              next[s] = [
                0.25 * disp[s - 1][0] + 0.5 * disp[s][0] + 0.25 * disp[s + 1][0],
                0.25 * disp[s - 1][1] + 0.5 * disp[s][1] + 0.25 * disp[s + 1][1]
              ];
            }
          }
          disp = next;
        }
        // Shift vertices and guard against inner-corner backtrack loops when 3+ lanes share a tight corner.
        var shiftedPts = [];
        for (var q = 0; q < m; q++) {
          var sp = [pts[q][0] + disp[q][0], pts[q][1] + disp[q][1]];
          if (shiftedPts.length > 0 && q > 0 && q < m - 1) {
            var prevSp = shiftedPts[shiftedPts.length - 1];
            var rdx = pts[q][0] - pts[q - 1][0], rdy = pts[q][1] - pts[q - 1][1];
            var sdx = sp[0] - prevSp[0], sdy = sp[1] - prevSp[1];
            if (rdx * sdx + rdy * sdy < -1e-2) {
              // Replace previous inner-corner overshoot with the mitered vertex instead of looping back.
              shiftedPts[shiftedPts.length - 1] = sp;
              continue;
            }
          }
          shiftedPts.push(sp);
        }
        out.push(shiftedPts.map(ll));
      }
      return out;
    }

    // Build crisp directional chevron darts along straight stretches of the visible route pieces
    // (pointing origin -> destination, kept clear of sharp corners and lane-taper bends).
    function buildArrowPolys(parts, scale, weight, trackIdx) {
      if (!parts || !parts.length) return [];
      var pieces = parts.map(toPoster);
      var totalLen = 0, longestIdx = 0, longestLen = 0;
      var lens = pieces.map(function (pc, idx) {
        var L = polyLen(pc);
        totalLen += L;
        if (L > longestLen) { longestLen = L; longestIdx = idx; }
        return L;
      });
      if (totalLen < 10) return [];

      var spacing = Math.max(76, 56 / Math.max(scale, 0.25));
      var endMargin = Math.max(18, 15 / Math.max(scale, 0.25));
      var cornerMargin = Math.max(13, 10 / Math.max(scale, 0.35));
      var chordWin = Math.max(5, 4 / Math.max(scale, 0.35));
      var sz = (weight && weight < 4.5 ? 0.85 : 1) / Math.max(scale, 0.42);
      var tip = 4.6 * sz, back = 3.5 * sz, notch = 1.4 * sz, halfW = 3.2 * sz;

      function analyzePiece(pc) {
        var cum = [0], corners = [];
        for (var i = 1; i < pc.length; i++) {
          cum.push(cum[i - 1] + Math.hypot(pc[i][0] - pc[i - 1][0], pc[i][1] - pc[i - 1][1]));
        }
        for (var j = 1; j < pc.length - 1; j++) {
          var u1 = segDir(pc[j - 1], pc[j]), u2 = segDir(pc[j], pc[j + 1]);
          if (u1 && u2 && (u1[0] * u2[0] + u1[1] * u2[1]) < 0.94) corners.push(cum[j]);
        }
        return { pc: pc, cum: cum, len: cum[cum.length - 1], corners: corners };
      }
      function posAt(info, target) {
        var pc = info.pc, cum = info.cum;
        if (target <= 0) return pc[0];
        if (target >= info.len) return pc[pc.length - 1];
        for (var i = 1; i < pc.length; i++) {
          if (cum[i] >= target) {
            var segLen = cum[i] - cum[i - 1];
            var t = segLen > 1e-6 ? (target - cum[i - 1]) / segLen : 0;
            return [pc[i - 1][0] + (pc[i][0] - pc[i - 1][0]) * t, pc[i - 1][1] + (pc[i][1] - pc[i - 1][1]) * t];
          }
        }
        return pc[pc.length - 1];
      }
      function sampleSmooth(info, target) {
        var pMid = posAt(info, target);
        var pA = posAt(info, Math.max(0, target - chordWin));
        var pB = posAt(info, Math.min(info.len, target + chordWin));
        var dx = pB[0] - pA[0], dy = pB[1] - pA[1], d = Math.hypot(dx, dy);
        if (d < 1e-4) return null;
        // Measure local straightness across the chord window so arrows sit flush on smooth stretches.
        var u1 = segDir(pA, pMid), u2 = segDir(pMid, pB);
        var straight = (u1 && u2) ? (u1[0] * u2[0] + u1[1] * u2[1]) : 1;
        return { x: pMid[0], y: pMid[1], ux: dx / d, uy: dy / d, straight: straight };
      }
      function nearCorner(info, d) {
        for (var i = 0; i < info.corners.length; i++) {
          if (Math.abs(d - info.corners[i]) < cornerMargin) return true;
        }
        return false;
      }
      function pickCleanDist(info, target, lo, hi, placed) {
        var maxShift = Math.min(spacing * 0.35, (hi - lo) * 0.5);
        var step = 4;
        var steps = Math.floor(maxShift / step);
        for (var k = 0; k <= steps; k++) {
          var offsets = k === 0 ? [0] : [k * step, -k * step];
          for (var oi = 0; oi < offsets.length; oi++) {
            var d = target + offsets[oi];
            if (d < lo || d > hi) continue;
            var tooClose = false;
            for (var pi = 0; pi < placed.length; pi++) {
              if (Math.abs(d - placed[pi]) < spacing * 0.55) { tooClose = true; break; }
            }
            if (tooClose || nearCorner(info, d)) continue;
            var s = sampleSmooth(info, d);
            if (s && s.straight >= 0.96) return { dist: d, sample: s };
          }
        }
        return null;
      }
      function dartAt(sample) {
        var x = sample.x, y = sample.y, ux = sample.ux, uy = sample.uy, nx = -uy, ny = ux;
        return [[
          ll([x + ux * tip, y + uy * tip]),
          ll([x - ux * back + nx * halfW, y - uy * back + ny * halfW]),
          ll([x - ux * notch, y - uy * notch]),
          ll([x - ux * back - nx * halfW, y - uy * back - ny * halfW])
        ]];
      }

      var infos = pieces.map(analyzePiece);
      var polys = [];
      // Subtle stagger on odd-indexed tracks so arrows on adjacent parallel lanes don't collide.
      var stagger = (trackIdx % 2 === 1) ? 8 : 0;
      for (var pi = 0; pi < infos.length; pi++) {
        var info = infos[pi], L = info.len;
        var mStart = pi === 0 ? endMargin : 10;
        var mEnd = pi === infos.length - 1 ? endMargin : 10;
        var lo = mStart, hi = L - mEnd;
        var usable = hi - lo;
        if (usable < 8) continue;
        var placed = [];
        var count = Math.max(1, Math.floor(usable / spacing) + 1);
        if (count === 1) {
          var midTarget = Math.min(hi, Math.max(lo, lo + usable / 2 + (usable > 28 ? stagger : 0)));
          var hit = pickCleanDist(info, midTarget, lo, hi, placed);
          if (hit) { placed.push(hit.dist); polys.push(dartAt(hit.sample)); }
        } else {
          var step = usable / (count - 1);
          for (var c = 0; c < count; c++) {
            var tgt = Math.min(hi, Math.max(lo, lo + c * step + (c > 0 && c < count - 1 ? stagger : 0)));
            var hit2 = pickCleanDist(info, tgt, lo, hi, placed);
            if (hit2) { placed.push(hit2.dist); polys.push(dartAt(hit2.sample)); }
          }
        }
      }
      // Guarantee at least 1 centered arrow on short or twisty routes (pick straightest midpoint).
      if (!polys.length && longestLen >= 8) {
        var bestInfo = infos[longestIdx];
        var bestSample = null, bestScore = -2;
        for (var frac = 0.25; frac <= 0.751; frac += 0.125) {
          var dTry = bestInfo.len * frac;
          var sTry = sampleSmooth(bestInfo, dTry);
          if (!sTry) continue;
          var score = sTry.straight - (nearCorner(bestInfo, dTry) ? 0.5 : 0) - Math.abs(frac - 0.5) * 0.1;
          if (score > bestScore) { bestScore = score; bestSample = sTry; }
        }
        if (bestSample) polys.push(dartAt(bestSample));
      }
      return polys;
    }

    function layoutGroup(gid) {
      var tracks = groupTracks[gid];
      if (!tracks || !tracks.length) return;
      var scale = map.getZoomScale(map.getZoom(), 0);
      var offsetLines = computeOffsetLines(tracks, scale);
      for (var i = 0; i < tracks.length; i++) {
        var tr = tracks[i];
        var parts = aroundNames(offsetLines[i], (tr.main.options.weight || 5) + (tr.casing ? 4 : 0));
        tr.main.setLatLngs(parts);
        if (tr.casing) tr.casing.setLatLngs(parts);
        if (tr.arrows) tr.arrows.setLatLngs(buildArrowPolys(parts, scale, tr.main.options.weight || 5, i));
      }
      // Layer casings under all main lines, and arrowheads on top of all lines, so parallel lanes never clip each other.
      for (var c = 0; c < tracks.length; c++) if (tracks[c].casing) tracks[c].casing.bringToFront();
      for (var m = 0; m < tracks.length; m++) tracks[m].main.bringToFront();
      for (var a = 0; a < tracks.length; a++) if (tracks[a].arrows) tracks[a].arrows.bringToFront();
    }
    function layoutAllGroups() {
      Object.keys(groupTracks).forEach(layoutGroup);
    }
    map.on('zoomend', layoutAllGroups);

    // opts: { color, weight, opacity, casing (false = none, or an outline colour; default white), dash (for the whole line, e.g. merch) }
    function draw(s, group, opts) {
      opts = opts || {};
      var gid = L.stamp(group);
      var tracks = groupTracks[gid] || (groupTracks[gid] = []);
      var solid = L.featureGroup();
      var casings = [], arrowLayers = [];
      s.hops.forEach(function (h) {
        L.polyline(h, { color: '#fff', weight: 2.5, opacity: 0.95, dashArray: '2 6', lineCap: 'round', interactive: false }).addTo(group);
      });
      var color = opts.color || '#542e91';
      var weight = opts.weight || 5;
      var opacity = opts.opacity || 0.95;
      s.lines.forEach(function (line) {
        var casing = opts.casing === false ? null :
          L.polyline([line], { color: typeof opts.casing === 'string' ? opts.casing : '#fff', weight: weight + 4, opacity: 0.9, interactive: false }).addTo(group);
        var main = L.polyline([line], { color: color, weight: weight, opacity: opacity,
                                        dashArray: opts.dash || null, lineJoin: 'round' });
        var arrows = opts.arrows === false ? null :
          L.polygon([], { className: 'route-arrows', color: '#fff', weight: 1.3, opacity: opacity,
                          fillColor: color, fillOpacity: opacity, lineJoin: 'round', interactive: false }).addTo(group);
        if (casing) casings.push(casing);
        if (arrows) arrowLayers.push(arrows);
        var rawPts = cleanRawPts(toPoster(line));
        var tr = {
          line: rawPts.map(ll),
          sampled: resampleLine(rawPts, SAMPLE_STEP),
          segs: buildSegs(rawPts),
          weight: weight,
          main: main,
          casing: casing,
          arrows: arrows
        };
        tracks.push(tr);
        main.on('add', function () {
          if (!groupTracks[gid]) groupTracks[gid] = [];
          if (groupTracks[gid].indexOf(tr) < 0) groupTracks[gid].push(tr);
        });
        main.on('remove', function () {
          var list = groupTracks[gid];
          if (!list) return;
          var idx = list.indexOf(tr);
          if (idx >= 0) list.splice(idx, 1);
          if (!list.length) delete groupTracks[gid];
          else Promise.resolve().then(function () { if (groupTracks[gid] && groupTracks[gid].length) layoutGroup(gid); });
        });
        main.addTo(solid);
      });
      solid.addTo(group);
      // Keep arrow layers above lines and synced with highlight() styling (opacity/color/z-order).
      arrowLayers.forEach(function (a) { a.bringToFront(); });
      var origSetStyle = solid.setStyle.bind(solid);
      solid.setStyle = function (st) {
        origSetStyle(st);
        if (st) {
          var ast = {};
          if (st.opacity != null) { ast.opacity = st.opacity; ast.fillOpacity = st.opacity; }
          if (st.color != null) { ast.fillColor = st.color; }
          if (Object.keys(ast).length) arrowLayers.forEach(function (a) { a.setStyle(ast); });
          if (st.opacity != null) casings.forEach(function (c) { c.setStyle({ opacity: Math.min(0.9, st.opacity * 0.95) }); });
        }
        return solid;
      };
      var origBringToFront = solid.bringToFront.bind(solid);
      solid.bringToFront = function () {
        casings.forEach(function (c) { c.bringToFront(); });
        origBringToFront();
        arrowLayers.forEach(function (a) { a.bringToFront(); });
        return solid;
      };
      layoutGroup(gid);
      return solid;
    }

    // Shops (merch booths, Marché des Arts, Marché du Monde) placed in the route editor; null for older files.
    function shops() { return PR.shops || null; }

    // ---------- alternates and tips (set in the route editor) ----------
    function alternates(a, b) {
      var list = PR.alts && PR.alts[a + '|' + b], rev = false;
      if (!list) { list = PR.alts && PR.alts[b + '|' + a]; rev = !!list; }
      return (list || []).filter(function (x) { return x.points && x.points.length > 1; }).map(function (x) {
        var o = {}; for (var f in x) o[f] = x[f];
        o.points = rev ? x.points.slice().reverse() : x.points;
        return o;
      });
    }
    function variant(a, b, date, minute) {
      return alternates(a, b).filter(function (x) { return inWindow(x, date, minute); })[0] || null;
    }
    function tip(a, b) {
      var i = PR.info && (PR.info[a + '|' + b] || PR.info[b + '|' + a]);
      return i && i.tip && i.tipPublic !== false ? i.tip : '';
    }

    return { map: map, pt: pt, shape: shape, draw: draw, fitAll: fitAll, bounds: bounds, shops: shops,
             alternates: alternates, variant: variant, tip: tip, filterIcons: filterIcons };
  }

  // Day and time windows of alternate routes: days as 'wed'…'sun', times 'HH:MM' (to < from runs past midnight).
  var WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  var REF_DATE = { sun: '2026-04-19', mon: '2026-04-20', tue: '2026-04-21', wed: '2026-04-22', thu: '2026-04-23', fri: '2026-04-24', sat: '2026-04-25' };
  function hm(t) { var p = String(t || '0:0').split(':'); return +p[0] * 60 + (+p[1] || 0); }
  function inWindow(alt, date, minute) {
    var wd = WEEKDAY[new Date(date + 'T12:00:00Z').getUTCDay()];
    if (alt.days && alt.days.length && alt.days.indexOf(wd) < 0) return false;
    var f = hm(alt.from), t = hm(alt.to);
    return f <= t ? minute >= f && minute <= t : minute >= f || minute <= t;
  }
  function whenText(alt) {
    var days = alt.days && alt.days.length && alt.days.length < 5
      ? alt.days.map(function (d) { return window.I18N ? I18N.weekdayShort(REF_DATE[d]) : d; }).join(', ') + ' · ' : '';
    var f = hm(alt.from), t = hm(alt.to), fmt = function (m) { return window.I18N ? I18N.time(m, true) : m; };
    return days + fmt(f) + '–' + (t >= 23 * 60 + 59 ? msg('route_close') : fmt(t));
  }

  function join(s1, s2) {
    return { lines: s1.lines.concat(s2.lines), hops: s1.hops.concat(s2.hops), all: s1.all.concat(s2.all) };
  }

  window.SiteMap = { create: create, join: join, whenText: whenText };
})();
