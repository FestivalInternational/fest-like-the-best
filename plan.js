// Fest like the Best — shared walking-plan engine (used by itinerary.html and print.html).
//
// Keeping the plan math in one file guarantees that My Day and the printed agenda always compute
// identical leave-by times, overlap splits, time-of-day alternate routes, and shopping detours.
// Load after common.js (and overlay.js). Also importable in Node.js for unit tests.
//
// Adds to window.FIL.plan:
//   FIL.plan.inWindow(alt, date, minute)        whether an alternate route covers that day & clock minute
//   FIL.plan.alternates(a, b, posterRoutes)     drawn alternates for a <-> b, oriented a -> b
//   FIL.plan.variant(a, b, date, min, pr)       first alternate covering that moment, or null
//   FIL.plan.routeWalk(a, b, when, pr, walkFn)  { meters, seconds, alt } or null (applies alternate distance)
//   FIL.plan.shops(posterRoutes, routeData, stageById)
//                                               { booths, boothById (no prototype), kinds }
//   FIL.plan.stopReachable(slot, booth, dayList, resolveRoute)
//                                               true when every walk needed by that shop stop exists
//   FIL.plan.dayStops(dayList, shopChoices, date, kinds, boothById, resolveRoute)
//                                               that day's valid shopping stops (at most one per break)
//   FIL.plan.build(opts)                        { stops, legs, pre, post } for one day's picks
(function (root) {
  var WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  var DEFAULT_KINDS = ['merch', 'arts', 'monde'];

  function own(obj, k) {
    return obj && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined;
  }

  function hm(t) {
    var p = String(t || '0:0').split(':');
    return (+p[0] || 0) * 60 + (+p[1] || 0);
  }

  function inWindow(alt, date, minute) {
    if (!alt || !date) return false;
    var wd = WEEKDAY[new Date(date + 'T12:00:00Z').getUTCDay()];
    if (alt.days && alt.days.length && alt.days.indexOf(wd) < 0) return false;
    var f = hm(alt.from), t = hm(alt.to);
    return f <= t ? minute >= f && minute <= t : minute >= f || minute <= t;
  }

  function alternates(a, b, pr) {
    pr = pr || root.POSTER_ROUTES || {};
    var alts = pr.alts;
    if (!alts) return [];
    var list = own(alts, a + '|' + b), rev = false;
    if (!list) { list = own(alts, b + '|' + a); rev = !!list; }
    return (list || []).filter(function (x) { return x && x.points && x.points.length > 1; }).map(function (x) {
      var o = {};
      for (var f in x) if (Object.prototype.hasOwnProperty.call(x, f)) o[f] = x[f];
      o.points = rev ? x.points.slice().reverse() : x.points;
      return o;
    });
  }

  function variant(a, b, date, minute, pr) {
    var list = alternates(a, b, pr);
    for (var i = 0; i < list.length; i++) {
      if (inWindow(list[i], date, minute)) return list[i];
    }
    return null;
  }

  function routeWalk(a, b, when, pr, walkFn) {
    if (a === b) return { meters: 0, seconds: 0, alt: null };
    walkFn = walkFn || (root.FIL && root.FIL.walk);
    if (!walkFn) return null;
    var r = walkFn(a, b);
    if (!r) return null;
    var alt = when ? variant(a, b, when.date, when.at, pr) : null;
    var meters = r.meters, seconds = r.seconds;
    if (alt && alt.metres && r.meters > 0) {
      seconds = r.seconds * alt.metres / r.meters;
      meters = alt.metres;
    }
    return { meters: meters, seconds: seconds, alt: alt };
  }

  // Prototype-free shop lookup so an untrusted id like "constructor" or "__proto__" matches nothing.
  function shops(pr, routeData, stageById) {
    pr = pr || root.POSTER_ROUTES || {};
    routeData = routeData || root.ROUTE_DATA || {};
    stageById = stageById || (root.FIL && root.FIL.stageById) || {};
    var booths = pr.shops
      ? pr.shops.map(function (s) { return { id: s.id, kind: s.kind, at: s.id, near: s.near }; })
      : (routeData.merch_booths || []).filter(function (b) { return own(stageById, b.at); })
          .map(function (b) { return { id: b.id, kind: 'merch', at: b.at, near: b.at }; });
    var boothById = Object.create(null);
    booths.forEach(function (b) { boothById[b.id] = b; });
    var kinds = DEFAULT_KINDS.filter(function (k) { return booths.some(function (b) { return b.kind === k; }); });
    return { booths: booths, boothById: boothById, kinds: kinds };
  }

  function stopReachable(slot, booth, dayList, resolveRoute) {
    if (!booth || !dayList || !dayList.length) return false;
    if (!resolveRoute) return true;
    if (slot === 'before') return !!resolveRoute(booth.at, dayList[0].stage);
    if (slot === 'after') return !!resolveRoute(dayList[dayList.length - 1].stage, booth.at);
    for (var i = 0; i + 1 < dayList.length; i++) {
      if (dayList[i].id + '>' + dayList[i + 1].id === slot) {
        return !!(resolveRoute(dayList[i].stage, booth.at) && resolveRoute(booth.at, dayList[i + 1].stage));
      }
    }
    return false;
  }

  function slotValid(slot, dayList) {
    if (!dayList || !dayList.length) return false;
    if (slot === 'before' || slot === 'after') return true;
    for (var i = 0; i + 1 < dayList.length; i++) {
      if (dayList[i].id + '>' + dayList[i + 1].id === slot) return true;
    }
    return false;
  }

  // That day's valid shopping stops (at most one shop per break; ignores unknown or unreachable shops).
  function dayStops(dayList, shopChoices, date, kinds, boothById, resolveRoute) {
    var seen = Object.create(null), out = [];
    (kinds || DEFAULT_KINDS).forEach(function (k) {
      var c = own(shopChoices, k);
      if (!c || c === 'none' || c.date !== date) return;
      var booth = boothById ? boothById[c.booth] : null;
      if (!booth || seen[c.slot]) return;
      if (!slotValid(c.slot, dayList)) return;
      if (resolveRoute && !stopReachable(c.slot, booth, dayList, resolveRoute)) return;
      seen[c.slot] = true;
      out.push({ kind: k, slot: c.slot, booth: c.booth });
    });
    return out;
  }

  // Compute one day's walking plan.
  // opts: { date, list (sorted perfs with .s/.e), legModes, shopStops, buffer, shopMin, crowd, boothById, resolveRoute, joinShape }
  function build(opts) {
    var date = opts.date;
    var cf = opts.crowd != null ? opts.crowd : ((root.FIL && root.FIL.crowd) || 1.3);
    var buf = opts.buffer != null ? +opts.buffer : 5;
    var shop = opts.shopMin != null ? +opts.shopMin : 15;
    var legModes = opts.legModes || {};
    var boothById = opts.boothById || Object.create(null);
    var resolveRoute = opts.resolveRoute || function (a, b, when) { return routeWalk(a, b, when); };
    var joinShape = opts.joinShape || (root.SiteMap && root.SiteMap.join);

    var bySlot = Object.create(null);
    (opts.shopStops || []).forEach(function (s) {
      var b = boothById[s.booth];
      if (b) bySlot[s.slot] = b;
    });

    var stops = (opts.list || []).map(function (p) { return { p: p }; });
    var legs = [];
    var plan = { stops: stops, legs: legs, pre: null, post: null };
    if (!stops.length) return plan;

    stops[0].arrive = stops[0].p.s - buf;
    for (var i = 0; i < stops.length; i++) {
      var cur = stops[i], next = stops[i + 1];
      var watchFrom = Math.max(cur.arrive, cur.p.s);
      if (!next) { cur.leave = cur.p.e; break; }

      var key = cur.p.id + '>' + next.p.id;
      var when = { date: date, at: next.p.s - buf };   // walk happens just before the next set
      var r = resolveRoute(cur.p.stage, next.p.stage, when) || { meters: 0, seconds: 0, path: [], shape: { lines: [], hops: [], all: [] } };
      var walk = r.seconds * cf / 60, walkOnly = walk, merchInfo = null;
      var mb = bySlot[key] || null;
      var r1 = mb ? resolveRoute(cur.p.stage, mb.at, when) : null;
      var r2 = mb ? resolveRoute(mb.at, next.p.stage, when) : null;
      if (r1 && r2) {
        var w1 = r1.seconds * cf / 60, w2 = r2.seconds * cf / 60;
        walk = w1 + shop + w2;
        walkOnly = w1 + w2;
        r = {
          meters: r1.meters + r2.meters,
          seconds: r1.seconds + r2.seconds,
          path: (r1.path || []).concat(r2.path || []),
          shape: (joinShape && r1.shape && r2.shape) ? joinShape(r1.shape, r2.shape) : null
        };
        merchInfo = { booth: mb, w1: w1, w2: w2, shop: shop, m1: r1.meters, m2: r2.meters };
      }

      var needArrive = next.p.s - buf;
      var leaveEarly = needArrive - walk;
      var stayEnd = cur.p.e;
      var tight = stayEnd > leaveEarly + 0.5;
      var overlap = next.p.s < cur.p.e;
      var savedMode = own(legModes, key);
      var mode = tight ? ((savedMode === 'early' || savedMode === 'split' || savedMode === 'end') ? savedMode : (overlap ? 'split' : 'early')) : 'free';
      var leave = mode === 'early' ? leaveEarly : mode === 'split' ? (leaveEarly + stayEnd) / 2 : stayEnd;
      leave = Math.floor(Math.min(leave, stayEnd));
      if (leave < watchFrom) leave = Math.max(watchFrom, Math.floor(leaveEarly));
      leave = Math.max(leave, Math.floor(cur.arrive));
      cur.leave = leave;

      var arrive = leave + walk;
      next.arrive = arrive;
      legs.push({
        from: cur, to: next, route: r, same: cur.p.stage === next.p.stage,
        walk: walk, walkOnly: walkOnly, merch: merchInfo, leave: leave, arrive: arrive, key: key,
        tight: tight, overlap: overlap, mode: mode,
        free: Math.max(0, needArrive - arrive),
        late: Math.max(0, arrive - next.p.s)
      });
    }

    stops.forEach(function (st) {
      var from = Math.max(st.arrive, st.p.s), to = Math.min(st.leave, st.p.e);
      st.watchFrom = from;
      st.watchTo = to;
      st.watched = Math.max(0, to - from);
      st.length = st.p.e - st.p.s;
    });

    var bPre = bySlot.before;
    if (bPre) {
      var first = stops[0].p;
      var rb = resolveRoute(bPre.at, first.stage);
      if (rb) {
        var wb = rb.seconds * cf / 60, shopEnd = first.s - buf - wb;
        plan.pre = { booth: bPre, start: shopEnd - shop, end: shopEnd, walk: wb, meters: rb.meters, path: rb.path || [], shape: rb.shape || null, to: first };
      }
    }
    var bPost = bySlot.after;
    if (bPost) {
      var last = stops[stops.length - 1];
      var ra = resolveRoute(last.p.stage, bPost.at);
      if (ra) {
        var wa = ra.seconds * cf / 60, startShop = last.leave + wa;
        plan.post = { booth: bPost, start: startShop, end: startShop + shop, walk: wa, meters: ra.meters, path: ra.path || [], shape: ra.shape || null, from: last.p };
      }
    }
    return plan;
  }

  var api = {
    inWindow: inWindow,
    alternates: alternates,
    variant: variant,
    routeWalk: routeWalk,
    shops: shops,
    slotValid: slotValid,
    stopReachable: stopReachable,
    dayStops: dayStops,
    build: build
  };

  if (root.FIL && root.FIL.plan) {
    Object.keys(api).forEach(function (k) { root.FIL.plan[k] = api[k]; });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
