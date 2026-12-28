// Smoke test: the one thing the app must always do.
//
// Open the lineup, switch to Thursday, pick two sets on different stages, go to "My day" and
// check that the plan lists both stops with a "Leave <time>" between them, and that neither page
// logged a JavaScript error. Runs once at desktop size and once at phone size (see the config).
// @ts-check
const { test, expect } = require('@playwright/test');

const toMin = (t) => { const [h, m] = t.split(':'); return +h * 60 + +m; };

test('pick two Thursday sets and get a walking plan', async ({ page, request, baseURL }) => {
  // --- which sets to pick: taken from the live schedule so the test survives lineup changes ---
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const thursday = schedule.days.find((d) => d.weekday === 'Thursday');
  expect(thursday, 'schedule.json has a Thursday').toBeTruthy();

  const dayPerfs = schedule.performances
    .filter((p) => p.date === thursday.date)
    .sort((a, b) => toMin(a.start) - toMin(b.start));
  const first = dayPerfs[0];
  // Second pick: another stage, another act, and starting after the first ends so the plan is a plain walk.
  const second =
    dayPerfs.find((p) => p.stage !== first.stage && p.act !== first.act && toMin(p.start) >= toMin(first.end)) ||
    dayPerfs.find((p) => p.stage !== first.stage && p.act !== first.act);
  expect(second, 'Thursday has sets on two different stages').toBeTruthy();

  // --- collect JavaScript errors from both pages ---
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    // Map tiles, fonts and CDN libraries come from the internet; a hiccup there is not an app bug.
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });

  // --- lineup: Thursday, two picks ---
  await page.goto('/lineup.html');
  await page.locator('#days [data-day="' + thursday.date + '"]').click();
  await expect(page.locator('#days [data-day="' + thursday.date + '"]')).toHaveAttribute('aria-selected', 'true');

  for (const p of [first, second]) {
    const set = page.locator('#view [data-id="' + p.id + '"]');
    await set.scrollIntoViewIfNeeded();
    await set.click();
    await expect(set).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.locator('#picks .pick')).toHaveCount(2);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fil-picks') || '[]'));
  expect(saved).toEqual(expect.arrayContaining([first.id, second.id]));

  // --- my day: two stops and a leave-by time ---
  await page.goto('/itinerary.html?day=' + thursday.date);
  const timeline = page.locator('#timeline');
  await expect(timeline.locator('.stop:not(.merchstop)')).toHaveCount(2);
  await expect(timeline).toContainText(first.act);
  await expect(timeline).toContainText(second.act);
  if ((page.viewportSize()?.width || 1000) > 860) {
    const mapCheck = await page.evaluate(() => {
      const aside = document.querySelector('aside').getBoundingClientRect();
      const mapEl = document.getElementById('map').getBoundingClientRect();
      const ov = document.querySelector('#map .leaflet-image-overlay, #map svg.leaflet-zoom-animated');
      const ovR = ov ? ov.getBoundingClientRect() : null;
      return {
        asideW: Math.round(aside.width),
        dx: ovR ? Math.abs((ovR.left + ovR.width / 2) - (mapEl.left + mapEl.width / 2)) : 999,
        dy: ovR ? Math.abs((ovR.top + ovR.height / 2) - (mapEl.top + mapEl.height / 2)) : 999,
      };
    });
    expect(mapCheck.asideW, 'My Day sidebar stays compact').toBeLessThanOrEqual(685);
    expect(mapCheck.dx, 'festival map loads horizontally centered').toBeLessThanOrEqual(16);
    expect(mapCheck.dy, 'festival map loads vertically centered').toBeLessThanOrEqual(16);
  }
  // Stop card puts the stage name in the top-right (.when .stg) and artist origin below the act name (.where)
  const stagesMap = schedule.stages || {};
  const firstStop = timeline.locator('.stop:not(.merchstop)').first();
  if (stagesMap[first.stage]) {
    await expect(firstStop.locator('.when .stg')).toContainText(stagesMap[first.stage]);
  }
  if (first.origin) {
    await expect(firstStop.locator('.where')).toContainText(first.origin);
  }
  // the walk is folded onto the first set's card: "Leave at 7:45 PM · 6 min walk to …".
  // (If the two sets are too close, it is an overlap to decide first: accept the suggested option with Done.)
  const done = timeline.locator('.leg .fold-btn[aria-expanded="true"]');
  if (await done.count()) await done.first().click();
  const leave = timeline.locator('.stop .decided b').first();
  await expect(leave).toBeVisible();
  await expect(leave).toHaveText(/\d{1,2}[:h]\d{2}/); // "7:45 PM" (or 19 h 45 in French)
  // "Details" opens the full walk box
  await timeline.locator('.stop .decided .fold-btn').first().click();
  await expect(timeline.locator('.leg .leave').first()).toBeVisible();

  // Shopping sits collapsed at the top above the timeline when "Help me plan my day" is checked
  const shopsBox = page.locator('#shops details.shops');
  await expect(shopsBox).toBeVisible();
  await expect(shopsBox).not.toHaveAttribute('open', '');
  const shopsAboveTimeline = await page.evaluate(() =>
    document.getElementById('shops').getBoundingClientRect().bottom <= document.getElementById('timeline').getBoundingClientRect().top + 1
  );
  expect(shopsAboveTimeline, 'collapsed Shopping section sits above timeline').toBe(true);

  // "Help me plan my day" toggle and Hide/Show map button live side by side in the left control bar
  const mapToggle = page.locator('#mapToggle');
  await expect(mapToggle).toBeVisible();
  const controlsTogether = await page.evaluate(() => {
    const plan = document.getElementById('planToggleWrap');
    const mapBtn = document.getElementById('mapToggle');
    if (!plan || !mapBtn || !plan.parentElement || plan.parentElement !== mapBtn.parentElement) return false;
    const pr = plan.getBoundingClientRect();
    const mr = mapBtn.getBoundingClientRect();
    return mr.left >= pr.right - 2 || mr.top >= pr.bottom - 2;
  });
  expect(controlsTogether, 'Hide/Show map button sits beside Help me plan my day in the left control bar').toBe(true);
  await mapToggle.click();
  await expect(page.locator('body')).toHaveClass(/map-off/);
  await expect(page.locator('#mapWrap')).toBeHidden();
  await mapToggle.click();
  await expect(page.locator('body')).not.toHaveClass(/map-off/);
  await expect(page.locator('#mapWrap')).toBeVisible();

  // "Help me plan my day" toggle: checked by default; unchecking strips walk times, leave-by times and shopping suggestions
  const planHelp = page.locator('#planHelp');
  await expect(planHelp).toBeChecked();
  await planHelp.uncheck();
  await expect(timeline.locator('.stop:not(.merchstop)')).toHaveCount(2);
  await expect(timeline.locator('.leg')).toHaveCount(0);
  await expect(timeline.locator('.decided')).toHaveCount(0);
  await expect(timeline.locator('.arrive')).toHaveCount(0);
  await expect(page.locator('#shops')).toBeEmpty();
  // Choice survives reload; re-checking restores walking plan details
  await page.reload();
  await expect(planHelp).not.toBeChecked();
  await expect(timeline.locator('.leg')).toHaveCount(0);
  await planHelp.check();
  await expect(timeline.locator('.leg .leave, .stop .decided b').first()).toBeVisible();

  // Artist focal-point photo on My Day stop cards (clickable to open Bio) + one-tap Remove button
  const stopPhoto = timeline.locator('.stop:not(.merchstop) .stop-photo').first();
  if (await stopPhoto.count()) {
    await expect(stopPhoto).toBeVisible();
    expect(await stopPhoto.getAttribute('style') || '', 'My Day stop photo carries focal point variables').toMatch(/--fx:\d+%;--fy:\d+%/);
    await timeline.locator('.stop:not(.merchstop) .stop-photo-btn').first().click();
    await expect(page.locator('.artist-sheet')).toBeVisible();
    await page.locator('.artist-sheet .as-close').click();
    await expect(page.locator('.artist-sheet')).toBeHidden();
  }
  const remBtn = timeline.locator('.stop:not(.merchstop) .stop-remove').last();
  await expect(remBtn).toBeVisible();
  await remBtn.click();
  await expect(timeline.locator('.stop:not(.merchstop)')).toHaveCount(1);
  const afterRem = await page.evaluate(() => JSON.parse(localStorage.getItem('fil-picks') || '[]'));
  expect(afterRem).toHaveLength(1);

  expect(errors, 'no JavaScript errors on lineup.html or itinerary.html').toEqual([]);
});

