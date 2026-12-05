# Fest like the Best — Project Rules for AI Agents

Static web app (plain HTML, CSS, vanilla JS — no framework, no build step) for **Festival International de Louisiane** patrons. See [README.md](README.md) for running locally, data updates, route editing, and embedding, and [CLAUDE.md](CLAUDE.md) for historical notes.

## Product Decisions (do not reopen without asking)
- **Product name / tagline**: **"Fest like the Best"** (brand script next to logo; in page titles).
- **Brand kit**: Blue `#1984C7`, Purple `#542E91`, Orange `#F26631`. Fonts: Futura Bold Italic (headlines), Futura Medium (text), Ando (condensed display), Thirsty Script (accent) — using free web fallbacks Jost, Saira Condensed, Yellowtail.
- **Stage order everywhere**: Internationale, Fais Do Do, Lafayette, Biergarten, FrancoSphere, Pavillon, Scène des Jeunes (driven exclusively by the order in `locations.json`).
- **Contrast**: Stage fills that carry white text must use `FIL.stageInk` / `--stage-ink` (WCAG AA 4.5:1+); tints and borders use `--stage`.
- **Languages**: Menu order is Français first, English (default), Español, Tiếng Việt. All UI text lives in `i18n.js` — never hard-code patron-facing English strings in pages.
- **Shopping checklist**: Three shop kinds (`merch`, `arts`, `monde`), each planned once over the whole festival (`fil-shops`, migrating legacy `fil-merch`). Suggestions never share a break (one shop per break; requires >= 3 min spare, else before first set). Section starts folded on My Day.
- **Overlaps / tight connections**: Patron chooses leave early, split the difference, or stay to the end. Decided overlaps and plain walks fold onto the set card.
- **Duplicate artist prompt**: Picking an artist already in the plan opens "Switch / Keep both / Cancel"; grid blocks show other shows ("Also: …", ✓ = in plan).
- **No scroll/zoom resets**: Changing options, picks, or Swap must not reset scroll position or re-zoom the map.
- **Removed controls**: No crowd-factor slider and no map-layer toggles (walk times use fixed `FIL.crowd` from `locations.json`).
- **Day navigation**: Lineup and My Day end with previous/next day buttons.

## Architecture & Engineering Rules
- **No build step; Python standard library only**: Keep all Python scripts (`build_feed.py`, `build_routes.py`, `build_schedule.py`, `build_sitemap.py`, `serve.py`, `tools/*.py`) compatible with Python 3.8+ standard library (only `build_feed.py` optionally uses Pillow for photo resizing in GitHub Actions).
- **Shared client modules**:
  - `embed.js`: Loads **first in `<head>`** on every app page; provides `FILStore` / `FILEmbed` for standalone `localStorage` or Squarespace parent-page storage (`fil-embed:<key>`). **Never access `localStorage` directly** outside `embed.js` and `phones.html` (enforced by `tools/check_static.py`).
  - `common.js`: Shared `FIL.*` utilities, brand bar, `FIL.walk`, `FIL.ready`, `FIL.loadError`, and `#hash` share-link codec (`FIL.plan.encode/decode`).
  - `plan.js`: Single source of truth for walking-plan calculations, time-of-day alternate route matching, and shop validation (shared by `itinerary.html` and `print.html`).
  - `site-overlay.js` + `overlay.js`: Illustrated poster map (`Leaflet CRS.Simple`, `774×603` poster points, `assets/poster-routes.json`).
  - `artist.js`: Shared "About this artist" sheet (`data/artists.json`).
- **Backwards compatibility for live users**:
  - Never rename `fil-*` storage keys (`fil-picks`, `fil-legmodes`, `fil-legfold`, `fil-shops`, `fil-merch`, `fil-shops-open`, `fil-shop`, `fil-buffer`, `fil-day`, `fil-view`, `fil-listby`, `fil-map-open`, `fil-maplayers`, `fil-name`, `fil-lang`, `fil-embed:*`) or break `#e=…` share links / `#fil-embed=` print copies without a migration.
  - Validate untrusted share-link/storage keys with own-property lookups (`Object.create(null)` / `hasOwnProperty`) so names like `constructor` or `__proto__` can never break pages.

## Data Privacy & Embargo Safety
- **2027 lineup is confidential until announced**:
  - Never set `public_from` for 2027 or remove `"2027"` from `EMBARGOED_EDITIONS` in `tools/check_static.py` without explicit instruction from the festival owner.
  - Never commit `data/preview/`, `HANDOFF.md`, or `.agents/rules/local.md`.
  - Keep `.github/workflows/sync-schedule.yml` manual (`workflow_dispatch`) only.
- **Monday.com allowlist**: Artist and vendor boards contain sensitive personal/payment data. Only read columns explicitly allowlisted in `feed.config.json`.

## Workflow & Verification
- **`main` is live**: Put code changes on a feature branch (prefer a git worktree) and open a Pull Request. Merge only when GitHub Actions `Checks` are green and Max has reviewed.
- **Local verification**:
  - `python tools/check_static.py` — static checks (syntax, JSON, schedule/artist/routes integrity, embargo, i18n, storage).
  - `python -m unittest discover -s tests -p "test_*.py" -v` — Python backend unit tests.
  - `node tests/test_plan.js` — planning engine & share-link unit tests.
  - `python serve.py` (test on `http://127.0.0.1:8765`, not `localhost`, so test picks don't overwrite personal picks) and `npx playwright test` in `tests/` (`FIL_PORT=<port>` for a worktree server).
  - Check mobile layout at 375 px (`phones.html`).
