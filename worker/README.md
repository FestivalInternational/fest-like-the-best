# Schedule Sync Webhook Relay (`fest-schedule-sync-trigger`)

Tiny Cloudflare Worker that connects Monday.com's **Reporting Panel - Programming** board (`5946082235`) to the GitHub Actions workflow [`.github/workflows/sync-schedule.yml`](../.github/workflows/sync-schedule.yml), so festival staff can update **Fest like the Best** straight from Monday without needing GitHub logins or an LLM.

## How it works

1. On **Reporting Panel - Programming** (`5946082235`), staff change the **Report** (`status`) column on a Fest like the Best row to **`Create Report`**.
2. Monday sends a webhook POST to `https://<worker-url>/hook/<WEBHOOK_SECRET>`.
3. This Worker verifies the secret in constant time, confirms the board/column/item ID and `Create Report` label (ignoring all other rows and ignoring `"Report Created"` / `"Error"` write-backs to prevent loops), and calls GitHub's `workflow_dispatch` API on `sync-schedule.yml`.
4. GitHub Actions runs `build_feed.py` + Pillow photo resizing + `tools/check_static.py`, pushes to `main` (which Cloudflare Pages deploys to `schedule.festivalinternational.org` in ~30–60 s), and writes status/timestamp/warnings back to that Monday item via [`tools/monday_panel_callback.py`](../tools/monday_panel_callback.py).

## One-time deployment (about 5 minutes)

1. **Create the item(s) on Reporting Panel - Programming (`5946082235`):**
   - e.g. `Fest like the Best — Publish Schedule` (note its **Item ID**)
   - *(Optional)* `Fest like the Best — Check Schedule (Dry Run)` (note its **Item ID**)
2. **Put those Item ID(s) into `worker/wrangler.jsonc`** (`PUBLISH_ITEM_ID` and optionally `CHECK_ITEM_ID`).
3. **Create a fine-grained GitHub Personal Access Token** (under the `FestivalInternational` org or an admin account):
   - Repository access: **Only select repositories** → `FestivalInternational/fest-like-the-best`
   - Permissions: **Actions → Read and write** (no code write, no secrets access)
4. **Generate a random webhook secret** (PowerShell: `-join ((1..32) | % { '{0:x2}' -f (Get-Random -Max 256) })`, or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
5. **Deploy & set secrets from `worker/`:**
   ```bash
   npx wrangler login
   npx wrangler secret put WEBHOOK_SECRET
   npx wrangler secret put GITHUB_DISPATCH_TOKEN
   npx wrangler deploy
   ```
6. **Connect the webhook in Monday.com:**
   - Open **Reporting Panel - Programming** → **Integrate** → **Webhooks** → *"When a column changes, send a webhook"*
   - Choose column **Report** (`status`)
   - Webhook URL: `https://fest-schedule-sync-trigger.<your-subdomain>.workers.dev/hook/<WEBHOOK_SECRET>`
   - Monday sends a verification challenge; the Worker echoes it automatically.
7. **(Optional, recommended) Enable Monday status write-back:**
   - Add a repository secret `MONDAY_PANEL_TOKEN` in GitHub (`Settings → Secrets and variables → Actions`) for a user/bot with edit access to **Reporting Panel - Programming** (`5946082235`). Keep `MONDAY_TOKEN` read-only on the Schedule and Artist boards.

## Local unit tests

```bash
node --test worker/tests/test_worker.mjs
```