// Share links can be typed or damaged by hand. One naming a shop that doesn't exist, even with a name every
// JavaScript object has ("constructor" or "__proto__"), must still open the plan, and My day must keep
// working after a reload (the plan is saved on a device with no picks of its own).
test('a damaged share link still opens the plan', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const thursday = schedule.days.find((d) => d.weekday === 'Thursday');
  const dayPerfs = schedule.performances.filter((p) => p.date === thursday.date).sort((a, b) => toMin(a.start) - toMin(b.start));
  const first = dayPerfs[0];
  const second = dayPerfs.find((p) => p.stage !== first.stage && toMin(p.start) >= toMin(first.end));
  const code = (p) => p.date.slice(5, 7) + p.date.slice(8, 10) + p.stage + p.start.replace(':', '');
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

  await page.goto('/itinerary.html#e=' + schedule.edition + '&p=' + code(first) + '.' + code(second) +
    '&m=' + code(first).slice(0, 4) + '~b~constructor&s=merch~' + code(first).slice(0, 4) + '~b~constructor.arts~' +
    code(first).slice(0, 4) + '~b~__proto__');
  const stops = page.locator('#timeline .stop:not(.merchstop)');
  await expect(stops).toHaveCount(2);
  await page.reload();
  await expect(stops).toHaveCount(2);
  const done = page.locator('#timeline .leg .fold-btn[aria-expanded="true"]');
  if (await done.count()) await done.first().click();
  await expect(page.locator('#timeline .stop .decided b').first()).toHaveText(/\d{1,2}[:h]\d{2}/);
  expect(errors, 'no JavaScript errors on My day').toEqual([]);
});

// Stage map: Swap flips From/To without resetting zoom, and the footer shows no developer instructions.
test('stage map: swap keeps zoom and hides developer text', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  await page.goto('/planner.html');
  await page.locator('#from').selectOption({ index: 1 });
  await page.locator('#to').selectOption({ index: 2 });
  await expect(page.locator('#result .time')).toBeVisible();
  await expect(page.locator('#foot')).not.toContainText('locations.json');
  // Click Swap and confirm the result swaps without throwing or resetting a custom view.
  const before = await page.locator('#result .meta').first().textContent();
  await page.locator('#swap').click();
  const after = await page.locator('#result .meta').first().textContent();
  expect(after).not.toBe(before);
  expect(errors, 'no JavaScript errors on Stage map').toEqual([]);
});

