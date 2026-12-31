// Map & route visualization tests:
// 1. Stage Map (planner.html) loads one step more zoomed out with breathing room, draws directional
//    arrowheads along routes, and flips arrows on Swap without resetting zoom.
// 2. My Day (itinerary.html) offsets overlapping route legs into parallel transit-map lanes (both
//    same- and opposite-direction shared streets), draws directional arrowheads matching each leg's
//    stage color (and Colorblind mode), and keeps the map centered.
// @ts-check
const { test, expect } = require('@playwright/test');

const toMin = (t) => { const [h, m] = t.split(':'); return +h * 60 + +m; };

function collectErrors(page, baseURL) {
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });
  return errors;
}

test('stage map: initial zoom has breathing room, route arrows draw and flip on Swap without re-zooming', async ({ page, baseURL }) => {
  const errors = collectErrors(page, baseURL);
  await page.goto('/planner.html');
  await expect(page.locator('#map img.leaflet-image-layer, #map .leaflet-sitemap-pane svg').first()).toBeVisible();

  // 1. Initial load is zoomed out one step so the poster sits comfortably inside the map viewport with breathing room.
  const initFit = await page.evaluate(() => {
    const mapR = document.getElementById('map').getBoundingClientRect();
    const ov = document.querySelector('#map img.leaflet-image-layer, #map .leaflet-sitemap-pane svg');
    const ovR = ov.getBoundingClientRect();
    return {
      widthRatio: ovR.width / mapR.width,
      heightRatio: ovR.height / mapR.height,
      dx: Math.abs((ovR.left + ovR.width / 2) - (mapR.left + mapR.width / 2)),
      dy: Math.abs((ovR.top + ovR.height / 2) - (mapR.top + mapR.height / 2)),
    };
  });
  expect(Math.max(initFit.widthRatio, initFit.heightRatio), 'initial poster view has zoomed-out breathing room').toBeLessThan(0.85);
  expect(initFit.dx, 'initial poster is horizontally centered').toBeLessThanOrEqual(20);
  expect(initFit.dy, 'initial poster is vertically centered').toBeLessThanOrEqual(20);

  // 2. Pick a single-route pair (no alternates): draws route + directional arrowheads with white halo.
  await page.locator('#from').selectOption('biergarten');
  await page.locator('#to').selectOption('pavillon');
  await expect(page.locator('#result .time')).toBeVisible();
  const arrowLoc = page.locator('#map path.route-arrows');
  await expect(arrowLoc).toHaveCount(1);
  const beforeSwap = await page.evaluate(() => {
    const ov = document.querySelector('#map img.leaflet-image-layer, #map .leaflet-sitemap-pane svg');
    const arrow = document.querySelector('#map path.route-arrows');
    return {
      ovW: Math.round(ov.getBoundingClientRect().width),
      d: arrow.getAttribute('d') || '',
      stroke: arrow.getAttribute('stroke'),
      fill: arrow.getAttribute('fill'),
    };
  });
  expect(beforeSwap.d.length, 'arrowheads have SVG path geometry').toBeGreaterThan(20);
  expect(beforeSwap.stroke).toBe('#fff');
  expect(beforeSwap.fill).toBe('#542e91');

  // 3. Swap reverses direction (arrowheads update) without re-zooming the map.
  await page.locator('#swap').click();
  const afterSwap = await page.evaluate(() => {
    const ov = document.querySelector('#map img.leaflet-image-layer, #map .leaflet-sitemap-pane svg');
    const arrow = document.querySelector('#map path.route-arrows');
    return {
      ovW: Math.round(ov.getBoundingClientRect().width),
      d: arrow.getAttribute('d') || '',
    };
  });
  expect(afterSwap.ovW, 'Swap does not re-zoom the map').toBe(beforeSwap.ovW);
  expect(afterSwap.d, 'Swap flips arrowhead geometry').not.toBe(beforeSwap.d);

  // 4. Pair with an alternate route draws arrowheads on both main and alternate lines.
  await page.locator('#from').selectOption('internationale');
  await page.locator('#to').selectOption('faisdodo');
  await expect(arrowLoc).toHaveCount(2);

  expect(errors, 'no JS or console errors on planner.html').toEqual([]);
});

