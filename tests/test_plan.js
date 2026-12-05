// Unit tests for the shared planning engine (plan.js) and share-link codec (common.js).
// Runs directly with Node's built-in assert (no installs required):
//   node tests/test_plan.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadClient(routeData, posterRoutes) {
  const storeMem = Object.create(null);
  const sandbox = {
    console,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    RegExp,
    JSON,
    encodeURIComponent,
    decodeURIComponent,
    Promise,
    URL,
    document: { querySelectorAll: () => [], addEventListener: () => {} },
    navigator: {},
    location: { search: '', hash: '', href: 'http://127.0.0.1:8765/itinerary.html', pathname: '/itinerary.html', hostname: '127.0.0.1' },
    I18N: { lang: 'en', locale: 'en-US', t: (k) => k, time: (m) => String(m) },
    FILStore: {
      raw: (k) => (Object.prototype.hasOwnProperty.call(storeMem, k) ? storeMem[k] : null),
      setRaw: (k, v) => { storeMem[k] = String(v); },
      remove: (k) => { delete storeMem[k]; },
      get: (k, d) => (Object.prototype.hasOwnProperty.call(storeMem, k) ? JSON.parse(storeMem[k]) : d),
      set: (k, v) => { storeMem[k] = JSON.stringify(v); }
    },
    FILEmbed: null,
    ROUTE_DATA: routeData,
    POSTER_ROUTES: posterRoutes
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'common.js'), 'utf8'), sandbox, { filename: 'common.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'plan.js'), 'utf8'), sandbox, { filename: 'plan.js' });
  return { FIL: sandbox.FIL, storeMem };
}

const ROUTE_DATA = {
  crowd_factor_default: 1.3,
  locations: [
    { id: 'faisdodo', name: 'Fais Do Do', color: '#e8711a', lat: 30.222, lng: -92.018 },
    { id: 'internationale', name: 'Internationale', color: '#0083c2', lat: 30.225, lng: -92.016 }
  ],
  routes: {
    'internationale|faisdodo': { meters: 500, seconds: 400 }
  }
};

const POSTER_ROUTES = {
  shops: [
    { id: 'merch-1', kind: 'merch', near: 'faisdodo' },
    { id: 'arts-1', kind: 'arts', near: 'internationale' }
  ],
  metres: {
    'internationale|faisdodo': 500,
    'faisdodo|merch-1': 125,
    'internationale|merch-1': 375
    // arts-1 intentionally has NO metres so we can verify unreachable shops are skipped cleanly
  },
  alts: {
    'internationale|faisdodo': [
      {
        id: 'evening-bypass',
        label: 'Bypass Jefferson St.',
        days: ['fri', 'sat', 'sun'],
        from: '17:00',
        to: '23:59',
        tip: 'Take Polk & Main',
        points: [[0, 0], [10, 10]],
        metres: 600
      },
      {
        id: 'undrawn',
        label: 'Not drawn yet',
        days: ['fri'],
        from: '17:00',
        to: '23:59',
        points: null,
        metres: null
      }
    ]
  }
};

const { FIL } = loadClient(ROUTE_DATA, POSTER_ROUTES);

const plain = (x) => JSON.parse(JSON.stringify(x));

// 1. Share-link encode/decode round-trip + prototype-pollution defense
{
  const picks = ['2026-04-24-faisdodo-1800', '2026-04-24-internationale-2000'];
  const encoded = FIL.plan.encode('2026', {
    picks,
    modes: { '2026-04-24-faisdodo-1800>2026-04-24-internationale-2000': 'early' },
    shops: { merch: { date: '2026-04-24', slot: 'before', booth: 'merch-1' }, arts: 'none' },
    by: 'Max'
  });
  const decoded = FIL.plan.decode('#' + encoded);
  assert.strictEqual(decoded.edition, '2026');
  assert.deepStrictEqual(plain(decoded.picks), picks);
  assert.deepStrictEqual(plain(decoded.shops.merch), { date: '2026-04-24', slot: 'before', booth: 'merch-1' });
  assert.strictEqual(decoded.shops.arts, 'none');
  assert.strictEqual(decoded.by, 'Max');

  // Prototype-poisoning / malformed share links must produce safe objects
  const bad = FIL.plan.decode(
    '#e=2026&p=0424faisdodo1800.0424internationale2000' +
    '&o=0~1~toString.constructor~1~e' +
    '&m=0424~b~constructor' +
    '&s=constructor~0424~b~merch-1.merch~0424~b~__proto__.arts~0424~toString~arts-1'
  );
  assert.strictEqual(bad.picks.length, 2);
  assert.deepStrictEqual(plain(bad.modes), {});
  assert.deepStrictEqual(plain(bad.shops), {});
}