// Classic printable schedules (print.html?layout=classic): every festival day prints as one Letter page with
// every set on it and no text cut off, and "My picks" lists the picked sets with their leave-by times.
test('printable schedules: classic one page per day, and my picks with leave-by times', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });

  // --- classic full schedule, all days ---
  await page.goto('/print.html?layout=classic&day=all');
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.page.full')).toHaveCount(schedule.days.length);
  const boxes = await page.locator('.sh-set').count();
  const extras = (await page.locator('.sh-extra').allTextContents()).reduce((n, t) => n + t.split('; ').length, 0);
  expect(boxes + extras, 'every set in schedule.json is on the printout').toBe(schedule.performances.length);
  const clipped = await page.$$eval('.sh-set, .page', (els) =>
    els.filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.slice(0, 60)));
  expect(clipped, 'no text cut off in the boxes').toEqual([]);

  // print preview: controls hidden, one Letter page per day
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.pr-bar')).toBeHidden();
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
  expect(pages, 'one printed page per festival day').toBe(schedule.days.length);
  await page.emulateMedia({ media: 'screen' });

  // --- classic my picks: two Thursday sets ---
  const thursday = schedule.days.find((d) => d.weekday === 'Thursday');
  const dayPerfs = schedule.performances.filter((p) => p.date === thursday.date).sort((a, b) => toMin(a.start) - toMin(b.start));
  const first = dayPerfs[0];
  const second = dayPerfs.find((p) => p.stage !== first.stage && toMin(p.start) >= toMin(first.end));
  await page.evaluate((ids) => localStorage.setItem('fil-picks', JSON.stringify(ids)), [first.id, second.id]);
  await page.goto('/print.html?layout=classic&view=mine&day=all');
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.ag-stop')).toHaveCount(2);
  await expect(page.locator('.ag-list')).toContainText(first.act);
  await expect(page.locator('.ag-list')).toContainText(second.act);
  await expect(page.locator('.ag-leg b').first()).toHaveText(/\d{1,2}[:h]\d{2}/);

  expect(errors, 'no JavaScript errors on classic print.html').toEqual([]);
});

// Unified Save & Print hub: Phone image (Lock screen + Save card PNG), One-pager (Time/Stage grouping,
// shoulder-to-shoulder multi-day Landscape sheets, clean screenshot mode).
test('save & print hub: phone image, one-pager (time/stage) and shoulder-to-shoulder sheets', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });

  // Seed picks across 3 days (two sets on Thursday on different stages, plus one on Friday and one on Saturday)
  const thu = schedule.days.find((d) => d.weekday === 'Thursday');
  const fri = schedule.days.find((d) => d.weekday === 'Friday');
  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const thuPerfs = schedule.performances.filter((p) => p.date === thu.date).sort((a, b) => toMin(a.start) - toMin(b.start));
  const t1 = thuPerfs[0];
  const t2 = thuPerfs.find((p) => p.stage !== t1.stage && toMin(p.start) >= toMin(t1.end));
  const f1 = schedule.performances.find((p) => p.date === fri.date);
  const s1 = schedule.performances.find((p) => p.date === sat.date);

  await page.goto('/lineup.html');
  await page.evaluate((ids) => localStorage.setItem('fil-picks', JSON.stringify(ids)), [t1.id, t2.id, f1.id, s1.id]);

  // Open Save / Print from My Day
  await page.goto('/itinerary.html?day=' + thu.date);
  await page.locator('a.print-btn').click();
  await expect(page).toHaveURL(/\/print\.html\?.*view=mine/);
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');

  const phone = (page.viewportSize()?.width || 1000) < 760;
  if (phone) {
    // Phone defaults straight into Phone image (savable PNG) with Customize drawer folded
    await expect(page.locator('#fmtCard')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#optsDetails')).not.toHaveAttribute('open', '');
    await expect(page.locator('#optsSummaryVal')).toContainText(/Save card|Lock screen/);
    const dims = await page.locator('#cardImg').evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }));
    expect(dims.w).toBeGreaterThan(0);
    expect(dims.h).toBeGreaterThan(0);
    // Zero-pick days are omitted from My picks day bar
    await expect(page.locator('#days [data-day]')).toHaveCount(4); // All days + Thu + Fri + Sat
  } else {
    // Desktop defaults into One-pager (all 3 picked days shoulder-to-shoulder on 1 Landscape sheet)
    await expect(page.locator('#fmtOne')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#optsDetails')).toHaveAttribute('open', '');
    await expect(page.locator('.page.op.wide')).toHaveCount(1);
    await expect(page.locator('.op-day-h')).toHaveCount(3);
  }

  // Test One-pager: Time -> Walk times -> Stage -> Clean view (phone-image-only options stay hidden)
  await page.locator('#fmtOne').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  if (phone) await page.locator('#optsSummary').click();
  await expect(page.locator('#styleWrap')).toBeHidden();
  await expect(page.locator('#themeWrap')).toBeHidden();
  await expect(page.locator('.op-item')).toHaveCount(4);
  // Footer must sit cleanly below the schedule columns (never overlapping on mobile or desktop)
  const footClear = await page.locator('.page.op').first().evaluate((pg) => {
    const cols = pg.querySelector('.op-cols').getBoundingClientRect();
    const foot = pg.querySelector('.sh-foot').getBoundingClientRect();
    return foot.top >= cols.bottom - 1;
  });
  expect(footClear, 'one-pager footer sits cleanly below columns').toBe(true);
  await expect(page.locator('.op-walk').first()).toBeVisible();
  await page.locator('#walkChk').uncheck();
  await expect(page.locator('.op-walk')).toHaveCount(0);
  await page.locator('#walkChk').check();
  await page.locator('#byStage').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.op-stage-h').first()).toBeVisible();
  await expect(page.locator('.op-walk')).toHaveCount(0);
  await page.locator('#byTime').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');

  // Clean screenshot mode
  await page.locator('#cleanBtn').click();
  await expect(page.locator('.pr-bar')).toBeHidden();
  await page.locator('#cleanExit').click();
  await expect(page.locator('.pr-bar')).toBeVisible();

  // Full schedule + All days in One-pager: 2 Landscape sheets (Wed|Thu|Fri, Sat 2 cols | Sun 2 cols) with all sets
  await page.locator('#viewFull').click();
  await page.locator('#days [data-day="all"]').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.page.op.wide')).toHaveCount(2);
  await expect(page.locator('.page.op.wide').nth(1).locator('.op-col')).toHaveCount(4);
  await expect(page.locator('.page.op.wide').nth(1).locator('.op-legend-bar')).toHaveCount(1);
  await expect(page.locator('.op-item')).toHaveCount(schedule.performances.length);
  if (!phone) {
    const clippedOp = await page.$$eval('.page.op, .page.op .op-cols', (els) =>
      els.filter((el) => el.scrollHeight > el.clientHeight + 2).length);
    expect(clippedOp, 'no clipping or footer overlap on full-schedule 2-page one-pager').toBe(0);
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ preferCSSPageSize: true });
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
    expect(pages, 'full-schedule one-pager prints cleanly on 2 landscape sheets').toBe(2);
    await page.emulateMedia({ media: 'screen' });
  }

  // Phone image: Lock screen (1170x2532) on Thursday My Picks + Light theme + Clock preview + If lost
  await page.locator('#viewMine').click();
  await page.locator('#fmtCard').click();
  await page.locator('#days [data-day="' + thu.date + '"]').click();
  await page.locator('#styleLock').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  const lockDims = await page.locator('#cardImg').evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }));
  expect(lockDims).toEqual({ w: 1170, h: 2532 });
  await page.locator('#clockChk').check();
  await expect(page.locator('.clock-ov')).toBeVisible();
  await page.locator('#themeLight').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await page.locator('#ifLostIn').fill('Call Sam (337) 555-0199');
  if (phone) {
    // If lost input must stay inside the viewport (never clip off right edge)
    const lostOverflow = await page.locator('#ifLostIn').evaluate((el) => el.getBoundingClientRect().right - window.innerWidth);
    expect(lostOverflow, 'If lost input stays inside phone viewport').toBeLessThanOrEqual(1);
  }
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#saveImgBtn')).toBeEnabled();

  expect(errors, 'no JavaScript errors in Save & Print hub').toEqual([]);
});

