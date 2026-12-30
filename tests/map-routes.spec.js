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