// 2. Prototype-free shop lookup & walk lookup
{
  const s = FIL.plan.shops(POSTER_ROUTES, ROUTE_DATA, FIL.stageById);
  assert.strictEqual(s.boothById['merch-1'].id, 'merch-1');
  assert.strictEqual(s.boothById['constructor'], undefined);
  assert.strictEqual(s.boothById['__proto__'], undefined);
  assert.strictEqual(FIL.walk('internationale', 'constructor'), null);
}

// 3. Time-of-day alternate route matching (Thursday vs Friday evening)
{
  const thu = FIL.plan.routeWalk('faisdodo', 'internationale', { date: '2026-04-23', at: 19 * 60 }, POSTER_ROUTES);
  assert.strictEqual(thu.meters, 500);
  assert.strictEqual(thu.alt, null);

  const fri = FIL.plan.routeWalk('faisdodo', 'internationale', { date: '2026-04-24', at: 19 * 60 }, POSTER_ROUTES);
  assert.strictEqual(fri.meters, 600);
  assert.strictEqual(fri.alt.id, 'evening-bypass');
  // Reversed orientation from stored 'internationale|faisdodo' -> 'faisdodo -> internationale'
  assert.deepStrictEqual(plain(fri.alt.points), [[10, 10], [0, 0]]);
}

// 4. Unified buildPlan: plain walk, evening alternate, tight overlap, shopping detour, unreachable shop skipped
{
  const s = FIL.plan.shops(POSTER_ROUTES, ROUTE_DATA, FIL.stageById);
  const perfs = [
    { id: '2026-04-24-faisdodo-1800', stage: 'faisdodo', date: '2026-04-24', s: 18 * 60, e: 19 * 60 },
    { id: '2026-04-24-internationale-1905', stage: 'internationale', date: '2026-04-24', s: 19 * 60 + 5, e: 20 * 60 }
  ];

  // Tight connection on Friday evening (uses 600 m alternate -> 480 s -> 10.4 min at 1.3x crowd)
  const tightPlan = FIL.plan.build({
    date: '2026-04-24', list: perfs, legModes: {}, shopStops: null,
    buffer: 5, shopMin: 15, crowd: 1.3, boothById: s.boothById
  });
  assert.strictEqual(tightPlan.legs.length, 1);
  assert.strictEqual(tightPlan.legs[0].tight, true);
  assert.strictEqual(tightPlan.legs[0].mode, 'early');
  assert.strictEqual(tightPlan.legs[0].route.meters, 600);
  assert.strictEqual(tightPlan.legs[0].leave, 18 * 60 + 49); // floor(19:00 - 10.4) = 18:49

  // Stay-to-end override
  const endPlan = FIL.plan.build({
    date: '2026-04-24', list: perfs,
    legModes: { '2026-04-24-faisdodo-1800>2026-04-24-internationale-1905': 'end' },
    shopStops: null, buffer: 5, shopMin: 15, crowd: 1.3, boothById: s.boothById
  });
  assert.strictEqual(endPlan.legs[0].leave, 19 * 60);
  assert.ok(endPlan.legs[0].late > 5);

  // Reachable merch stop before first set vs unreachable arts-1 stop (must not throw and must skip arts-1)
  const shopChoices = {
    merch: { date: '2026-04-24', slot: 'before', booth: 'merch-1' },
    arts: { date: '2026-04-24', slot: 'after', booth: 'arts-1' }
  };
  const validStops = FIL.plan.dayStops(perfs, shopChoices, '2026-04-24', s.kinds, s.boothById, FIL.plan.routeWalk);
  assert.strictEqual(validStops.length, 1);
  assert.strictEqual(validStops[0].booth, 'merch-1');

  const withShops = FIL.plan.build({
    date: '2026-04-24', list: perfs, legModes: {},
    shopStops: [
      { kind: 'merch', slot: 'before', booth: 'merch-1' },
      { kind: 'arts', slot: 'after', booth: 'arts-1' }
    ],
    buffer: 5, shopMin: 15, crowd: 1.3, boothById: s.boothById
  });
  assert.ok(withShops.pre && withShops.pre.booth.id === 'merch-1');
  assert.strictEqual(withShops.post, null); // unreachable shop cleanly skipped even if passed directly
}

console.log('OK: all plan.js and FIL.plan unit tests passed');
