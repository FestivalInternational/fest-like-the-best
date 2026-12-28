#!/usr/bin/env python3
"""Static checks for Fest like the Best. Standard library only; run from anywhere:

    python tools/check_static.py

What it checks (each line of output says OK or FAIL):
  1. Every *.py file compiles (catches syntax errors before the sync workflow trips on them).
  2. The data/config files parse as JSON, the schedule is internally consistent (every set has a
     known stage, a date from the days list, and ends after it starts), the 2027 edition stays
     embargoed (public_from null) and nothing under data/preview/ is committed. Every artist photo
     named in data/artists.json exists under assets/artists/, and every artist link is http(s).
  3. Every data-i18n* key used in the pages exists in the English dictionary in i18n.js
     (English is the fallback, so a key missing there shows up to patrons as the raw key).
     Keys that other languages have but English lacks are reported as warnings.
  4. Saving goes through embed.js: every page loads it in <head>, and no other file of the planner
     touches localStorage directly (otherwise picks made in the planner embedded in the festival
     website would be lost: there the festival page keeps them, see embed.js).

Exit code 1 if any check fails, so GitHub Actions marks the run red.
"""
import importlib.util
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSON_FILES = ["data/schedule.json", "data/artists.json", "data/photo-focus.json", "locations.json", "feed.config.json", "assets/poster-routes.json"]
PAGES = ["lineup.html", "itinerary.html", "planner.html", "print.html", "common.js", "plan.js", "card.js", "artist.js"]  # common.js injects the brand bar
PHOTO_MAX_BYTES = 250 * 1024  # artist photos are resized to ~150 KB by build_feed.py; warn well above that
EMBARGOED_EDITIONS = ["2027"]  # must keep public_from = null until the lineup is announced
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".lighthouseci"}

failures = []
warnings = []


def ok(msg):
    print("OK    " + msg)


def fail(msg):
    failures.append(msg)
    print("FAIL  " + msg)


def warn(msg):
    warnings.append(msg)
    print("WARN  " + msg)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def to_min(t):
    h, m = t.split(":")
    return int(h) * 60 + int(m)


# ---------- 1. Python compiles ----------
def check_python():
    count = 0
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if not name.endswith(".py"):
                continue
            rel = os.path.relpath(os.path.join(dirpath, name), ROOT).replace(os.sep, "/")
            count += 1
            try:
                compile(read(rel), rel, "exec")
            except SyntaxError as e:
                fail("%s does not compile: line %s: %s" % (rel, e.lineno, e.msg))
    ok("%d Python files compile" % count)


