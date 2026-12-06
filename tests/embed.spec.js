// Embedded mode: the planner inside a page of the festival website (embed/squarespace-code-block.html,
// tried here on tools/embed-test.html, a stand-in for the Squarespace page). The test page opens on
// http://localhost:<port> and the planner comes from http://127.0.0.1:<port>, a different site, as the
// planner on GitHub Pages is for the real festival page. See embed.js.
// @ts-check
const { test, expect } = require('@playwright/test');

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
  await planner.locator('#days [data-day="' + day.date + '"]').click();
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
  await planner.locator('#days [data-day="' + day.date + '"]').click();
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
