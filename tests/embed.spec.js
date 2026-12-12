// Embedded mode: the planner inside a page of the festival website (embed/squarespace-code-block.html,
// tried here on tools/embed-test.html, a stand-in for the Squarespace page). The test page opens on
// http://localhost:<port> and the planner comes from http://127.0.0.1:<port>, a different site, as the
// planner on GitHub Pages is for the real festival page. See embed.js.
// @ts-check
const { test, expect } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');

const toMin = (t) => { const [h, m] = t.split(':'); return +h * 60 + +m; };
const hostPage = (baseURL) => baseURL.replace('127.0.0.1', 'localhost') + '/tools/embed-test.html';

// Two Thursday sets on different stages, the second after the first (taken from the live schedule)
async function twoSets(request, baseURL) {
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const day = schedule.days.find((d) => d.weekday === 'Thursday');
  const sets = schedule.performances.filter((p) => p.date === day.date).sort((a, b) => toMin(a.start) - toMin(b.start));
  const first = sets[0];
  const second = sets.find((p) => p.stage !== first.stage && p.act !== first.act && toMin(p.start) >= toMin(first.end));
  return { day, first, second };
}

// JavaScript errors on the festival page, in the frame and in pages opened from it
function watchErrors(page, baseURL) {
  const errors = [], ours = [baseURL, hostPage(baseURL).replace(/\/tools\/.*$/, '')];
  const watch = (p) => {
    p.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
    p.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const url = msg.location().url || '';
      if (/Failed to load resource/.test(msg.text()) && url && !ours.some((o) => url.startsWith(o))) return; // CDN hiccup
      errors.push('console: ' + msg.text() + (url ? ' (' + url + ')' : ''));
    });
  };
  watch(page);
  page.on('popup', watch);
  return errors;
}