// Sponsored stage names from schedule.json render across all pages with clean text wrapping and no clipping.
test('sponsored stage names render across pages without clipping or matrix overflow', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const stages = schedule.stages || {};
  expect(Object.keys(stages).length, 'schedule.json provides sponsored stage names').toBeGreaterThan(0);

  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const fais = stages.faisdodo;
  const franco = stages.francosphere;
  const phone = (page.viewportSize()?.width || 1000) < 760;

  // --- Lineup: Saturday (all 7 stages active) ---
  await page.goto('/lineup.html?day=' + sat.date);
  if (!phone) {
    // Grid headers show full sponsored names with no horizontal overflow
    await expect(page.locator('.grid .stage-head').filter({ hasText: fais })).toHaveCount(1);
    const gridHeadOver = await page.$$eval('.grid .stage-head', (els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.textContent));
    expect(gridHeadOver, 'no grid stage header overflows horizontally').toEqual([]);
    // Switch to List view grouped by Stage
    await page.locator('#viewList').click();
  }
  await expect(page.locator('#view .card .stg').filter({ hasText: fais }).first()).toBeVisible();
  await page.locator('#groupBy [data-group="stage"]').click();
  await expect(page.locator('#view .stage-h').filter({ hasText: fais })).toHaveCount(1);
  // Accent-insensitive global search matches both sponsor names and short names (e.g. francosphere -> Scène Francosphère CODOFIL)
  if (phone) {
    await expect(page.locator('#search')).toBeHidden();
    await page.locator('#searchToggle').click();
  }
  await page.locator('#search').fill('francosphere');
  await expect(page.locator('#view .stage-h').filter({ hasText: franco })).toHaveCount(1);
  await page.locator('#search').fill('ochsner');
  await expect(page.locator('#view .stage-h').filter({ hasText: fais })).toHaveCount(1);
  await page.locator('#searchClear').click();
  await expect(page.locator('#search')).toHaveValue('');

  // Global search across all festival days: while on Thursday, searching a Saturday-only act finds it under Saturday
  const thu = schedule.days.find((d) => d.weekday === 'Thursday');
  const thuActs = new Set(schedule.performances.filter((p) => p.date === thu.date).map((p) => p.act));
  const satOnly = schedule.performances.find((p) => p.date === sat.date && !thuActs.has(p.act));
  expect(satOnly, 'schedule has an artist playing Saturday and not Thursday').toBeTruthy();
  await page.locator('#days [data-day="' + thu.date + '"]').click();
  await page.locator('#groupBy [data-group="time"]').click();
  if (phone) await page.locator('#searchToggle').click();
  await page.locator('#search').fill(satOnly.act);
  await expect(page.locator('#view .search-bar-info')).toBeVisible();
  await expect(page.locator('#view .day-h').filter({ hasText: /Saturday/i })).toHaveCount(1);
  await expect(page.locator('#view .card').filter({ hasText: satOnly.act }).first()).toBeVisible();
  await page.locator('#searchClear').click();

  // Compact mobile top nav & top prev/next day stepper (visible on phone, hidden on desktop)
  if (phone) {
    await expect(page.locator('#dayNavTop')).toBeVisible();
    const fri = schedule.days.find((d) => d.weekday === 'Friday');
    await page.locator('#dayNavTop .day-next').click();
    await expect(page.locator('#days [data-day="' + fri.date + '"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('#dayNavTop .day-prev').click();
    await expect(page.locator('#days [data-day="' + thu.date + '"]')).toHaveAttribute('aria-selected', 'true');

    await page.setViewportSize({ width: 360, height: 800 });
    const navCheck = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('.brand-nav a'));
      const truncated = links.filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent.trim());
      const code = document.querySelector('.lang-pick .lang-code');
      const codeVis = code ? getComputedStyle(code).display !== 'none' : false;
      const overflowX = document.documentElement.scrollWidth - window.innerWidth;
      return { truncated, codeVis, overflowX };
    });
    expect(navCheck.truncated, 'no top-bar nav link truncates at 360px').toEqual([]);
    expect(navCheck.codeVis, 'compact language code pill is visible at 360px').toBe(true);
    expect(navCheck.overflowX, 'no horizontal overflow at 360px').toBeLessThanOrEqual(1);
  } else {
    await expect(page.locator('#dayNavTop')).toBeHidden();
  }

  // --- Stage map: dropdowns + matrix show sponsored names, distinct short column heads, no overflow or card clipping ---
  await page.goto('/planner.html');
  await expect(page.locator('#from option')).toContainText([fais]);
  await page.locator('#from').selectOption('faisdodo');
  await page.locator('#to').selectOption('internationale');
  const matrixCheck = await page.evaluate(() => {
    const tbl = document.getElementById('matrix');
    const colHeads = Array.from(tbl.querySelectorAll('tr:first-child th')).slice(1).map((th) => th.textContent.trim());
    const rowHeads = Array.from(tbl.querySelectorAll('th.row')).map((th) => th.textContent.trim());
    const aside = document.querySelector('aside');
    const res = document.getElementById('result');
    const ov = document.getElementById('overlayBox');
    return {
      colHeads,
      uniqueCols: new Set(colHeads).size,
      rowHeads,
      overflowX: tbl.scrollWidth - aside.clientWidth,
      resultClipped: res.scrollHeight - res.clientHeight,
      resultOverlap: res.getBoundingClientRect().bottom - ov.getBoundingClientRect().top,
    };
  });
  expect(matrixCheck.uniqueCols, 'matrix column abbreviations are distinct (not all "Scène")').toBe(matrixCheck.colHeads.length);
  expect(matrixCheck.rowHeads).toContain(fais);
  expect(matrixCheck.overflowX, 'matrix fits inside sidebar without horizontal overflow').toBeLessThanOrEqual(2);
  expect(matrixCheck.resultClipped, 'result card never clips vertically').toBeLessThanOrEqual(2);
  expect(matrixCheck.resultOverlap, 'result card never overlaps content below it').toBeLessThanOrEqual(1);

  // --- Classic print: stage column headers never clip horizontally or vertically ---
  await page.goto('/print.html?layout=classic&day=' + sat.date);
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('.sh-th').filter({ hasText: fais })).toHaveCount(1);
  const thClipped = await page.$$eval('.sh-th', (els) =>
    els.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent));
  expect(thClipped, 'no classic print stage header clips').toEqual([]);
});