test('my day: overlapping legs render parallel transit lanes with color-matched directional arrows', async ({ page, request, baseURL }) => {
  const errors = collectErrors(page, baseURL);
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const satPerfs = schedule.performances
    .filter((p) => p.date === sat.date)
    .sort((a, b) => toMin(a.start) - toMin(b.start));

  // Build a 3-set chain on Saturday whose two legs share Jefferson St in opposite directions:
  // internationale -> faisdodo -> lafayette.
  const p1 = satPerfs.find((p) => p.stage === 'internationale');
  const p2 = satPerfs.find((p) => p.stage === 'faisdodo' && toMin(p.start) >= toMin(p1.end));
  const p3 = satPerfs.find((p) => p.stage === 'lafayette' && toMin(p.start) >= toMin(p2.end));
  expect(p1 && p2 && p3, 'Saturday has chronological internationale -> faisdodo -> lafayette sets').toBeTruthy();

  await page.goto('/lineup.html');
  await page.evaluate((ids) => localStorage.setItem('fil-picks', JSON.stringify(ids)), [p1.id, p2.id, p3.id]);
  await page.goto('/itinerary.html?day=' + sat.date);

  const arrowPaths = page.locator('#map path.route-arrows');
  await expect(arrowPaths).toHaveCount(2);

  // Verify parallel lanes are laterally separated (non-identical geometry) and arrows carry each leg's stage color.
  const laneInfo = await page.evaluate(() => {
    const arrows = Array.from(document.querySelectorAll('#map path.route-arrows'));
    const interactiveLines = Array.from(document.querySelectorAll('#map path.leaflet-interactive'));
    // Sample points along each interactive route polyline and find minimum distance between the two routes
    // near the midpoint of their shared Jefferson St stretch (points within 20px of the other route).
    const samplePath = (pathEl) => {
      const len = pathEl.getTotalLength();
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const pt = pathEl.getPointAtLength((len * i) / 40);
        pts.push([pt.x, pt.y]);
      }
      return pts;
    };
    const ptsA = interactiveLines[0] ? samplePath(interactiveLines[0]) : [];
    const ptsB = interactiveLines[1] ? samplePath(interactiveLines[1]) : [];
    const nearDists = [];
    for (const a of ptsA) {
      let best = Infinity;
      for (const b of ptsB) {
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (d < best) best = d;
      }
      if (best < 18) nearDists.push(best);
    }
    nearDists.sort((x, y) => x - y);
    const medianSharedGap = nearDists.length ? nearDists[Math.floor(nearDists.length / 2)] : 0;
    return {
      lineCount: interactiveLines.length,
      arrowFills: arrows.map((a) => a.getAttribute('fill')),
      arrowLens: arrows.map((a) => (a.getAttribute('d') || '').length),
      sharedSampleCount: nearDists.length,
      medianSharedGap,
    };
  });

  expect(laneInfo.lineCount).toBe(2);
  expect(laneInfo.arrowLens[0]).toBeGreaterThan(20);
  expect(laneInfo.arrowLens[1]).toBeGreaterThan(20);
  expect(laneInfo.arrowFills[0]).not.toBe(laneInfo.arrowFills[1]);
  expect(laneInfo.sharedSampleCount, 'legs share a street stretch').toBeGreaterThan(3);
  expect(laneInfo.medianSharedGap, 'shared street renders side-by-side parallel lanes instead of overlapping').toBeGreaterThan(2.5);

  // Verify Colorblind mode re-tints route arrowheads cleanly via fil:displaychange.
  await page.locator('.disp-btn').click();
  await page.locator('.disp-sw[data-disp="cb"]').click();
  const cbFills = await arrowPaths.evaluateAll((els) => els.map((e) => e.getAttribute('fill')));
  expect(cbFills.length).toBe(2);
  expect(cbFills).not.toEqual(laneInfo.arrowFills);

  // Also verify 375px phone viewport renders with zero errors.
  if ((page.viewportSize()?.width || 1000) < 760) {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(arrowPaths).toHaveCount(2);
  }

  expect(errors, 'no JS or console errors on itinerary.html').toEqual([]);
});

