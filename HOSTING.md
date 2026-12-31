# Hosting & Operations Runbook · Fest Like The Best

Plain-English guide for hosting the planner on a festival-owned address, rotating credentials, handling festival-week schedule updates, and rolling over to a new year.

---

## 1. Recommended Production Hosting: Cloudflare Pages

GitHub Pages is great for beta, but has a 100 GB/month soft bandwidth limit, fixed 10-minute caching, and publishes the entire repository (including PDFs, scripts, and internal docs). **Cloudflare Pages (Free tier)** gives unlimited bandwidth for festival-week traffic spikes, automatic HTTPS, PR preview links, custom caching/security headers (`_headers`), and publishes only the clean `dist/` folder.

### One-time setup (about 10 minutes)

1. **Create a Cloudflare account** (ideally under a shared festival email) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select the `fest-like-the-best` repository and configure:
   - **Production branch**: `main`
   - **Build command**: `python3 tools/build_dist.py`
   - **Build output directory**: `dist`
3. Deploy once and verify the generated `*.pages.dev` preview URL works.
4. **Attach your custom subdomain** (`schedule.festivalinternational.org`):
   - In Cloudflare Pages → **Custom domains** → **Set up a custom domain** → enter `schedule.festivalinternational.org` (choose the **CNAME setup** option, not a full DNS transfer).
   - In **GoDaddy** (DNS for `festivalinternational.org`), add the `CNAME` record Cloudflare shows:
     - Type: `CNAME`
     - Name: `schedule`
     - Value: `<your-project>.pages.dev`
   - Wait a few minutes for SSL to activate automatically.
5. **Point the Squarespace embed and link previews at the new address** (one small PR):
   - Update `PLANNER` in `embed/squarespace-code-block.html` to `https://schedule.festivalinternational.org/` and re-paste the Code Block in Squarespace.
   - Update the `og:url` and `og:image` tags in `index.html`, `lineup.html`, `itinerary.html`, `planner.html`, and `print.html`.
   - *(Note: do this before the 2027 lineup goes public. Standalone users start fresh on the new domain, while picks kept by the festival website stay intact.)*

*(Optional: enable **Cloudflare Web Analytics** on the Pages project for free, cookie-free visitor counts during festival weekend.)*

---

## 2. Long-Term Ownership & Security Checklist

- **Dedicated Monday.com API token (`MONDAY_TOKEN`)**:
  - Monday restricts personal API tokens to paid Member/Admin seats (Viewers and Guests cannot create personal tokens). When ready to move off an Admin personal token, use either a non-admin Member seat that is not invited to private finance/SSN boards, or a Monday Developer App scoped strictly to `boards:read` + `assets:read` (with OAuth token refresh). Save the token in GitHub → Repository **Settings** → **Secrets and variables** → **Actions** → `MONDAY_TOKEN` (or run `gh secret set MONDAY_TOKEN`).
- **Optional Reporting Panel write-back token (`MONDAY_PANEL_TOKEN`)**:
  - Used only by `tools/monday_panel_callback.py` to flip the **Report** status (`Report Created` / `Error`), update **Most Recent Report**, and post a summary Update on **Reporting Panel - Programming** (`5946082235`). Keeping it separate from `MONDAY_TOKEN` ensures the feed reader stays strictly read-only.
- **GitHub ownership**: Repository lives under `FestivalInternational/fest-like-the-best` (enforce 2FA on all accounts with Write access).

---

## 3. Festival-Day Emergency Updates (e.g., Rain Delay or Stage Change)

Updating the live schedule takes about **2 minutes** and requires no coding and no LLM:

### Trigger directly from Monday.com (recommended for staff)

Once the webhook relay in [`worker/`](worker/README.md) is deployed and connected to **Reporting Panel - Programming** (`5946082235`):

1. Edit the time/stage on the **Programming Schedule** board in Monday.com.
2. Open **Reporting Panel - Programming** and change the **Report** status on the **Fest Like The Best — Publish Schedule** row to **`Create Report`**.
3. The Cloudflare Worker triggers GitHub Actions (`sync-schedule.yml`) immediately; Actions validates the data, resizes any changed artist photos, runs `tools/check_static.py`, and pushes to `main`.
4. Cloudflare Pages deploys `dist/` in ~30–60 seconds, and patrons' phones pick up the updated `data/schedule.json` within 2 minutes (or immediately on reload with signal).
5. The workflow flips the Monday row's **Report** status to **`Report Created`** (or **`Error`** if validation blocked it) and posts the full counts and any warnings/errors as an Update on the item.

### Or trigger directly from GitHub (always available as fallback)

1. Edit the time/stage on the **Programming Schedule** board in Monday.com.
2. Open GitHub → **Actions** → **Sync schedule from Monday** → **Run workflow**.
3. Choose **Edition** (`default` uses `default_edition` from `feed.config.json`) and **Mode** (`publish` to go live, or `check` for a dry run on a public edition), tick **I confirm this edition may be public**, and click **Run workflow**.
4. *(Note: because this repository is public, GitHub Actions logs are publicly visible — embargoed editions like `2027` are refused before Monday is queried even in `check` mode. Always preview unannounced lineups locally with `python build_feed.py --edition 2027`.)*

---

## 4. Annual Rollover Checklist (New Festival Year)

1. **Swap in the new year's map PDF**:
   - Save the designer's vector PDF as `assets/sitemap-vector.pdf`.
   - Run `python serve.py` and open `tools/pdf2svg.html?save=1` (writes `assets/sitemap-raw.svg`).
   - Run `python build_sitemap.py` (writes layered `assets/sitemap.svg`), check layers in `tools/svgview.html?tint=1`.
   - Open `tools/map-images.html?save=1` (writes `assets/map/base.webp` + `assets/map/icons.svg`).
   - Re-place pins/shops in `tools/poster-routes.html`, click **Fit the map to real streets again**, review routes, and click **Save**.
   - Run `python build_routes.py` to refresh `routes.js`.
2. **Preview the new lineup safely** (stays on your machine only):
   - Set `MONDAY_TOKEN` locally, run `python build_feed.py --edition <YEAR>`, and inspect `http://localhost:8765/lineup.html?preview=1`.
3. **Go live (when the lineup is officially announced)**:
   - Open one PR updating `feed.config.json` (`public_from` + `default_edition`), `tools/check_static.py` (`EMBARGOED_EDITIONS`), and any year text in `i18n.js` / page `<meta>` tags.
   - Merge once Checks are green, then run **Sync schedule from Monday** for the new edition.