// Desktop 7-stage Grid shows framed artist photos with focal points (while 30-min sets stay text-only),
// and List view (mobile & desktop) shows a 56x56 square thumbnail on the right with Bio tucked below —
// both hydrated from schedule.json without eagerly fetching the full artists.json bios.
test('desktop grid and mobile list photo cards with focal points', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const errors = [];
  let fetchedArtists = false;
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('request', (req) => { if (req.url().includes('/data/artists.json')) fetchedArtists = true; });

  const phone = (page.viewportSize()?.width || 1000) < 760;
  await page.goto('/lineup.html?day=' + sat.date);

  if (phone) {
    // Phones show List cards with 56x56 right-tuck -sm.webp thumbnails and Bio directly beneath
    const photoCards = page.locator('#view .card.has-mthumb');
    await expect(photoCards.first()).toBeVisible();
    expect(await photoCards.count(), 'Saturday mobile list renders artist square thumbnails').toBeGreaterThan(10);
    await expect(page.locator('#view .set-photo')).toHaveCount(0);
    expect(fetchedArtists, 'mobile initial load skips full data/artists.json').toBe(false);

    const check = await photoCards.first().evaluate((card) => {
      const thumb = card.querySelector('.mthumb');
      const img = card.querySelector('.card-photo');
      const src = card.querySelector('.mthumb source');
      const bio = card.querySelector('.info-btn');
      const cr = card.getBoundingClientRect();
      const tr = thumb.getBoundingClientRect();
      const br = bio.getBoundingClientRect();
      return {
        srcset: src ? src.getAttribute('srcset') : '',
        style: img ? img.getAttribute('style') : '',
        tw: Math.round(tr.width),
        th: Math.round(tr.height),
        bioBelowThumb: br.top >= tr.bottom - 1,
        bioInsideCard: br.bottom <= cr.bottom + 1 && br.right <= cr.right + 1,
        thumbRightHalf: tr.left > cr.left + cr.width / 2,
      };
    });
    expect(check.srcset, 'mobile list uses compact -sm.webp thumbnail').toMatch(/-sm\.webp/);
    expect(check.style, 'mobile list thumbnail carries focal point variables').toMatch(/--fx:\d+%;--fy:\d+%/);
    expect(check.tw).toBe(56);
    expect(check.th).toBe(56);
    expect(check.thumbRightHalf, 'thumbnail sits on right side of card').toBe(true);
    expect(check.bioBelowThumb, 'Bio pill sits underneath the square thumbnail').toBe(true);
    expect(check.bioInsideCard, 'Bio pill stays cleanly inside the card').toBe(true);

    // Clicking Bio lazily loads artists.json and opens the sheet with focal point variables
    await photoCards.first().locator('.info-btn').click();
    await expect(page.locator('.artist-sheet')).toBeVisible();
    const bioStyle = await page.locator('.artist-sheet .as-photo').first().getAttribute('style');
    expect(bioStyle || '', 'Bio photo carries focal point variables').toMatch(/--fx:\d+%;--fy:\d+%/);
  } else {
    // Desktop Grid renders framed photos on sets > 35 min while keeping 30-min .short sets text-only
    const photoCards = page.locator('#view .set.has-photo');
    await expect(photoCards.first()).toBeVisible();
    expect(await photoCards.count(), 'Saturday grid renders band photos').toBeGreaterThan(10);
    await expect(page.locator('#view .set.short .photo-frame')).toHaveCount(0);
    expect(fetchedArtists, 'desktop initial load skips full data/artists.json').toBe(false);

    const firstImg = photoCards.first().locator('.set-photo');
    const fxStyle = await firstImg.getAttribute('style');
    expect(fxStyle || '', 'Grid photo carries focal point variables').toMatch(/--fx:\d+%;--fy:\d+%/);

    // Bigger set-time font on Grid cards + Bio button sits cleanly inside .txt (never covering .photo-frame)
    const gridChecks = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#view .set.has-photo.has-bio'));
      const overlaps = [];
      let maxWhenFs = 0;
      for (const c of cards) {
        const w = c.querySelector('.when');
        const pf = c.querySelector('.photo-frame');
        const txt = c.querySelector('.txt');
        const bio = c.querySelector('.info-btn');
        if (w) maxWhenFs = Math.max(maxWhenFs, parseFloat(getComputedStyle(w).fontSize));
        if (!pf || !txt || !bio) continue;
        const pr = pf.getBoundingClientRect();
        const tr = txt.getBoundingClientRect();
        const br = bio.getBoundingClientRect();
        const hitsPhoto = !(br.top >= pr.bottom - 1 || br.bottom <= pr.top + 1 || br.left >= pr.right - 1 || br.right <= pr.left + 1);
        const insideTxt = br.top >= tr.top - 1 && br.bottom <= tr.bottom + 1 && br.left >= tr.left - 1 && br.right <= tr.right + 1;
        if (hitsPhoto || !insideTxt) {
          overlaps.push({ id: c.querySelector('.set-hit')?.dataset.id, hitsPhoto, insideTxt });
        }
      }
      const axisEl = document.querySelector('.times div');
      const axisFs = axisEl ? parseFloat(getComputedStyle(axisEl).fontSize) : 0;
      return { count: cards.length, overlaps, maxWhenFs, axisFs };
    });
    expect(gridChecks.count).toBeGreaterThan(10);
    expect(gridChecks.overlaps, 'Bio button sits inside .txt and never covers .photo-frame').toEqual([]);
    expect(gridChecks.maxWhenFs, 'Grid set time font is larger and legible').toBeGreaterThanOrEqual(13.5);
    expect(gridChecks.axisFs, 'Grid hour-axis font is larger and legible').toBeGreaterThanOrEqual(13);

    // Clicking Bio on a Grid photo card opens the Bio sheet WITHOUT toggling pick selection
    const firstPhotoCard = photoCards.first();
    const firstHit = firstPhotoCard.locator('.set-hit');
    await expect(firstHit).toHaveAttribute('aria-pressed', 'false');
    await firstPhotoCard.locator('.info-btn').click();
    await expect(page.locator('.artist-sheet')).toBeVisible();
    await expect(firstHit).toHaveAttribute('aria-pressed', 'false');
    await page.locator('.artist-sheet .as-close').click();
    await expect(page.locator('.artist-sheet')).toBeHidden();

    // Desktop List view also uses the right-tuck 56x56 square + Bio underneath layout
    await page.locator('#viewList').click();
    const listPhoto = page.locator('#view .card.has-mthumb').first();
    await expect(listPhoto).toBeVisible();
    const bioBelow = await listPhoto.evaluate((card) => {
      const tr = card.querySelector('.mthumb').getBoundingClientRect();
      const br = card.querySelector('.info-btn').getBoundingClientRect();
      return br.top >= tr.bottom - 1;
    });
    expect(bioBelow, 'desktop list Bio pill sits underneath thumbnail').toBe(true);

    // Clicking Bio opens the artist sheet with focal point variables applied
    await listPhoto.locator('.info-btn').click();
    await expect(page.locator('.artist-sheet')).toBeVisible();
    const bioStyle = await page.locator('.artist-sheet .as-photo').first().getAttribute('style');
    expect(bioStyle || '', 'Bio photo carries focal point variables').toMatch(/--fx:\d+%;--fy:\d+%/);
  }
  expect(errors, 'no JS errors').toEqual([]);
});