test('parallel lanes keep consistent side around 90-degree corners (Fais Do Do -> Lafayette) with clean arrows', async ({ page, baseURL }) => {
  const errors = collectErrors(page, baseURL);
  await page.goto('/planner.html');
  await expect(page.locator('#map img.leaflet-image-layer, #map .leaflet-sitemap-pane svg').first()).toBeVisible();

  await page.locator('#from').selectOption('faisdodo');
  await page.locator('#to').selectOption('lafayette');
  await expect(page.locator('#result .time')).toBeVisible();
  await expect(page.locator('#map path.route-arrows')).toHaveCount(2);

  // Zoom in twice so the shared Vermilion -> Lafayette 90-degree corner is clearly separated in screen px.
  await page.locator('.leaflet-control-zoom-in').click();
  await page.locator('.leaflet-control-zoom-in').click();
  await page.waitForTimeout(250);

  const check = await page.evaluate(() => {
    const lines = Array.from(document.querySelectorAll('#map path.leaflet-interactive'));
    const arrows = Array.from(document.querySelectorAll('#map path.route-arrows'));
    if (lines.length < 2) return { ok: false, reason: 'fewer than 2 interactive route paths' };

    const sample = (el, n) => {
      const len = el.getTotalLength();
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const p = el.getPointAtLength((len * i) / n);
        pts.push([p.x, p.y]);
      }
      return pts;
    };
    const ptsA = sample(lines[0], 160);
    const ptsB = sample(lines[1], 160);

    // Measure signed lateral offset of B relative to A's forward tangent:
    // cross = tx * (by - ay) - ty * (bx - ax).
    // On Fais Do Do -> Lafayette, the final shared corridor runs NW (tx < 0, ty < 0) on Vermilion
    // then turns right 90 deg to run NE (tx > 0, ty < 0) on Lafayette St.
    const samples = [];
    for (let i = 1; i < ptsA.length - 1; i++) {
      if (i < ptsA.length * 0.55 || i > ptsA.length * 0.94) continue;
      const dx = ptsA[i + 1][0] - ptsA[i - 1][0];
      const dy = ptsA[i + 1][1] - ptsA[i - 1][1];
      const d = Math.hypot(dx, dy);
      if (d < 1e-3) continue;
      const tx = dx / d, ty = dy / d;
      let best = Infinity, bestPt = null;
      for (const b of ptsB) {
        const dist = Math.hypot(b[0] - ptsA[i][0], b[1] - ptsA[i][1]);
        if (dist < best) { best = dist; bestPt = b; }
      }
      if (!bestPt || best < 2 || best > 18) continue;
      const signed = tx * (bestPt[1] - ptsA[i][1]) - ty * (bestPt[0] - ptsA[i][0]);
      samples.push({ i, tx, ty, best, sign: Math.sign(signed) });
    }
    const nwSamples = samples.filter((s) => s.tx < -0.4 && s.ty < -0.4);
    const lastNwIdx = nwSamples.length ? nwSamples[nwSamples.length - 1].i : Infinity;
    const neSamples = samples.filter((s) => s.i > lastNwIdx && s.tx > 0.4 && s.ty < -0.4);
    const nwSigns = nwSamples.map((s) => s.sign);
    const neSigns = neSamples.map((s) => s.sign);
    const nwGaps = nwSamples.map((s) => s.best);
    const neGaps = neSamples.map((s) => s.best);
    const median = (arr) => {
      if (!arr.length) return 0;
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };
    const dominantSign = (arr) => {
      const sum = arr.reduce((a, b) => a + b, 0);
      return sum > 0 ? 1 : sum < 0 ? -1 : 0;
    };
    const arrowSubpaths = arrows.map((a) => ((a.getAttribute('d') || '').match(/M/g) || []).length);
    return {
      ok: true,
      nwCount: nwSigns.length,
      neCount: neSigns.length,
      nwSign: dominantSign(nwSigns),
      neSign: dominantSign(neSigns),
      nwConsistent: nwSigns.length > 0 && nwSigns.every((s) => s === dominantSign(nwSigns)),
      neConsistent: neSigns.length > 0 && neSigns.every((s) => s === dominantSign(neSigns)),
      nwGap: median(nwGaps),
      neGap: median(neGaps),
      arrowSubpaths,
    };
  });

  expect(check.ok, 'two route paths rendered').toBe(true);
  expect(check.nwCount, 'sampled shared NW Vermilion stretch before corner').toBeGreaterThan(4);
  expect(check.neCount, 'sampled shared NE Lafayette stretch after corner').toBeGreaterThan(4);
  expect(check.nwGap, 'parallel separation before corner').toBeGreaterThan(2.5);
  expect(check.neGap, 'parallel separation after corner').toBeGreaterThan(2.5);
  expect(check.nwConsistent, 'consistent lane side along NW stretch').toBe(true);
  expect(check.neConsistent, 'consistent lane side along NE stretch').toBe(true);
  expect(check.nwSign, 'lane side does not flip across the 90-degree corner').toBe(check.neSign);
  expect(check.arrowSubpaths[0], 'first route renders directional arrowheads').toBeGreaterThan(0);
  expect(check.arrowSubpaths[1], 'second route renders directional arrowheads').toBeGreaterThan(0);

  expect(errors, 'no JS or console errors on planner.html').toEqual([]);
});
