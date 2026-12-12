#!/usr/bin/env python3
"""Write schedule-sync status and summary back to GitHub Step Summary and Monday.com.

Used by .github/workflows/sync-schedule.yml after build_feed.py finishes (or is blocked).
Standard library only (Python 3.8+).

When MONDAY_PANEL_TOKEN is set and --item-id is provided, updates the Reporting Panel item:
  - status ("Report")           -> "Report Created" (success) or "Error" (error)
  - date_1 ("Most Recent Report") -> current UTC date + time (Monday displays in local timezone)
  - link ("Link to Report")     -> live site URL (on publish success) or workflow run URL
  - posts a plain-English Update with counts, photo summary, and any warnings/errors.

If MONDAY_PANEL_TOKEN is not set or --item-id is omitted, Monday write-back is skipped cleanly
while still writing the Markdown job summary to GITHUB_STEP_SUMMARY (when set).
"""
import argparse
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

API = "https://api.monday.com/v2"
API_VERSION = "2025-01"
USER_AGENT = "fest-like-the-best-panel-callback/1.0"
RETRY_HTTP = {429, 500, 502, 503, 504}
DEFAULT_BOARD_ID = "5946082235"  # Reporting Panel - Programming
DEFAULT_SITE_URL = "https://schedule.festivalinternational.org/"
MAX_ERRORS_SHOWN = 20
MAX_WARNINGS_SHOWN = 25


def _urlopen_retry(req, timeout=30, retries=2, backoff=1.5):
    for attempt in range(retries + 1):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            if e.code in RETRY_HTTP and attempt < retries:
                e.close()
                time.sleep(backoff * (2 ** attempt))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, OSError):
            if attempt < retries:
                time.sleep(backoff * (2 ** attempt))
                continue
            raise