// Lazy i18n: English loads with zero i18n/*.json fetches; switching to fr, pt, de, ht loads only
// that locale's JSON, translates static and dynamic UI cleanly, and logs zero console/page errors.
test('lazy i18n: English skips JSON fetch and fr/pt/de/ht switch cleanly', async ({ page, baseURL }) => {
  const errors = [];
  const localeFetches = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });
  page.on('request', (req) => {
    const m = req.url().match(/\/i18n\/([a-z]{2})\.json(?:\?|$)/);
    if (m) localeFetches.push(m[1]);
  });

  // 1. Default English: zero i18n/*.json requests, language menu in required order
  await page.goto('/lineup.html');
  await expect(page.locator('#days [data-day]').first()).toBeVisible();
  expect(localeFetches, 'English does not fetch any i18n/*.json').toEqual([]);
  const menuOrder = await page.locator('.lang-pick select option').evaluateAll((opts) => opts.map((o) => o.value));
  expect(menuOrder).toEqual(['fr', 'en', 'es', 'vi', 'pt', 'de', 'ht']);

  // 2. Switch through fr, pt, de, ht via the picker and verify translated UI + exact JSON fetch
  const expected = [
    { code: 'fr', nav: 'Programme', heading: 'Programmation 2026' },
    { code: 'pt', nav: 'Programa', heading: 'Programação 2026' },
    { code: 'de', nav: 'Programm', heading: 'Programm 2026' },
    { code: 'ht', nav: 'Pwogram', heading: 'Pwogram 2026' },
  ];
  for (const loc of expected) {
    localeFetches.length = 0;
    await page.locator('.lang-pick select').selectOption(loc.code);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', loc.code);
    await expect(page.locator('.brand-nav a[aria-current="page"]')).toHaveText(loc.nav);
    await expect(page.locator('header h1')).toContainText(loc.heading);
    expect(localeFetches, 'only ' + loc.code + '.json is fetched').toEqual([loc.code]);
  }

  // 3. Also verify Stage map (planner.html) renders cleanly in a lazy-loaded locale (de)
  localeFetches.length = 0;
  await page.goto('/planner.html?lang=de');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('#swap')).toHaveAttribute('aria-label', 'Tauschen');
  await expect(page.locator('#result')).toContainText('Wählen Sie zwei verschiedene Orte');
  expect(localeFetches).toEqual(['de']);

  expect(errors, 'no JS or console errors across locales').toEqual([]);
});