test('embedded: the festival page keeps the picks; My day, share link and print work from the frame', async ({ page, request, baseURL }) => {
  const errors = watchErrors(page, baseURL);
  const { day, first, second } = await twoSets(request, baseURL);
  const PAGE = hostPage(baseURL);
  const planner = page.frameLocator('#fest-like-the-best iframe');

  await page.goto(PAGE);
  await expect(planner.locator('html')).toHaveClass(/fil-embed/);
  await expect(planner.locator('.brand-nav')).toBeVisible();
  await expect(planner.locator('.brand-logo'), 'the site header has the festival logo, the planner does not repeat it').toBeHidden();

  // --- pick two sets inside the frame ---
  await expect(planner.locator('#view [data-id]').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getElementById('fest-like-the-best').classList.contains('fltb-auto'))).toBe(true);
  const dayTab = planner.locator('#days [data-day="' + day.date + '"]');
  // Cross-origin iframe loads & resizes in <100ms with self-hosted assets, inside Chromium's OOPIF click-drop window
  await expect(async () => {
    await dayTab.click();
    await expect(dayTab).toHaveAttribute('aria-selected', 'true', { timeout: 500 });
  }).toPass({ timeout: 5000 });
  for (const p of [first, second]) {
    const set = planner.locator('#view [data-id="' + p.id + '"]');
    await set.scrollIntoViewIfNeeded();
    await set.click();
    await expect(set).toHaveAttribute('aria-pressed', 'true');
  }
  // saved by the festival page, in its own storage...
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('fil-embed:fil-picks') || '[]'));
  expect(kept).toEqual(expect.arrayContaining([first.id, second.id]));
  // ...not in the frame's (which Safari would throw away)
  const frame = page.frames().find((f) => f.url().startsWith(baseURL + '/lineup.html'));
  expect(frame, 'the planner frame').toBeTruthy();
  expect(await frame.evaluate(() => localStorage.getItem('fil-picks'))).toBeNull();

  // --- reload the festival page: the picks come back ---
  await page.reload();
  await expect(planner.locator('#view [data-id]').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getElementById('fest-like-the-best').classList.contains('fltb-auto'))).toBe(true);
  // Cross-origin iframe loads & resizes in <100ms with self-hosted assets, inside Chromium's OOPIF click-drop window
  await expect(async () => {
    await dayTab.click();
    await expect(dayTab).toHaveAttribute('aria-selected', 'true', { timeout: 500 });
  }).toPass({ timeout: 5000 });
  await expect(planner.locator('#view [data-id="' + first.id + '"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(planner.locator('#view [data-id="' + second.id + '"]')).toHaveAttribute('aria-pressed', 'true');

  // --- My day in the frame: both stops ---
  await planner.locator('.brand-nav a[href="itinerary.html"]').click();
  const timeline = planner.locator('#timeline');
  await expect(timeline.locator('.stop:not(.merchstop)')).toHaveCount(2);
  await expect(timeline).toContainText(first.act);

  // --- share link: the festival page's address with the plan after '#' ---
  await planner.locator('#shareBtn').click();
  const link = await planner.locator('#shareLink').inputValue();
  expect(link.startsWith(PAGE + '#e=')).toBe(true);
  await planner.locator('#shareClose').click();

  // --- save / print: a new tab of the planner's site that has the picks (a "print copy") ---
  const [popup] = await Promise.all([page.waitForEvent('popup'), planner.locator('a.print-btn').click()]);
  await expect(popup).toHaveURL(/\/print\.html\?.*view=mine.*#fil-embed=/);
  await expect(popup.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(popup.locator('html')).toHaveClass(/fil-copy/);
  // Default view shows the patron's picks (Phone image on phone, One-pager on desktop)
  await expect(popup.locator('#sheets')).toContainText(second.act);
  // Classic print tab still shows the full walking agenda with picks
  await popup.locator('#fmtClassic').click();
  await expect(popup.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await expect(popup.locator('.ag-stop')).toHaveCount(2);
  await expect(popup.locator('.ag-list')).toContainText(second.act);
  await expect(popup.locator('#sheets'), 'no web address on the printout (saves clutter; Max, 2026-12-04)').not.toContainText(PAGE.replace(/^https?:\/\//, ''));
  expect(await popup.evaluate(() => localStorage.getItem('fil-picks')), 'nothing saved on the planner site itself').toBeNull();
  await popup.close();

  // --- someone opens the shared link: the festival page shows the planner on that plan ---
  await page.evaluate(() => localStorage.clear());   // a different visitor, nothing picked yet
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page, 'the plan is handed to the planner and taken out of the address').toHaveURL(PAGE);
  await expect(planner.locator('#timeline .stop:not(.merchstop)')).toHaveCount(2);
  await expect(planner.locator('#timeline')).toContainText(second.act);
  const now = await page.evaluate(() => JSON.parse(localStorage.getItem('fil-embed:fil-picks') || '[]'));
  expect(now).toEqual(expect.arrayContaining([first.id, second.id]));

  expect(errors, 'no JavaScript errors').toEqual([]);
});

test('embedded: the planner follows the language the visitor picks on the festival site', async ({ page, baseURL }) => {
  const errors = watchErrors(page, baseURL);
  const planner = page.frameLocator('#fest-like-the-best iframe');
  await page.goto(hostPage(baseURL) + '?sitelang=fr');            // site shown in French (Weglot)
  await expect(planner.locator('html')).toHaveAttribute('lang', 'fr');
  await page.locator('#langs [data-lang="en"]').click();           // visitor switches the site to English
  await expect(planner.locator('html')).toHaveAttribute('lang', 'en');
  expect(await page.evaluate(() => localStorage.getItem('fil-embed:fil-lang'))).toBe('en');
  expect(errors, 'no JavaScript errors').toEqual([]);
});

test('another site framing the planner gets the normal planner, not the festival page\'s picks', async ({ page, baseURL }) => {
  // Claims to be the festival test page, but the frame's real parent is a blank page of no site
  const name = 'fil-embed:' + JSON.stringify({ v: 1, origin: hostPage(baseURL).replace(/\/tools\/.*$/, ''), page: hostPage(baseURL), store: { 'fil-picks': '["x"]' } });
  await page.evaluate(([n, src]) => {
    const f = document.createElement('iframe');
    f.id = 'f'; f.name = n; f.src = src; f.style.cssText = 'width:800px;height:600px';
    document.body.appendChild(f);
  }, [name, baseURL + '/lineup.html']);
  const planner = page.frameLocator('#f');
  await expect(planner.locator('.brand-nav')).toBeVisible();
  const frame = page.frames().find((f) => f.url().startsWith(baseURL + '/lineup.html'));
  expect(await frame.evaluate(() => window.name.startsWith('fil-embed:')), 'the frame did get the forged name').toBe(true);
  await expect(planner.locator('html')).not.toHaveClass(/fil-embed/);
  await expect(planner.locator('.brand-logo')).toBeVisible();
});

test('embedded: seamless auto-height eliminates Squarespace padding/whitespace gaps, inner scrollbars, and off-screen modals', async ({ page, request, baseURL }, testInfo) => {
  const errors = watchErrors(page, baseURL);
  const schedule = await (await request.get(baseURL + '/data/schedule.json')).json();
  const wed = schedule.days.find((d) => d.weekday === 'Wednesday');
  const sat = schedule.days.find((d) => d.weekday === 'Saturday');
  const isPhone = testInfo.project.name === 'phone';
  const planner = page.frameLocator('#fest-like-the-best iframe');

  await page.goto(hostPage(baseURL));
  await expect(planner.locator('html')).toHaveClass(/fil-embed-flow/);
  await expect(planner.locator('#view [data-id]').first()).toBeVisible();

  // --- Squarespace 7.1 Fluid Engine trap check: flush under header, no dead whitespace above footer ---
  await expect.poll(async () => page.evaluate(() => {
    const hdr = document.getElementById('header').getBoundingClientRect();
    const ifr = document.querySelector('#fest-like-the-best iframe').getBoundingClientRect();
    const foot = document.querySelector('footer').getBoundingClientRect();
    return { topGap: Math.round(ifr.top - hdr.bottom), bottomGap: Math.round(foot.top - ifr.bottom), h: Math.round(ifr.height) };
  })).toEqual(expect.objectContaining({ topGap: 0, bottomGap: 0 }));

  // --- Switch to Saturday (longest day): grows to fit with ZERO inner vertical scrollbar ---
  await planner.locator('#days [data-day="' + sat.date + '"]').click();
  await expect(planner.locator('#days [data-day="' + sat.date + '"]')).toHaveAttribute('aria-selected', 'true');
  const frame = page.frames().find((f) => f.url().startsWith(baseURL + '/lineup.html'));
  expect(frame, 'lineup frame').toBeTruthy();

  await expect.poll(async () => frame.evaluate(() => {
    const gw = document.querySelector('.grid-wrap');
    return {
      docOverflow: document.documentElement.scrollHeight - window.innerHeight,
      gridOverflow: gw ? gw.scrollHeight - gw.clientHeight : 0,
      h: window.innerHeight
    };
  })).toEqual(expect.objectContaining({ docOverflow: 0, gridOverflow: 0 }));
  const satHeight = await page.evaluate(() => Math.round(document.querySelector('#fest-like-the-best iframe').getBoundingClientRect().height));
  expect(satHeight, 'Saturday schedule expands past one screen').toBeGreaterThan(1000);

  // --- Scroll halfway down Saturday and open an artist Bio dialog: modal appears inside visible viewport ---
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForTimeout(150);
  const bioBtn = planner.locator('#view [data-info]').nth(Math.min(10, (await planner.locator('#view [data-info]').count()) - 1));
  await bioBtn.click();
  await expect(planner.locator('dialog.artist-sheet[open]')).toBeVisible();
  // Wait for any slide-up animation + fresh parent viewport positioning to settle
  await expect.poll(async () => {
    const dlgScreen = await page.evaluate(() => {
      const ifr = document.querySelector('#fest-like-the-best iframe').getBoundingClientRect();
      return { ifrTop: ifr.top, vh: window.innerHeight };
    });
    const dlgLocal = await frame.evaluate(() => {
      const r = document.querySelector('dialog.artist-sheet[open]').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    return {
      topOk: dlgScreen.ifrTop + dlgLocal.top >= 0,
      bottomOk: dlgScreen.ifrTop + dlgLocal.bottom <= dlgScreen.vh + 2
    };
  }).toEqual({ topOk: true, bottomOk: true });
  await planner.locator('dialog.artist-sheet .as-close').click();
  await expect(planner.locator('dialog.artist-sheet[open]')).toHaveCount(0);

  // --- Next/Prev day button at the bottom of Saturday scrolls parent page back to top ---
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(100);
  await planner.locator('#dayNav .day-prev').click();
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeLessThanOrEqual(5);

  // --- Switch to Wednesday (shorter day): iframe shrinks back down cleanly (no 100vh lock-in) ---
  await planner.locator('#days [data-day="' + wed.date + '"]').click();
  await expect(planner.locator('#days [data-day="' + wed.date + '"]')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => page.evaluate(() => Math.round(document.querySelector('#fest-like-the-best iframe').getBoundingClientRect().height)))
    .toBeLessThan(satHeight - 250);
  // Still zero dead whitespace above footer after shrinking
  const afterShrink = await page.evaluate(() => {
    const ifr = document.querySelector('#fest-like-the-best iframe').getBoundingClientRect();
    const foot = document.querySelector('footer').getBoundingClientRect();
    return Math.round(foot.top - ifr.bottom);
  });
  expect(afterShrink, 'no whitespace left below after shrinking to Wednesday').toBe(0);

  // --- Stage Map: desktop stays screen-sized (viewport mode); phone stays in flow mode without vh growth loop ---
  await planner.locator('.brand-nav a[href="planner.html"]').click();
  await expect(planner.locator('#matrix')).toBeVisible();
  if (!isPhone) {
    await expect(planner.locator('html')).not.toHaveClass(/fil-embed-flow/);
    await expect.poll(async () => page.evaluate(() => {
      const box = document.getElementById('fest-like-the-best');
      const ifr = box.querySelector('iframe').getBoundingClientRect();
      return { auto: box.classList.contains('fltb-auto'), fitsViewport: ifr.height <= window.innerHeight + 2 && ifr.height >= 540 };
    })).toEqual({ auto: false, fitsViewport: true });
  } else {
    await expect(planner.locator('html')).toHaveClass(/fil-embed-flow/);
    // Confirm mobile map height settles cleanly (no vh feedback loop)
    const h1 = await page.evaluate(() => Math.round(document.querySelector('#fest-like-the-best iframe').getBoundingClientRect().height));
    await page.waitForTimeout(300);
    const h2 = await page.evaluate(() => Math.round(document.querySelector('#fest-like-the-best iframe').getBoundingClientRect().height));
    expect(Math.abs(h2 - h1), 'mobile Stage Map height is stable (no vh loop)').toBeLessThanOrEqual(4);
  }

  expect(errors, 'no JavaScript errors').toEqual([]);
});

test('mobile app & WebView: compact header, list-only phone view, no list legend, and WebView-safe image save', async ({ page, baseURL }, testInfo) => {
  const isPhone = testInfo.project.name === 'phone';
  const errors = watchErrors(page, baseURL);

  // Pre-seed fil-view = 'grid' to verify phones still force List view and hide the Grid/List toggle
  await page.goto(baseURL + '/lineup.html?app=1');
  await page.evaluate(() => localStorage.setItem('fil-view', JSON.stringify('grid')));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/fil-app/);
  await expect(page.locator('#view [data-id]').first()).toBeVisible();

  if (isPhone) {
    await expect(page.locator('.brand-logo')).toBeHidden();
    await expect(page.locator('.view-seg')).toBeHidden();
    await expect(page.locator('#view .cards').first()).toBeVisible();
    await expect(page.locator('#view .grid-wrap')).toHaveCount(0);
    await expect(page.locator('#legend')).toBeHidden();
    // Compact mobile header leaves the first set card clearly above the fold
    const firstCardTop = await page.locator('#view .card').first().evaluate((el) => Math.round(el.getBoundingClientRect().top));
    expect(firstCardTop, 'first set card visible above the fold on phone').toBeLessThan(480);
  } else {
    // Desktop still keeps Grid view + Grid/List toggle, and hides legend when switched to List view
    await expect(page.locator('.view-seg')).toBeVisible();
    await expect(page.locator('#view .grid-wrap')).toBeVisible();
    await expect(page.locator('#legend')).toBeVisible();
    await page.locator('#viewList').click();
    await expect(page.locator('#legend')).toBeHidden();
    await expect(page.locator('#groupBy')).toBeVisible();
  }

  // Simulate Grandstand's Android WebView (where Web Share files API is unavailable) before opening Save / Print
  await page.addInitScript(() => { Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }); });
  // Navigate to Save / Print in app WebView mode: sessionStorage keeps fil-app/FILWebView active
  await page.locator('#printLink').click();
  await expect(page).toHaveURL(/\/print\.html/);
  await expect(page.locator('html')).toHaveClass(/fil-app/);
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');
  await page.locator('#fmtCard').click();
  await expect(page.locator('#sheets')).toHaveAttribute('data-ready', '1');

  // Preview image uses a data: URL (not blob:) and tapping the button opens full-screen viewer without firing a blob: link click
  const imgSrc = await page.locator('#cardImg').getAttribute('src');
  expect(imgSrc, 'WebView uses data: PNG for long-press safety').toMatch(/^data:image\/png;base64,/);
  await page.evaluate(() => {
    window.__blobClicks = 0;
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (/^(blob|data):/i.test(this.getAttribute('href') || '')) window.__blobClicks++;
      return orig.apply(this, arguments);
    };
  });
  await expect(page.locator('#saveImgBtn')).toContainText(/Full-screen to save/i);
  await page.locator('#saveImgBtn').click();
  await expect(page.locator('#imgFs')).toBeVisible();
  expect(await page.evaluate(() => window.__blobClicks), 'no blob:/data: anchor download triggered in WebView').toBe(0);
  // Tap image toggles bar visibility for clean screenshots; Close dismisses viewer
  await page.locator('#imgFsStage img').first().click();
  await expect(page.locator('#imgFs')).toHaveClass(/bare/);
  await page.locator('#imgFsStage img').first().click();
  await expect(page.locator('#imgFs')).not.toHaveClass(/bare/);
  await page.locator('#imgFsClose').click();
  await expect(page.locator('#imgFs')).toBeHidden();

  expect(errors, 'no JavaScript errors in mobile app / WebView flow').toEqual([]);
});

test('service worker + Cloudflare pretty URLs (308): repeat mobile app open and background HTML refresh work without ERR_FAILED', async ({ page }) => {
  const ROOT = path.join(__dirname, '..');
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
    '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
  };
  let htmlRev = 'rev-1';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    // Mimic Cloudflare Pages pretty URLs: *.html -> 308 -> extensionless (index.html -> /)
    if (p === '/index.html') { res.writeHead(308, { Location: '/' + u.search }); return res.end(); }
    if (/^\/(lineup|itinerary|planner|print)\.html$/.test(p)) {
      res.writeHead(308, { Location: p.replace(/\.html$/, '') + u.search });
      return res.end();
    }
    const rel = p === '/' ? 'index.html'
      : /^\/(lineup|itinerary|planner|print)$/.test(p) ? p.slice(1) + '.html'
      : p.slice(1);
    const full = path.resolve(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404); return res.end('Not found');
    }
    let body = fs.readFileSync(full);
    if (p === '/lineup') {
      body = Buffer.from(body.toString('utf8').replace('</head>', `<meta name="x-rev" content="${htmlRev}"></head>`));
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const errors = watchErrors(page, origin);

  try {
    // 1. First open via *.html?app=1 (follows 308 -> /lineup?app=1&sw=1) and activates sw.js
    await page.goto(origin + '/lineup.html?app=1&sw=1');
    await expect(page).toHaveURL(origin + '/lineup?app=1&sw=1');
    await expect(page.locator('html')).toHaveClass(/fil-app/);
    await expect(page.locator('#view [data-id]').first()).toBeVisible();
    await expect.poll(async () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return !!(reg.active && (await caches.keys()).some((k) => k.startsWith('fil-')));
    })).toBe(true);

    // 2. Navigate away (like leaving FLTB in the mobile app) and return via both *.html?app=1 and clean /lineup?app=1
    await page.goto('about:blank');
    const r2 = await page.goto(origin + '/lineup.html?app=1');
    expect(r2.status(), 'cached *.html navigation succeeds with no redirected-response ERR_FAILED').toBe(200);
    await expect(page.locator('html')).toHaveClass(/fil-app/);
    await expect(page.locator('#view [data-id]').first()).toBeVisible();

    await page.goto('about:blank');
    const r3 = await page.goto(origin + '/lineup?app=1');
    expect(r3.status(), 'clean /lineup?app=1 navigation succeeds').toBe(200);
    await expect(page.locator('html')).toHaveClass(/fil-app/);
    await expect(page.locator('#view [data-id]').first()).toBeVisible();

    // 3. Background HTML refresh still works when navigating via *.html (despite Cloudflare 308 + redirect:'manual')
    htmlRev = 'rev-2';
    await page.goto('about:blank');
    await page.goto(origin + '/lineup.html?app=1');
    // Wait until the background refresh writes rev-2 into the cache
    await expect.poll(async () => page.evaluate(async (url) => {
      const hit = await caches.match(url);
      return hit ? (await hit.text()).includes('content="rev-2"') : false;
    }, origin + '/lineup')).toBe(true);
    await page.goto('about:blank');
    await page.goto(origin + '/lineup.html?app=1');
    await expect(page.locator('meta[name="x-rev"]')).toHaveAttribute('content', 'rev-2');

    // 4. Cache-miss navigation to a 308-redirecting *.html page while SW is active still serves a clean 200 OK
    await page.evaluate(async (url) => {
      for (const k of await caches.keys()) await (await caches.open(k)).delete(url);
    }, origin + '/lineup');
    await page.goto('about:blank');
    const rMiss = await page.goto(origin + '/lineup.html?app=1');
    expect(rMiss.status(), 'cache-miss *.html navigation cleans 308 response instead of failing').toBe(200);
    await expect(page.locator('#view [data-id]').first()).toBeVisible();

    expect(errors, 'no JavaScript errors during 308 + SW navigation').toEqual([]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
