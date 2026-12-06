# Fest like the Best

A festival planner for Festival International de Louisiane 2026, presented by LFT Fiber. Patrons pick the sets they want to see, then get a walking plan between stages: when to leave, how much of each set they'll catch, how to handle overlaps, and when to visit merch.

It's plain HTML, CSS and JavaScript with no build step. Python is only needed for the local web server and for regenerating the data files.

## Run it

1. Install **Python 3.8 or newer** if needed (`python --version` on Windows, `python3 --version` on Mac/Linux).
2. In this folder, start the server:
   ```
   python serve.py      # Windows
   python3 serve.py     # Mac / Linux
   ```
3. Open **http://localhost:8765/** (it opens the Lineup page)

An internet connection is needed for the fonts and the Leaflet map library. The map is the festival's own illustrated site map, so there are no map tiles.

| Page | What it is |
|---|---|
| `lineup.html` | Pick sets (grid or list), search, overlap warnings, "already in your schedule" prompt; the round "i" on each set opens the artist's photo, bio and links |
| `itinerary.html` | My day: walking plan, leave-by times, overlap choices, merch suggestion, map, **Share** (the whole plan in a link to email or text; opening one shows that plan and lets the patron use it, add it to their own picks, or go back) |
| `planner.html` | Stage map: walk time between any two stages, all-pairs table |
| `print.html` | Unified **Save & Print** hub: savable **Phone image** PNGs (Lock screen wallpaper with clock clearance & optional "if lost" contact, or full Save card), clean line-item **One-pager** (Time or Stage grouping; days shoulder-to-shoulder on Landscape Letter, stacked cleanly on phones), and **Classic print** B&W Letter sheets (7-stage grid or My picks walking agenda). Opened from Lineup and My Day's **Save / Print** button |
| `phones.html` | All three pages side by side in phone frames, for reviewing the mobile layout |

Language: menu in the top bar (Français, English, Español, Tiếng Việt; English is the default). Link to a language with `?lang=fr`.

## Update the data

The schedule's source of truth is the **Programming Schedule** board in Monday.com. `build_feed.py` reads it (only the columns listed in `feed.config.json`), validates it, and writes `data/schedule.json` + `data/artists.json`, which the pages load at runtime.

- **Preview** (safe, stays on your machine): set `MONDAY_TOKEN` in your terminal, run `python build_feed.py --edition 2027`, open `http://localhost:8765/lineup.html?preview=1`. `data/preview/` is git-ignored.
- **Publish**: on GitHub → Actions → "Sync schedule from Monday" → Run workflow, pick the edition, tick the confirmation. It is refused unless that edition's `public_from` date in `feed.config.json` is set and in the past, so an unannounced lineup cannot reach the public site by accident. Nothing runs on a timer.

### Artist photos, bios and links

Tapping the "i" on a set (Lineup) or an act's name (My day) opens the artist's photo, origin, genre, bio, links and other shows. All of it comes from the **Artist** board in Monday:

1. **Choose the photo**: put it in the **Preferred Photo** column. If that is empty the app uses **Re-sized Band Photo**, then **Band Photo**. Bios come from *Bio (English)*, links from the website / Facebook / Instagram / video columns.
2. **Publish**: run the "Sync schedule from Monday" workflow as above. It downloads each photo, saves a phone-sized JPEG (800 px, under ~150 KB) plus a 3:2 top-centre landscape WebP crop (matching the artist sheet frame) in `assets/artists/`; photos that haven't changed in Monday are not downloaded again, and photos removed in Monday are removed from the site.

An artist without a photo or bio still looks fine (a coloured banner with their initials, "Bio coming soon"). The sync lists them as "No photo yet" / "No English bio yet" so you know what to fill in. Previews (`--edition 2027` without publishing) keep their photos in `data/preview/`, never in git.