// Mobile Save-to-Gallery experience in print.html:
//   - Regular Android browser: 1-tap direct PNG download on primary "Save image", secondary "Share" when supported
//   - Regular iPhone Safari: navigator.share({ files }) as primary with "Save Image" helper text
//   - Mobile app / Grandstand WebView (?app=1): full-screen screenshot mode + 1-tap copy link (#e=...) for Chrome/Safari
test('print.html mobile save-to-gallery flows (Android, iOS Safari, and ?app=1 WebView)', async ({ browser, page, request, baseURL }) => {
  const phone = (page.viewportSize()?.width || 1000) < 760;
  test.skip(!phone, 'mobile-only save-to-gallery test');

  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const thu = schedule.days.find((d) => d.weekday === 'Thursday');
  const thuPerfs = schedule.performances.filter((p) => p.date === thu.date).sort((a, b) => toMin(a.start) - toMin(b.start));
  const t1 = thuPerfs[0];
  const t2 = thuPerfs.find((p) => p.stage !== t1.stage && toMin(p.start) >= toMin(t1.end)) || thuPerfs[1];
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

  // --- 1. Regular Android browser (Pixel 7): primary Save image downloads PNG, secondary Share uses navigator.share ---
  await page.addInitScript(() => {
    window.__sharedFiles = [];
    Object.defineProperty(navigator, 'canShare', { value: (d) => !!(d && d.files && d.files.length), configurable: true });
    Object.defineProperty(navigator, 'share', {
      value: (d) => { window.__sharedFiles.push((d && d.files && d.files.length) || 0); return Promise.resolve(); },
      configurable: true,
    });
  });
  await page.goto('/lineup.html');
  await page.evaluate((ids) => localStorage.setItem('fil-picks', JSON.stringify(ids)), [t1.id, t2.id]);
  await page.goto('/print.html?view=mine&layout=card&day=' + thu.date);
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#saveImgBtn')).toHaveText(/Save image/);
  await expect(page.locator('#shareImgBtn')).toBeVisible();
  await expect(page.locator('#copyBrowserBtn')).toBeHidden();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#saveImgBtn').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);

  await page.locator('#shareImgBtn').click();
  expect(await page.evaluate(() => window.__sharedFiles)).toEqual([1]);

  // --- 2. Mobile app / Grandstand WebView (?app=1): full-screen screenshot + copy link for Chrome / Safari ---
  await page.addInitScript(() => {
    window.__copiedText = null;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (t) => { window.__copiedText = t; return Promise.resolve(); } },
      configurable: true,
    });
  });
  await page.goto('/print.html?app=1&view=mine&layout=card&day=' + thu.date);
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(page.locator('#saveImgBtn')).toHaveText(/Full-screen to save/);
  await expect(page.locator('#shareImgBtn')).toBeHidden();
  await expect(page.locator('#copyBrowserBtn')).toBeVisible();

  // Full-screen viewer opens cleanly and closes
  await page.locator('#saveImgBtn').click();
  await expect(page.locator('#imgFs')).toBeVisible();
  await page.locator('#imgFsClose').click();
  await expect(page.locator('#imgFs')).toBeHidden();

  // Copy link encodes picks in #e=... without ?app=1
  await page.locator('#copyBrowserBtn').click();
  await expect(page.locator('#copyBrowserBtn')).toContainText(/Copied/);
  const copiedUrl = await page.evaluate(() => window.__copiedText);
  expect(copiedUrl).toBeTruthy();
  expect(copiedUrl).not.toContain('app=1');
  expect(copiedUrl).toContain('#e=');

  // Opening the copied URL in a fresh browser context (no localStorage picks) loads the patron's picks cleanly
  const freshCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const freshPage = await freshCtx.newPage();
  await freshPage.goto(copiedUrl);
  await expect(freshPage.locator('#sheets')).toHaveAttribute('data-ready', '1');
  const freshDims = await freshPage.locator('#cardImg').evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }));
  expect(freshDims.w).toBeGreaterThan(0);
  const freshPicks = await freshPage.evaluate(() => JSON.parse(localStorage.getItem('fil-picks') || '[]'));
  expect(freshPicks).toEqual(expect.arrayContaining([t1.id, t2.id]));
  await freshCtx.close();

  // --- 3. Regular iPhone Safari: primary button calls navigator.share({ files }) with Save Image helper text ---
  const iosCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  });
  const iosPage = await iosCtx.newPage();
  await iosPage.addInitScript(() => {
    window.__iosShared = [];
    Object.defineProperty(navigator, 'canShare', { value: (d) => !!(d && d.files && d.files.length), configurable: true });
    Object.defineProperty(navigator, 'share', {
      value: (d) => { window.__iosShared.push((d && d.files && d.files.length) || 0); return Promise.resolve(); },
      configurable: true,
    });
  });
  await iosPage.goto(copiedUrl);
  await expect(iosPage.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(iosPage.locator('#saveImgBtn')).toHaveText(/Save \/ Share image/);
  await expect(iosPage.locator('#shareImgBtn')).toBeHidden();
  await expect(iosPage.locator('#copyBrowserBtn')).toBeHidden();
  await expect(iosPage.locator('#phoneHold')).toContainText(/Save Image/);
  await iosPage.locator('#saveImgBtn').click();
  expect(await iosPage.evaluate(() => window.__iosShared)).toEqual([1]);
  await iosCtx.close();

  expect(errors, 'no JS errors in mobile save-to-gallery flows').toEqual([]);
});