# ---------- 2. JSON + data consistency ----------
def check_json():
    docs = {}
    for rel in JSON_FILES:
        try:
            docs[rel] = json.loads(read(rel))
            ok("%s is valid JSON" % rel)
        except FileNotFoundError:
            fail("%s is missing" % rel)
        except ValueError as e:
            fail("%s is not valid JSON: %s" % (rel, e))

    sched = docs.get("data/schedule.json")
    locs = docs.get("locations.json")
    cfg = docs.get("feed.config.json")

    if isinstance(sched, dict) and isinstance(locs, dict):
        stage_ids = set(l.get("id") for l in locs.get("locations", []))
        days = set(d.get("date") for d in sched.get("days", []))
        perfs = sched.get("performances", [])
        problems = []
        for p in perfs:
            pid = p.get("id", "?")
            if p.get("stage") not in stage_ids:
                problems.append("%s: unknown stage %r" % (pid, p.get("stage")))
            if p.get("date") not in days:
                problems.append("%s: date %r is not in the days list" % (pid, p.get("date")))
            try:
                if to_min(p.get("end")) <= to_min(p.get("start")):
                    problems.append("%s: ends (%s) before it starts (%s)" % (pid, p.get("end"), p.get("start")))
            except (AttributeError, ValueError):
                problems.append("%s: bad start/end time %r-%r" % (pid, p.get("start"), p.get("end")))
        if not perfs:
            problems.append("schedule has no performances")
        if not days:
            problems.append("schedule has no days")
        stages_map = sched.get("stages")
        if stages_map is not None:
            if not isinstance(stages_map, dict):
                problems.append("schedule stages field must be an object")
            else:
                for sid, sname in stages_map.items():
                    if sid not in stage_ids:
                        problems.append("stages: unknown stage id %r" % (sid,))
                    elif not isinstance(sname, str) or not sname.strip():
                        problems.append("stages: empty or non-string name for %r" % (sid,))
        photos_idx = sched.get("photos")
        if photos_idx is not None:
            if not isinstance(photos_idx, dict):
                problems.append("schedule photos field must be an object")
            else:
                for aid, rec in photos_idx.items():
                    if not isinstance(rec, dict):
                        problems.append("photos[%r]: expected object" % (aid,))
                        continue
                    for field in ("jpg", "webp", "thumb", "sm"):
                        p_url = rec.get(field) or ""
                        if not p_url:
                            continue
                        if not re.match(r"^assets/artists/[A-Za-z0-9_.-]+(?:\?v=[A-Za-z0-9_.-]+)?$", p_url):
                            problems.append("photos[%s].%s %r is not in assets/artists/" % (aid, field, p_url))
                        elif not os.path.isfile(os.path.join(ROOT, p_url.split("?", 1)[0])):
                            problems.append("photos[%s].%s %s is missing" % (aid, field, p_url.split("?", 1)[0]))
                    fxy = rec.get("focus")
                    if fxy is not None:
                        if (not isinstance(fxy, list) or len(fxy) != 2 or
                                not all(isinstance(v, (int, float)) and 0 <= v <= 100 for v in fxy)):
                            problems.append("photos[%s]: invalid focus %r" % (aid, fxy))
        if problems:
            for msg in problems[:20]:
                fail("schedule: " + msg)
            if len(problems) > 20:
                fail("schedule: ... and %d more" % (len(problems) - 20))
        else:
            ok("schedule: %d sets over %d days, all on known stages with sane times" % (len(perfs), len(days)))

    arts = docs.get("data/artists.json")
    if isinstance(arts, dict):
        problems, photos, big = [], 0, []
        for aid, a in (arts.get("artists") or {}).items():
            for kind, url in (a.get("links") or {}).items():
                if not str(url).lower().startswith(("http://", "https://")):
                    problems.append("%s: %s link is not http(s): %r" % (a.get("name", aid), kind, url))
            for field in ("photo", "photo_webp", "photo_thumb", "photo_sm"):
                photo = a.get(field) or ""
                if not photo:
                    continue
                if field == "photo":
                    photos += 1
                if not re.match(r"^assets/artists/[A-Za-z0-9_.-]+(?:\?v=[A-Za-z0-9_.-]+)?$", photo):
                    problems.append("%s: %s %r is not in assets/artists/" % (a.get("name", aid), field, photo))
                else:
                    disk_photo = photo.split("?", 1)[0]
                    full_photo = os.path.join(ROOT, disk_photo)
                    if not os.path.isfile(full_photo):
                        problems.append("%s: %s %s is missing (re-run the sync)" % (a.get("name", aid), field, disk_photo))
                    elif os.path.getsize(full_photo) > PHOTO_MAX_BYTES:
                        big.append("%s (%d KB)" % (disk_photo, os.path.getsize(full_photo) // 1024))
            focus = a.get("focus")
            if focus is not None:
                if (not isinstance(focus, list) or len(focus) != 2 or
                        not all(isinstance(v, (int, float)) and 0 <= v <= 100 for v in focus)):
                    problems.append("%s: invalid focus %r (expected [x, y] in 0..100)" % (a.get("name", aid), focus))
            focus_src = a.get("focus_src")
            if focus_src is not None and focus_src not in ("manual", "face", "default"):
                problems.append("%s: invalid focus_src %r" % (a.get("name", aid), focus_src))
        for msg in problems:
            fail("artists: " + msg)
        for msg in big:
            warn("artists: photo larger than %d KB, slow on phones: %s" % (PHOTO_MAX_BYTES // 1024, msg))
        if not problems:
            ok("artists: %d artists, %d photos present in assets/artists/, all links http(s)" % (len(arts.get("artists") or {}), photos))

    # Lighter map assets (made by tools/map-images.html?save=1)
    map_info_path = os.path.join(ROOT, "assets", "map", "info.json")
    if os.path.isfile(map_info_path):
        try:
            minfo = json.loads(read("assets/map/info.json"))
            for key in ("base", "icons"):
                rel = minfo.get(key)
                if not rel or not os.path.isfile(os.path.join(ROOT, rel)):
                    fail("map: assets/map/info.json references missing file %r" % (rel,))
            ok("map: WebP base (%d KB) and vector icons layer present" % (
                os.path.getsize(os.path.join(ROOT, minfo["base"])) // 1024))
        except (ValueError, KeyError, OSError) as e:
            fail("map: assets/map/info.json is invalid: %s" % e)
    else:
        fail("map: assets/map/info.json is missing (run tools/map-images.html?save=1)")

    pr = docs.get("assets/poster-routes.json")
    if isinstance(pr, dict) and isinstance(locs, dict):
        stage_ids = [l.get("id") for l in locs.get("locations", []) if l.get("id")]
        stage_set = set(stage_ids)
        routes_map = pr.get("routes") or {}
        metres_map = pr.get("metres") or {}
        problems, undrawn = [], []
        for i, a in enumerate(stage_ids):
            for b in stage_ids[i + 1:]:
                has_line = (a + "|" + b) in routes_map or (b + "|" + a) in routes_map
                m = metres_map.get(a + "|" + b, metres_map.get(b + "|" + a))
                if not has_line:
                    problems.append("missing stage route %s <-> %s" % (a, b))
                if not isinstance(m, (int, float)) or m <= 0:
                    problems.append("missing/invalid metres for %s <-> %s" % (a, b))
        for s in pr.get("shops") or []:
            sid, kind, near = s.get("id"), s.get("kind"), s.get("near")
            if not sid or not re.match(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", str(sid)):
                problems.append("invalid shop id %r" % (sid,))
            if kind not in ("merch", "arts", "monde"):
                problems.append("shop %s has unknown kind %r" % (sid, kind))
            if near not in stage_set:
                problems.append("shop %s near unknown stage %r" % (sid, near))
            for st in stage_ids:
                if (st + "|" + str(sid)) not in metres_map and (str(sid) + "|" + st) not in metres_map:
                    problems.append("missing walk distance %s <-> %s" % (st, sid))
        for pair, alts in (pr.get("alts") or {}).items():
            for alt in alts or []:
                pts = alt.get("points")
                if not pts or len(pts) < 2:
                    undrawn.append("%s (%s)" % (pair, alt.get("label") or alt.get("id") or "unnamed"))
        if problems:
            for msg in problems[:20]:
                fail("poster-routes: " + msg)
            if len(problems) > 20:
                fail("poster-routes: ... and %d more" % (len(problems) - 20))
        else:
            ok("poster-routes: all %d stage pairs and %d shops have routes and distances" % (
                len(stage_ids) * (len(stage_ids) - 1) // 2, len(pr.get("shops") or [])))
        for msg in undrawn:
            warn("poster-routes: alternate route not drawn yet: %s" % msg)
        try:
            rjs = read("routes.js")
            rm = re.search(r'"built"\s*:\s*"([^"]+)"', rjs)
            if rm and pr.get("built") and rm.group(1) < pr["built"]:
                warn("routes.js (%s) is older than assets/poster-routes.json (%s) — run python build_routes.py" % (rm.group(1), pr["built"]))
        except OSError:
            fail("routes.js is missing")

    if isinstance(cfg, dict):
        for ed in EMBARGOED_EDITIONS:
            pf = cfg.get("editions", {}).get(ed, {}).get("public_from")
            if pf is None:
                ok("feed.config.json: edition %s is still embargoed (public_from is null)" % ed)
            else:
                fail("feed.config.json: edition %s has public_from=%r. The lineup is confidential until it is "
                     "announced; once it is, remove %s from EMBARGOED_EDITIONS in tools/check_static.py" % (ed, pf, ed))

    try:
        out = subprocess.run(["git", "ls-files", "data/preview"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        tracked = out.split()
        if tracked:
            fail("data/preview/ is committed (%d files). Preview builds must never be in git." % len(tracked))
        else:
            ok("data/preview/ is not committed")
    except (OSError, subprocess.CalledProcessError):
        warn("git not available, skipped the data/preview/ check")


# ---------- 3. i18n keys ----------
PLACEHOLDER_RE = re.compile(r"\{(\w+)\}")
# Keys whose non-English translations intentionally substitute unit/padding placeholders
# supplied by the caller (e.g. metric {m}/{mi} instead of US {ft}, or {mm} instead of {m}).
PLACEHOLDER_ALIASES = {
    "dur_hm": ({"m", "mm"},),
    "it_walk_arrive": ({"ft", "m"},),
    "pl_meta": ({"ft", "m", "mi"},),
}


def parse_en_dict(src):
    """Parse key -> string value from the `D.en = { ... };` block in i18n.js."""
    m = re.search(r"^\s*D\.en\s*=\s*\{(.*?)^\s*\};", src, re.S | re.M)
    if not m:
        return None
    body = re.sub(r"//[^\n]*", "", m.group(1))
    entries = {}
    for km in re.finditer(r"([A-Za-z_][A-Za-z0-9_]*)\s*:\s*'((?:[^'\\]|\\.)*)'", body):
        val = km.group(2).replace("\\'", "'").replace("\\\\", "\\")
        entries[km.group(1)] = val
    return entries


def placeholders_match(key, en_val, loc_val):
    en_ph = set(PLACEHOLDER_RE.findall(en_val))
    loc_ph = set(PLACEHOLDER_RE.findall(loc_val))
    if en_ph == loc_ph:
        return True
    alias_groups = PLACEHOLDER_ALIASES.get(key)
    if not alias_groups:
        return False
    # Normalize each alias group to a canonical sentinel if at least one token from that group appears
    def norm(phs):
        out = set()
        for p in phs:
            mapped = p
            for gi, grp in enumerate(alias_groups):
                if p in grp:
                    mapped = "__alias_%d__" % gi
                    break
            out.add(mapped)
        return out
    return norm(en_ph) == norm(loc_ph)


def check_i18n():
    src = read("i18n.js")
    en = parse_en_dict(src)
    if not en:
        fail("i18n.js: could not find the English dictionary (D.en = { ... };)")
        return
    en_keys = set(en.keys())
    used = {}
    for rel in PAGES:
        for key in re.findall(r"data-i18n(?:-html|-ph|-aria|-title)?=\"([A-Za-z0-9_]+)\"", read(rel)):
            used.setdefault(key, set()).add(rel)
    missing = sorted(k for k in used if k not in en_keys)
    for k in missing:
        fail("i18n: key %r used in %s is not in the English dictionary" % (k, ", ".join(sorted(used[k]))))
    if not missing:
        ok("i18n: all %d data-i18n keys used in %s exist in English (%d keys)" % (len(used), ", ".join(PAGES), len(en_keys)))

    # Validate every non-English language listed in LANGS and every i18n/*.json file
    langs_m = re.search(r"var LANGS = \[(.*?)\];", src, re.S)
    declared = [c for c in re.findall(r"code:\s*'([a-z]{2})'", langs_m.group(1)) if c != "en"] if langs_m else []
    i18n_dir = os.path.join(ROOT, "i18n")
    on_disk = []
    if os.path.isdir(i18n_dir):
        on_disk = sorted(os.path.splitext(f)[0] for f in os.listdir(i18n_dir) if f.endswith(".json"))
    all_langs = []
    for c in declared + on_disk:
        if c not in all_langs:
            all_langs.append(c)
    for lang in on_disk:
        if lang not in declared:
            warn("i18n/%s.json exists on disk but %r is not listed in LANGS in i18n.js" % (lang, lang))

    for lang in all_langs:
        rel = "i18n/%s.json" % lang
        try:
            data = json.loads(read(rel))
        except FileNotFoundError:
            fail("i18n: %s is missing (declared in i18n.js LANGS)" % rel)
            continue
        except ValueError as e:
            fail("i18n: %s is not valid JSON: %s" % (rel, e))
            continue
        if not isinstance(data, dict):
            fail("i18n: %s must be a JSON object" % rel)
            continue
        keys = set(data.keys())
        gaps = sorted(en_keys - keys)
        extra = sorted(keys - en_keys)
        bad_vals = sorted(k for k, v in data.items() if not isinstance(v, str))
        bad_ph = sorted(
            k for k in (en_keys & keys)
            if isinstance(data[k], str) and not placeholders_match(k, en[k], data[k])
        )
        if gaps:
            fail("i18n: %s is missing %d English key(s): %s" % (rel, len(gaps), ", ".join(gaps[:10])))
        if extra:
            fail("i18n: %s has %d unknown key(s) not in English: %s" % (rel, len(extra), ", ".join(extra[:10])))
        if bad_vals:
            fail("i18n: %s has non-string value(s) for: %s" % (rel, ", ".join(bad_vals[:10])))
        if bad_ph:
            fail("i18n: %s has mismatched {placeholder} token(s) in: %s" % (rel, ", ".join(bad_ph[:10])))
        if not (gaps or extra or bad_vals or bad_ph):
            ok("i18n: %s valid (%d keys, all placeholders preserved)" % (rel, len(keys)))


def check_offline():
    """Every file sw.js saves for offline use must exist, and the manifest's icons too."""
    try:
        src = read("sw.js")
    except OSError:
        fail("sw.js is missing (offline support)")
        return
    m = re.search(r"var CORE = \[(.*?)\];", src, re.S)
    if not m:
        fail("sw.js: could not find the CORE list of files")
        return
    files = re.findall(r"'([^']+)'", m.group(1))
    local = [f for f in files if not f.startswith("http") and f != "./"]
    missing = [f for f in local if not os.path.isfile(os.path.join(ROOT, f))]
    try:
        icons = [i["src"] for i in json.loads(read("manifest.json")).get("icons", [])]
    except (OSError, ValueError) as e:
        fail("manifest.json is missing or not valid JSON: %s" % e)
        icons = []
    missing += [i for i in icons if not os.path.isfile(os.path.join(ROOT, i))]
    for f in missing:
        fail("offline: %s is listed in sw.js or manifest.json but doesn't exist" % f)
    if not missing:
        ok("offline: all %d files sw.js saves and %d app icons exist" % (len(local), len(icons)))

    # Make sure tools/build_dist.py publishes every file sw.js precaches and every manifest icon
    dist_path = os.path.join(ROOT, "tools", "build_dist.py")
    if os.path.isfile(dist_path):
        try:
            spec = importlib.util.spec_from_file_location("build_dist", dist_path)
            bd = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(bd)
            published = set(bd.ROOT_FILES + bd.DATA_FILES + bd.ASSET_FILES)
            pub_dirs = tuple(d.rstrip("/") + "/" for d in bd.ASSET_DIRS)
            i18n_files = []
            i18n_dir = os.path.join(ROOT, "i18n")
            if os.path.isdir(i18n_dir):
                i18n_files = ["i18n/" + f for f in sorted(os.listdir(i18n_dir)) if f.endswith(".json")]
            required = sorted(set(local + icons + i18n_files))
            omitted = [f for f in required if f not in published and not f.startswith(pub_dirs)]
            for f in omitted:
                fail("dist: %s is needed at runtime (sw.js/manifest.json/i18n) but missing from tools/build_dist.py" % f)
            if not omitted:
                ok("dist: tools/build_dist.py covers all %d offline/manifest/i18n files" % len(required))
        except Exception as e:
            fail("dist: could not load tools/build_dist.py: %s" % e)


# ---------- 4. saving goes through embed.js ----------
APP_PAGES = ["lineup.html", "itinerary.html", "planner.html", "print.html"]
STORAGE_OK = {"embed.js", "phones.html"}  # phones.html: developer preview, remembers its own phone size


def check_storage():
    before = len(failures)
    for rel in APP_PAGES:
        html = read(rel)
        head = html.split("</head>", 1)[0]
        first = html.find('<script src="embed.js"></script>')
        if first < 0 or first > len(head):
            fail("%s does not load embed.js in <head>" % rel)
        elif re.search(r"<script\b", html[:first]):
            fail("%s runs a script before embed.js (it must come first, so everything saves through it)" % rel)
    if len(failures) == before:
        ok("every page loads embed.js first, in <head>")
    before, count = len(failures), 0
    for name in sorted(os.listdir(ROOT)):
        if not (name.endswith(".js") or name.endswith(".html")) or name in STORAGE_OK:
            continue
        count += 1
        for n, line in enumerate(read(name).splitlines(), 1):
            if line.lstrip().startswith(("//", "*", "/*")):   # comments may talk about it
                continue
            if re.search(r"\blocalStorage\s*[.\[]", line):
                fail("%s:%d uses localStorage directly; save through FIL.store / FILStore (embed.js) instead" % (name, n))
    if len(failures) == before:
        ok("%d planner files save through embed.js only" % count)


def main():
    check_python()
    check_json()
    check_i18n()
    check_offline()
    check_storage()
    lines = ["## Static checks", ""]
    if failures:
        lines += ["**%d problem(s):**" % len(failures), ""] + ["- " + f for f in failures]
    else:
        lines.append("All static checks passed.")
    if warnings:
        lines += ["", "Warnings:", ""] + ["- " + w for w in warnings]
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    print()
    print("%d failure(s), %d warning(s)" % (len(failures), len(warnings)))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