| To change… | Edit | Then run |
|---|---|---|
| The schedule | The Programming Schedule / Artist boards in Monday | the "Sync schedule" workflow (or `python build_feed.py --publish` locally) |
| An artist's photo, bio or links | The Artist board in Monday (photo: *Preferred Photo* column) | the "Sync schedule" workflow (resizing photos locally needs `python -m pip install pillow`) |
| Which boards/columns the feed reads, and when an edition may go public | `feed.config.json` | — |
| The schedule, from a spreadsheet instead (fallback) | Replace `assets/schedule.xlsx` (same columns) | `python build_schedule.py` → writes `data/schedule.json` |
| Stage pins, names, colours, display order, merch booths | `locations.json` (list order = stage order everywhere) | `python build_routes.py` → asks the street router for every walk, writes `routes.js` (a check on the map distances) |
| Stage pin positions on the map | `overlay.js` → `stages` (fractions of the poster page); optional `entrances` (where a stage meets the street) | with the server running open `tools/poster-routes.html`, check the routes, click Save (writes `assets/poster-routes.json`) |
| The site map itself (new year's design) | Save the designer's **vector** PDF as `assets/sitemap-vector.pdf`; with the server running open `tools/pdf2svg.html?save=1` (writes `assets/sitemap-raw.svg`) | `python build_sitemap.py` → writes the layered `assets/sitemap.svg`; open `tools/map-images.html?save=1` → writes the lightweight `assets/map/base.webp` + filterable `assets/map/icons.svg`; check layers in `tools/svgview.html?tint=1`; then re-place pins in `overlay.js` and re-save routes with `tools/poster-routes.html` |
| Colours, fonts, logo bar | `brand.css` | — |
| Interface wording / translations | `i18n.js` (one dictionary per language; missing keys fall back to English) | — |

## Offline and home screen

After a patron opens the site once with signal, the whole site is kept on their phone (about 0.6 MB compressed), so it still opens on the festival grounds with no signal. `sw.js` (a "service worker") does this; `common.js` switches it on for every page.

- **Schedule and map data** are fetched fresh whenever there is signal. If no answer comes within about 3.5 seconds, the copy saved on the phone is shown, with a strip at the top: *No signal: showing the schedule saved on this phone (time)*.
- **Everything else** (pages, scripts, the map, fonts, artist photos once seen) opens from the saved copy straight away and is refreshed in the background, so after a deploy patrons get the new version on their next visit.
- **Add to home screen:** `manifest.json` and the icons in `assets/icons/` give it an app icon ("Fest Best") that opens full screen.
- **On this computer it is off** (`localhost`), so edits show at once. To test it, open a page with `?sw=1` (stays on in that browser); `?sw=0` switches it off and clears the saved copies. Stop `serve.py` to see the "no signal" behaviour.
- **Adding a file every page needs:** add it to `CORE` in `sw.js` and raise `VERSION`. The static check fails if a listed file is missing. Changing an existing file needs nothing.

## Checks

Every push to `main` and every pull request runs three automatic checks on GitHub (nothing to install; they run on GitHub's computers). See them at **GitHub → Actions → "Checks"**: green tick = all good, red cross = open the run, and the **Summary** page says what failed in plain words. Dependabot also opens a pull request about once a week when one of the GitHub Actions the workflows use has a newer version; the checks run on that pull request too, so it is safe to merge when green.

| Check | What it does | If it fails |
|---|---|---|
| **Static checks** | Makes sure every Python script still compiles, runs the Python backend unit tests (`tests/test_backend.py`), checks that `data/schedule.json`, `data/artists.json`, `locations.json`, `feed.config.json` and `assets/poster-routes.json` are valid JSON and internally consistent, that every piece of translatable text in the pages has an English entry in `i18n.js`, that the 2027 edition is still embargoed, and that every page saves through `embed.js` (so picks made on the festival website are kept). | The Summary lists each problem with the file and key or set involved. Usually a typo in a data file or a translation key. Run `python tools/check_static.py` locally to see the same report. |
| **Smoke test** | Runs the planning-engine unit tests (`tests/test_plan.js`), then opens the site in a real browser (Playwright + Chromium), picks two Thursday sets on different stages, opens *My day* and confirms the plan shows both stops and a "Leave …" time, with no JavaScript errors. Opens a damaged share link and checks *My day* still shows the plan, before and after a reload. Then opens the printable schedule and checks every set is on it, no text is cut off, it prints one page per day, and *Print my day* lists the picks with leave-by times. Then does the same inside a stand-in for the festival's Squarespace page (see *Embedding*): picks are kept by that page and survive a reload, and My day, the share link, printing and the site's language switch work there. Runs once at desktop size and once at phone size. | Something in the pick → plan → print flow is broken for patrons. The run's *playwright-report* artifact (bottom of the run page) has a screenshot and a step-by-step trace of where it stopped. |
| **Lighthouse (mobile)** | Google's page-quality audit on `lineup.html` and `itinerary.html` as a phone would load them. The Summary shows four scores out of 100: performance, accessibility, best practices and PWA (how close the site is to an installable app). | Only **accessibility below 90** fails the check; the other three are shown for information. The *lighthouse-reports* artifact holds the full HTML reports, each with the list of things to fix. |

The test code lives in `tests/` (Playwright needs Node, but only on GitHub; the app itself still has no build step) and `tools/`. The Monday sync workflow is separate and still runs only when someone presses *Run workflow*.

## Files

- `embed.js`: where picks are saved (this browser, or the festival web page when the planner is embedded there; see *Embedding*); loaded first on every page
- `embed/squarespace-code-block.html`: the code to paste into a Squarespace Code Block; `tools/embed-test.html` tries it on this computer
- `i18n.js`: all interface text in four languages, plus date/time formatting and the language menu
- `common.js`: shared helpers (`FIL.*`): HTML escaping, time parsing, saved-state access, the share-link format (`FIL.plan`, kept after the `#` so it never reaches a server), the stage list with colours, and the brand bar that every page shows
- `plan.js`: shared walking-plan engine (leave-by times, overlap splits, evening alternate routes, shopping detours) used by both `itinerary.html` and `print.html`
- `brand.css`: brand colours (#1984C7 / #542E91 / #F26631), page colour tokens, fonts, base styles, logo bar, title band. Each page's own `<style>` holds only what is specific to that page.
- `site-overlay.js` + `overlay.js`: the map, which is the festival poster (`assets/sitemap.svg`) shown upright with pan/zoom, stage pins, routes along its drawn streets (`assets/poster-routes.json`) and layer toggles (streets, areas, icons & vendors, labels, legend, logo)
- `tools/poster-routes.html`: traces stage-to-stage routes along the streets drawn on the poster and saves them
- `build_sitemap.py`, `tools/pdf2svg.html`, `tools/svgview.html`: turn the designer's vector PDF into the layered SVG and check the result
- `sw.js` + `manifest.json` + `assets/icons/`: offline support and the home-screen app (see *Offline and home screen*)
- `serve.py`: local server that always serves fresh files (no stale cache after a rebuild)
- `build_feed.py` + `feed.config.json`: the Monday.com feed (allowlisted columns, validation, publish gate, artist photos); `.github/workflows/sync-schedule.yml` runs it on demand
- `artist.js`: the "About this artist" sheet shared by Lineup and My day (its styles are at the end of `brand.css`)
- `data/`: the published `schedule.json` and `artists.json`; `data/preview/` holds local previews and is never committed
- `build_schedule.py`, `build_routes.py`: spreadsheet fallback and walking-route builder (standard library only, no installs)
- `assets/`: logo (PDF + PNG), swirl icon, site map PDF, schedule spreadsheet; `assets/artists/` holds the artist photos the sync writes (`sources.json` = which Monday file each came from)
- `tools/pdfview.html`: helper for viewing a PDF page in the browser
- `tools/check_static.py`, `tools/lighthouse_summary.py`, `tests/`: the automatic checks (see *Checks* above); `.github/workflows/checks.yml` runs them, `.github/dependabot.yml` keeps the Actions versions current

## Known open items

- Scène des Jeunes pin is estimated from the site map. Replace it with a real pin in `locations.json`.
- Merch booth pins use their stage's pin. Add exact booth spots if they differ.
- Breabach, Sat 8:45 AM at Fais Do Do looks like a spreadsheet typo (only set before 11 AM).
- Translations are a first draft and need native-speaker review before launch.
- Futura, Ando and Thirsty Script are licensed fonts; free look-alikes (Jost, Saira Condensed, Yellowtail) load unless the real fonts are installed or web-licensed.
- Walking routes use OpenStreetMap streets and don't know about festival fencing or closed gates.
- Picks are saved in each browser (localStorage; on the festival website, by that page), so they don't move between devices.

## Reviewing routes (route editor)

With the server running, open `tools/poster-routes.html`. For each route:

- **Reviewed ✓**: tick it once the route is how people should really walk. The count shows progress ("8 of 21 stage routes reviewed"). If a reviewed route later changes shape by more than 10% (for example after the 2027 map is swapped in), it is marked ⚠ so only those need a second look.
- **Tip for this walk**: a short note ("Cut through the Chase Bank lot"). Ticked *Show this tip to patrons*, it appears on that walk in My Day and on the Stage Map.
- **Alternate routes by day and time**: another way to walk the same pair at certain times, e.g. *Evening · Fri, Sat, Sun · 20:00 to 23:59*, drawn by hand with its own tip. My Day uses it when the walk falls in that window (and its distance for the walking time); the Stage Map lists and draws it.

- **Snap to streets**: for a route drawn by hand with straight hops, keeps the clicks but runs the line along the streets between them.
- **Check all routes**: lists anything worth a look: lines that leave the drawn streets (fine for a real shortcut), bump out or double back, disagree with the street router's distance, start far from their pin, changed since review, or alternates not drawn yet. Click a finding to open that route with the spot circled; the list updates as you fix things. When a line leaves the streets or disagrees with the street router on purpose (a walkway or lot the street data doesn't know, like the diagonal path from FrancoSphere to the Pavillon merch booth), click **It's right**: it stays hidden unless that line later changes by more than 10%.

Automatic routes follow the streets' centre lines and are then pulled taut (as straight as the drawn street allows, keeping clear of its edges), so they don't jog at crossings.

**Walking distances** (and so walking times in My Day, the Stage Map and print) are measured along each drawn line, including the dotted hops from the pins, on the map fitted to real streets. The editor lines the poster's streets up with OpenStreetMap's (`tools/osm-streets.json`) and saves that fit with the routes, so new entrances, shortcuts, shops and alternates all change the distances as soon as you Save. As a check, `python build_routes.py` asks the OpenStreetMap street router for the same walks between the same entrances (writes `routes.js`); *Check all routes* flags big differences, and says when that check is out of date. Run it after saving routes, before publishing. For a new year's map: place the pins, then *Fit the map to real streets again* (and `python tools/fetch_osm_streets.py` if the festival footprint moves).

Save, then ask Claude to publish. Labels in the route list: ✓ reviewed, ⚠ changed since review, ✎ drawn by hand, ⇄ has alternates.

## Embedding in the festival website (Squarespace)

The planner can sit inside a page of festivalinternational.org, so patrons use it without leaving the festival site.

**Put it on a page** (Squarespace admin, a few minutes):

1. Open the page (keep it hidden while testing), **Edit**, add a block, choose **Code** (or **Embed** → Code Snippet).
2. Open [`embed/squarespace-code-block.html`](embed/squarespace-code-block.html) (on GitHub: open the file, then **Raw**), copy all of it and paste it into the block. Leave **Display Source** off. Save.
3. Put the block in its own section at the top of the page. No need to drag the block tall or tweak section padding: when it is the only block in its section, the embed removes Squarespace's extra top/bottom padding and empty grid rows automatically, and resizes itself to fit each day's full schedule (desktop *My Day* and *Stage Map* stay screen-sized so the map stays in view).
4. Look at the page logged out (or in a private window): code blocks don't always run inside the Squarespace editor.

This needs the Business, Core or a higher plan (Squarespace doesn't run JavaScript or frames in Code Blocks on Basic). The festival site is on Squarespace 7.1, so there is no "Ajax loading" setting to switch off.

**How it works**

- The page shows the planner from Cloudflare Pages (`schedule.festivalinternational.org`) in a frame, so planner updates (merged into `main`) reach the festival page within a minute. The code block itself rarely needs to change.
- **Picks are kept by the festival page**: in the browser's storage for festivalinternational.org (keys starting `fil-embed:`), not in the frame. Browsers keep a framed page's own storage apart from everything else, and Safari on iPhone deletes it when Safari closes. Nothing is sent to any server. The planner's own address (`schedule.festivalinternational.org`) keeps its own picks, so someone who used it there starts with an empty plan on the festival page.
- **Share** links point to the festival page (`…/your-page#e=2026&p=…`); opening one shows that plan in the planner there.
- **Print** opens the printable schedule in a new tab with the picks in its address (after `#fil-embed=`). The printout itself carries no web address.
- If the visitor switched the site's language with Weglot, the planner opens in that language (when it has it) and follows later switches.
- Only the festival's own site (any `….festivalinternational.org`), its `….squarespace.com` address and this computer can hold the planner this way (`EMBED_ORIGINS` in `embed.js`). Anywhere else it is the normal planner.
- If the planner ever moves to a different address, change the `PLANNER` line in the code block and paste it again. Picks kept by the festival page stay.

**Try it on this computer**: with `python serve.py` running, open **http://localhost:8765/tools/embed-test.html**, a stand-in for the festival page that runs the same code block (the planner loads from 127.0.0.1, a different site, as on the real page). Add `?sitelang=fr` to start the "site" in French. The checks run the same page (`tests/embed.spec.js`). Developer details are at the top of `embed.js`.

**Mobile app (Grandstand InAppBrowser)**: point the app directly at **`https://schedule.festivalinternational.org/lineup?app=1`** (clean URL without `.html`, avoiding Cloudflare Pages' `308` redirect hop inside mobile WebViews). `?app=1` enables the compact mobile-app header and WebView-safe image saver (`embed.js`), and is remembered in `sessionStorage` across pages.

## Feedback and sharing

- Every page has a slim **Preview** strip with a **Tell us what you think** link. It opens the Monday form "Fest like the Best · Feedback" (ZSandbox → Fest Like The Best folder); each response becomes an item on that board, with the page and language the person came from filled in automatically. The link lives in `common.js` (`FEEDBACK_URL`).
- Link previews (Facebook, iMessage, Slack) use the `og:` tags in each page's `<head>` and `assets/og-image.png`. To redraw the picture, run the server and open `tools/og-image.html`, then Save. After publishing a change, ask Facebook to re-read the link with its Sharing Debugger (developers.facebook.com/tools/debug).