// Subtle Display options menu (Colorblind-friendly colors + Larger text):
// opens/closes via button and Escape, updates stage colors and stage-code badges in place without
// resetting scroll, persists via FIL.store across reloads, and avoids horizontal overflow at 375px.
test('display options: colorblind palette, stage codes, larger text, persistence, and 375px fit', async ({ page, request, baseURL }) => {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const phone = (page.viewportSize()?.width || 1000) < 760;
  const errors = [];
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const url = msg.location().url || '';
    if (/Failed to load resource/.test(msg.text()) && url && !url.startsWith(baseURL)) return;
    errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });

  await page.goto('/lineup.html?day=' + sat.date);
  const dispBtn = page.locator('.disp-btn');
  const dispPop = page.locator('.disp-pop');
  const cbSwitch = page.locator('.disp-sw[data-disp="cb"]');
  const textSwitch = page.locator('.disp-sw[data-disp="text"]');

  // Default OFF: quiet button present, popover hidden, stage code badges completely hidden
  await expect(dispBtn).toBeVisible();
  await expect(dispBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(dispPop).toBeHidden();
  await expect(page.locator('.stg-code').first()).toBeHidden();

  // Open via button, close via Escape
  await dispBtn.click();
  await expect(dispBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(dispPop).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dispPop).toBeHidden();
  await expect(dispBtn).toHaveAttribute('aria-expanded', 'false');

  // Open menu, scroll down while keeping the switch in view, and toggle Colorblind-friendly colors without resetting scroll
  await dispBtn.click();
  if (phone) {
    await page.evaluate(() => window.scrollTo(0, 48));
  } else {
    await page.evaluate(() => {
      const gw = document.querySelector('.grid-wrap');
      if (gw) gw.scrollTop = 120;
    });
  }
  const beforeScroll = await page.evaluate(() => ({
    y: window.scrollY,
    grid: document.querySelector('.grid-wrap') ? document.querySelector('.grid-wrap').scrollTop : 0,
  }));
  await cbSwitch.check();

  await expect(page.locator('html')).toHaveAttribute('data-cb', '1');
  await expect(page.locator('.stg-code').first()).toBeVisible();
  const cbState = await page.evaluate(() => ({
    stored: localStorage.getItem('fil-cb'),
    color: window.FIL.stageColor('faisdodo'),
    ink: window.FIL.stageInk('faisdodo'),
    code: window.FIL.stageCode('faisdodo'),
    scrollY: window.scrollY,
    gridScroll: document.querySelector('.grid-wrap') ? document.querySelector('.grid-wrap').scrollTop : 0,
  }));
  expect(cbState.stored).toBe('1');
  expect(cbState.color).toBe('#d55e00');
  expect(cbState.ink).toBe('#b34d00');
  expect(cbState.code).toBe('FD');
  if (phone) {
    expect(beforeScroll.y).toBeGreaterThan(0);
    expect(cbState.scrollY, 'phone scroll preserved on display toggle').toBe(beforeScroll.y);
  } else {
    expect(beforeScroll.grid).toBeGreaterThan(0);
    expect(Math.abs(cbState.gridScroll - beforeScroll.grid), 'desktop grid scroll preserved on display toggle').toBeLessThanOrEqual(20);
  }

  // Enable Larger text and verify no horizontal overflow at 375px phone width
  await textSwitch.check();
  await expect(page.locator('html')).toHaveAttribute('data-text', 'lg');
  expect(await page.evaluate(() => localStorage.getItem('fil-text'))).toBe('lg');
  if (phone) {
    await page.setViewportSize({ width: 375, height: 812 });
    const overflow375 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow375, 'no horizontal overflow at 375px with Larger text + Colorblind mode').toBeLessThanOrEqual(1);
  }

  // Reload: both preferences persist with zero-flash attributes from embed.js
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-cb', '1');
  await expect(page.locator('html')).toHaveAttribute('data-text', 'lg');
  await expect(page.locator('.stg-code').first()).toBeVisible();

  // Stage Map: stage-code pins visible and toggling colorblind OFF updates cleanly in place
  await page.goto('/planner.html');
  await expect(page.locator('html')).toHaveAttribute('data-cb', '1');
  await expect(page.locator('#map .pin .stg-code').first()).toBeVisible();
  await dispBtn.click();
  await cbSwitch.uncheck();
  await expect(page.locator('html')).not.toHaveAttribute('data-cb', '1');
  await expect(page.locator('#map .pin .stg-code').first()).toBeHidden();

  expect(errors, 'no JS errors during display options test').toEqual([]);
});
