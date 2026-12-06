# Hosting & Operations Runbook · Fest like the Best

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

- **Dedicated Monday.com viewer token**:
  1. Create a read-only viewer user in Monday.com with access **only** to the Programming Schedule and Artist boards (no access to payment/SSN boards or columns).
  2. Copy that user's API token and save it in GitHub → Repository **Settings** → **Secrets and variables** → **Actions** → `MONDAY_TOKEN` (or run `gh secret set MONDAY_TOKEN`).
  3. Revoke the personal token that was used during beta.
- **GitHub Organization ownership**: Consider moving the repository from a personal account to a Festival International GitHub Organization with at least two admins so access doesn't depend on one person.

---

## 3. Festival-Day Emergency Updates (e.g., Rain Delay or Stage Change)

Updating the live schedule takes about **2 minutes** and requires no coding:

1. Edit the time/stage on the **Programming Schedule** board in Monday.com.
2. Open GitHub → **Actions** → **Sync schedule from Monday** → **Run workflow**.
3. Choose the live edition, tick **I confirm this edition may be public**, and click **Run workflow**.
4. The workflow validates the data, runs `tools/check_static.py`, commits only if valid, and pushes to `main`.
5. Cloudflare Pages deploys `dist/` in ~30–60 seconds, and patrons' devices pick up the updated `data/schedule.json` within 2 minutes (or immediately on reload with signal).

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