def monday_query(token, gql, variables):
    body = json.dumps({"query": gql, "variables": variables}).encode("utf-8")
    req = urllib.request.Request(
        API,
        data=body,
        headers={
            "Authorization": token,
            "API-Version": API_VERSION,
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
    )
    try:
        with _urlopen_retry(req) as resp:
            data = json.load(resp)
    except urllib.error.HTTPError as e:
        raise RuntimeError("Monday API HTTP %s: %s" % (e.code, e.read()[:400]))
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise RuntimeError("Monday API network error: %s" % e)
    if data.get("errors"):
        raise RuntimeError("Monday API error: %s" % json.dumps(data["errors"])[:600])
    return data.get("data") or {}


def load_summary(path):
    if not path or not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def format_report(outcome, mode, edition, summary, changed, message, run_url, site_url):
    """Build (headline, markdown_lines, plain_lines) for GitHub Summary and Monday Update."""
    ed = (summary or {}).get("edition") or edition or "unknown"
    perfs = (summary or {}).get("performances")
    days = (summary or {}).get("days")
    artists = (summary or {}).get("artists")
    photo_summary = (summary or {}).get("photo_summary") or ""
    errors = list((summary or {}).get("errors") or [])
    warnings = list((summary or {}).get("warnings") or [])

    if outcome == "success":
        if mode == "check":
            headline = "Dry run passed for %s (%d sets across %d days, %d artists — nothing published)" % (
                ed, perfs or 0, days or 0, artists or 0)
        elif changed:
            headline = "Published %s schedule to Fest like the Best (%d sets across %d days, %d artists)" % (
                ed, perfs or 0, days or 0, artists or 0)
        else:
            headline = "No changes — live %s schedule already matches Monday (%d sets across %d days, %d artists)" % (
                ed, perfs or 0, days or 0, artists or 0)
    else:
        if errors:
            headline = "Schedule sync blocked for %s (%d error(s) — nothing published)" % (ed, len(errors))
        elif message:
            headline = "Schedule sync stopped for %s: %s" % (ed, message)
        else:
            headline = "Schedule sync failed for %s — see workflow log for details" % ed

    md = ["## Schedule Sync (%s · %s)" % (ed, mode), "", "**%s**" % headline, ""]
    plain = [headline]

    if message and (outcome != "success" or not summary):
        if message not in headline:
            md.append(message)
            md.append("")
            plain.append(message)

    if photo_summary:
        md.append(photo_summary)
        md.append("")
        plain.append(photo_summary)

    if outcome == "success" and mode == "publish" and changed and site_url:
        note = "Cloudflare Pages deploys automatically in ~30–60 seconds (%s)." % site_url
        md.append(note)
        md.append("")
        plain.append(note)

    if errors:
        md.append("### Errors (%d)" % len(errors))
        plain.append("")
        plain.append("Errors (%d):" % len(errors))
        for e in errors[:MAX_ERRORS_SHOWN]:
            md.append("- %s" % e)
            plain.append("• %s" % e)
        if len(errors) > MAX_ERRORS_SHOWN:
            more = "... and %d more error(s) in the workflow log." % (len(errors) - MAX_ERRORS_SHOWN)
            md.append("- %s" % more)
            plain.append(more)
        md.append("")

    if warnings:
        md.append("### Warnings (%d)" % len(warnings))
        plain.append("")
        plain.append("Warnings (%d):" % len(warnings))
        for w in warnings[:MAX_WARNINGS_SHOWN]:
            md.append("- %s" % w)
            plain.append("• %s" % w)
        if len(warnings) > MAX_WARNINGS_SHOWN:
            more = "... and %d more warning(s) in the workflow log." % (len(warnings) - MAX_WARNINGS_SHOWN)
            md.append("- %s" % more)
            plain.append(more)
        md.append("")

    if run_url:
        md.append("[View full GitHub Actions log](%s)" % run_url)
        plain.append("")
        plain.append("Sync log: %s" % run_url)

    return headline, "\n".join(md) + "\n", "\n".join(plain)


def build_column_values(outcome, mode, run_url, site_url, now_utc=None):
    now = now_utc or datetime.datetime.now(datetime.timezone.utc)
    status_label = "Report Created" if outcome == "success" else "Error"
    vals = {
        "status": {"label": status_label},
        "date_1": {"date": now.strftime("%Y-%m-%d"), "time": now.strftime("%H:%M:%S")},
    }
    if outcome == "success" and mode == "publish" and site_url:
        vals["link"] = {"url": site_url, "text": "Open live schedule"}
    elif run_url:
        vals["link"] = {"url": run_url, "text": "View sync log"}
    return vals


def update_monday_panel(token, board_id, item_id, col_values, update_body):
    monday_query(
        token,
        """mutation($board: ID!, $item: ID!, $vals: JSON!) {
          change_multiple_column_values(board_id: $board, item_id: $item, column_values: $vals) { id }
        }""",
        {"board": str(board_id), "item": str(item_id), "vals": json.dumps(col_values)},
    )
    monday_query(
        token,
        """mutation($item: ID!, $body: String!) {
          create_update(item_id: $item, body: $body) { id }
        }""",
        {"item": str(item_id), "body": update_body},
    )


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--outcome", required=True, choices=["success", "error"])
    ap.add_argument("--mode", default="publish", choices=["publish", "check"])
    ap.add_argument("--edition", default="")
    ap.add_argument("--summary-json", default="")
    ap.add_argument("--changed", default="false")
    ap.add_argument("--message", default="")
    ap.add_argument("--message-file", default="")
    ap.add_argument("--run-url", default="")
    ap.add_argument("--site-url", default=DEFAULT_SITE_URL)
    ap.add_argument("--board-id", default=DEFAULT_BOARD_ID)
    ap.add_argument("--item-id", default="")
    args = ap.parse_args(argv)

    msg = args.message.strip()
    if not msg and args.message_file and os.path.isfile(args.message_file):
        try:
            with open(args.message_file, encoding="utf-8") as f:
                msg = f.read().strip()
        except OSError:
            pass

    summary = load_summary(args.summary_json)
    changed = str(args.changed).strip().lower() in ("1", "true", "yes")
    _, md_text, plain_text = format_report(
        args.outcome, args.mode, args.edition, summary, changed, msg, args.run_url, args.site_url
    )

    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a", encoding="utf-8") as f:
            f.write(md_text)

    item_id = (args.item_id or "").strip()
    if not item_id:
        print("No Monday Reporting Panel item ID provided; skipped Monday write-back.")
        return 0
    if not re.match(r"^\d+$", item_id) or not re.match(r"^\d+$", str(args.board_id)):
        print("Invalid board_id (%r) or item_id (%r); skipped Monday write-back." % (args.board_id, item_id))
        return 1

    token = (os.environ.get("MONDAY_PANEL_TOKEN") or "").strip()
    if not token:
        print("MONDAY_PANEL_TOKEN is not set; skipped Monday Reporting Panel status update for item %s." % item_id)
        return 0

    col_values = build_column_values(args.outcome, args.mode, args.run_url, args.site_url)
    try:
        update_monday_panel(token, args.board_id, item_id, col_values, plain_text)
    except RuntimeError as e:
        print("WARNING: Could not update Monday Reporting Panel item %s: %s" % (item_id, e), file=sys.stderr)
        return 1
    print("Updated Monday Reporting Panel item %s -> %s." % (item_id, col_values["status"]["label"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
