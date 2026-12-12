"""Build the public schedule feed from Monday.com.

Reads the Programming Schedule board and the Artist board (IDs and column allowlist in
feed.config.json), validates the rows, and writes:

    data/schedule.json   performances by day (what the app loads)
    data/artists.json    name, origin, genre, bio, links and photo per artist
    assets/artists/      one web-sized photo per artist (<artist id>.jpg) + sources.json, which records
                         the Monday file each photo came from so unchanged photos are not downloaded again

Usage:
    python build_feed.py                      preview build (writes to data/preview/, git-ignored)
    python build_feed.py --check              dry-run validation only (downloads/writes nothing)
    python build_feed.py --publish            writes to data/ (the public files) - refused unless the
                                              edition's public_from date in feed.config.json has passed
    python build_feed.py --edition 2027       pick an edition from feed.config.json (default: default_edition)

Needs the environment variable MONDAY_TOKEN (a Monday.com personal API token). The token is never
written anywhere. Standard library only, Python 3.8+. Resizing photos needs Pillow (the GitHub workflow
installs it); without it a preview keeps the original photos and --publish keeps the photos it already has.
Preview builds put their photos in data/preview/artists/, which is never committed.

Exit codes: 0 ok, 1 validation errors (nothing written), 2 publish refused (preview written instead).
"""
import argparse
import datetime
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

try:
    from zoneinfo import ZoneInfo
except ImportError:  # Python 3.8
    ZoneInfo = None

HERE = os.path.dirname(os.path.abspath(__file__))
API = "https://api.monday.com/v2"
API_VERSION = "2025-01"
USER_AGENT = "fest-like-the-best-feed/1.0"
RETRY_HTTP = {429, 500, 502, 503, 504}
RETRY_GQL_CODES = {"COMPLEXITY_BUDGET_EXHAUSTED", "RATE_LIMIT_EXCEEDED", "INTERNAL_SERVER_ERROR"}


def festival_today():
    """Today's date in Lafayette, Louisiana (Central Time), so embargoes don't unlock early in UTC."""
    if ZoneInfo is not None:
        try:
            return datetime.datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
        except Exception:
            pass
    # Python 3.8 / missing tzdata fallback: CST (UTC-6), conservative so public_from never unlocks early.
    cst = datetime.timezone(datetime.timedelta(hours=-6))
    return datetime.datetime.now(cst).date().isoformat()


def _retry_delay(err, attempt, base):
    if isinstance(err, urllib.error.HTTPError) and err.headers:
        ra = err.headers.get("Retry-After")
        if ra and ra.strip().isdigit():
            return min(int(ra.strip()), 60)
    return base * (2 ** attempt)


def _urlopen_retry(req, timeout=60, retries=3, backoff=2.0):
    """Open a URL with exponential backoff on transient 429/5xx and network errors."""
    for attempt in range(retries + 1):
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            if e.code in RETRY_HTTP and attempt < retries:
                delay = _retry_delay(e, attempt, backoff)
                e.close()
                time.sleep(delay)
                continue
            raise
        except (urllib.error.URLError, TimeoutError, OSError):
            if attempt < retries:
                time.sleep(backoff * (2 ** attempt))
                continue
            raise


# ---------------------------------------------------------------- Monday API
class Monday:
    def __init__(self, token):
        self.token = token

    def query(self, gql, variables=None):
        body = json.dumps({"query": gql, "variables": variables or {}}).encode("utf-8")
        headers = {
            "Authorization": self.token,
            "API-Version": API_VERSION,
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        }
        for attempt in range(4):
            req = urllib.request.Request(API, data=body, headers=headers)
            try:
                with _urlopen_retry(req, timeout=60) as resp:
                    data = json.load(resp)
            except urllib.error.HTTPError as e:
                raise SystemExit("Monday API HTTP %s: %s" % (e.code, e.read()[:500]))
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                raise SystemExit("Monday API network error: %s" % e)
            errors = data.get("errors")
            if errors:
                codes = {(err.get("extensions") or {}).get("code") for err in errors if isinstance(err, dict)}
                if codes & RETRY_GQL_CODES and attempt < 3:
                    time.sleep(2.0 * (2 ** attempt))
                    continue
                raise SystemExit("Monday API error: %s" % json.dumps(errors)[:800])
            return data["data"]

    def board_items(self, board_id, column_ids):
        """Every item on a board with the given columns (follows the cursor)."""
        cols = json.dumps(column_ids)
        fields = """
          id name group { id title }
          column_values(ids: %s) {
            id type text
            ... on DateValue { date }
            ... on HourValue { hour minute }
            ... on StatusValue { label }
            ... on BoardRelationValue { linked_item_ids display_value }
            ... on FormulaValue { display_value }
            ... on MirrorValue { display_value }
          }""" % cols
        first = self.query("query($b:[ID!]) { boards(ids:$b) { items_page(limit: 500) { cursor items { %s } } } }" % fields,
                           {"b": [str(board_id)]})
        page = first["boards"][0]["items_page"]
        items = list(page["items"])
        cursor = page.get("cursor")
        while cursor:
            nxt = self.query("query($c:String!) { next_items_page(cursor:$c, limit: 500) { cursor items { %s } } }" % fields,
                             {"c": cursor})["next_items_page"]
            items.extend(nxt["items"])
            cursor = nxt.get("cursor")
        return items

    def items_by_id(self, ids, column_ids):
        out = []
        ids = [str(i) for i in ids]
        for i in range(0, len(ids), 100):
            chunk = ids[i:i + 100]
            # items(ids:) silently returns only 25 unless limit is raised to match the chunk.
            data = self.query("""
              query($ids:[ID!], $cols:[String!]) { items(ids:$ids, limit: 100) { id name
                column_values(ids:$cols) { id type text ... on LinkValue { url } ... on LongTextValue { text }
                  ... on FileValue { files { ... on FileAssetValue { asset_id name is_image } } } } } }""",
                              {"ids": chunk, "cols": column_ids})
            out.extend(data["items"])
        missing = set(ids) - {it["id"] for it in out}
        if missing:
            print("  WARNING: %d linked artist(s) could not be read (not on the artist board, or no access): %s"
                  % (len(missing), ", ".join(sorted(missing)[:5]) + (" …" if len(missing) > 5 else "")))
        return out

    def board_columns(self, board_id, column_ids):
        """Which of these column ids exist on the board (ids only: no item data is read)."""
        data = self.query("query($b:[ID!], $c:[String!]) { boards(ids:$b) { columns(ids:$c) { id } } }",
                          {"b": [str(board_id)], "c": column_ids})
        boards = data.get("boards") or []
        return {c["id"] for c in (boards[0].get("columns") or [])} if boards else set()

    def asset_urls(self, asset_ids):
        """Download links for files. Monday signs them and they expire after about an hour."""
        out = {}
        ids = [str(i) for i in asset_ids]
        for i in range(0, len(ids), 50):
            data = self.query("query($ids:[ID!]!) { assets(ids:$ids) { id public_url } }", {"ids": ids[i:i + 50]})
            for a in data.get("assets") or []:
                if a and a.get("public_url"):
                    out[str(a["id"])] = a["public_url"]
        return out


def colmap(item):
    return {c["id"]: c for c in item["column_values"]}


def hhmm(col):
    if not col or col.get("hour") is None:
        return None
    return "%02d:%02d" % (col["hour"], col["minute"] or 0)


# ---------------------------------------------------------------- artist photos
PHOTO_EXTS = {"jpg", "jpeg", "png", "webp", "tif", "tiff"}
MAX_DOWNLOAD = 150 * 1024 * 1024      # print-quality band photos can be huge; anything bigger is skipped
MANIFEST = "sources.json"
PHOTO_FILE = re.compile(r"^\d+(?:-(?:thumb|sm))?\.(jpe?g|png|webp|tiff?)$")
YUNET_MODEL = os.path.join(HERE, "tools", "models", "face_detection_yunet_2023mar.onnx")
DEFAULT_FOCUS = [50, 30]


def photo_candidates(c, ac, photo_keys):
    """Every image in the configured photo columns, in priority order (Re-sized, then Preferred, then Band Photo)."""
    out = []
    for key in photo_keys:
        col = c.get(ac.get(key)) or {}
        for f in col.get("files") or []:
            name = f.get("name") or ""
            ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
            if f.get("asset_id") and ext in PHOTO_EXTS:
                out.append({"asset": str(f["asset_id"]), "column": key, "ext": ext})
    return out


def load_pillow():
    try:
        from PIL import Image, ImageOps  # noqa: F401  (only installed in the GitHub workflow)
        return Image, ImageOps
    except ImportError:
        return None


def load_opencv():
    try:
        import cv2  # noqa: F401  (optional: auto face focal-point detection in GitHub Actions)
        import numpy as np  # noqa: F401
        try:
            cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_SILENT)
        except Exception:
            pass
        return cv2, np
    except ImportError:
        return None


_YUNET_CACHE = {}


def _get_yunet(cv2, dw, dh):
    if not (os.path.isfile(YUNET_MODEL) and hasattr(cv2, "FaceDetectorYN")):
        return None
    det = _YUNET_CACHE.get(YUNET_MODEL)
    if det is None:
        det = cv2.FaceDetectorYN.create(YUNET_MODEL, "", (dw, dh), 0.45, 0.3, 50)
        _YUNET_CACHE[YUNET_MODEL] = det
    else:
        det.setInputSize((dw, dh))
    return det


def normalize_focus(val):
    """Validate and normalize a [x%, y%] focal point to integer percentages in [0, 100], or None."""
    if not isinstance(val, (list, tuple)) or len(val) != 2:
        return None
    try:
        x = int(round(float(val[0])))
        y = int(round(float(val[1])))
    except (TypeError, ValueError):
        return None
    return [max(0, min(100, x)), max(0, min(100, y))]


def load_focus_overrides(cfg):
    """Read manual focal-point overrides from data/photo-focus.json (set via tools/photo-focus.html)."""
    rel = (cfg.get("photos") or {}).get("focus_overrides") or "data/photo-focus.json"
    path = os.path.join(HERE, *rel.split("/"))
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except (OSError, ValueError):
        return {}
    raw = doc.get("overrides") if isinstance(doc, dict) else None
    return raw if isinstance(raw, dict) else {}


def resolve_focus(aid, asset, entry, overrides, default_focus):
    """Return ([x%, y%], source) where source is 'manual', 'face', or 'default'.

    Manual overrides win while an artist's Monday asset ID matches (or has no asset pinned). If the
    artist uploads a new photo in Monday, auto face detection takes over until reviewed again.
    """
    ov = overrides.get(str(aid)) if isinstance(overrides, dict) else None
    if isinstance(ov, dict):
        ov_focus = normalize_focus(ov.get("focus"))
        ov_asset = str(ov.get("asset") or "").strip()
        cur_asset = str(asset or "").strip()
        if ov_focus and (not ov_asset or not cur_asset or ov_asset == cur_asset):
            return ov_focus, "manual"
    auto = normalize_focus((entry or {}).get("auto_focus"))
    if auto and (entry or {}).get("auto_focus_kind") == "face":
        return auto, "face"
    return list(default_focus), "default"


def detect_photo_focus(raw_bytes, pil=None, ocv=None):
    """Detect artist/band face focal point as ([x%, y%], kind, face_count).

    Uses OpenCV YuNet (tools/models/face_detection_yunet_2023mar.onnx) when available, falling back
    to OpenCV's built-in Haar cascade, or (None, 'default', 0) when OpenCV is not installed.
    Multi-member bands use an area-and-confidence weighted eye-line centroid so heads stay framed.
    """
    if not ocv:
        return None, "default", 0
    cv2, np = ocv
    try:
        if pil:
            im, _ = _prepare_rgb(raw_bytes, pil, (800, 800))
            im.thumbnail((800, 800), pil[0].LANCZOS)
            bgr = np.ascontiguousarray(np.array(im)[:, :, ::-1])
        else:
            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if bgr is None:
                return None, "default", 0
            h0, w0 = bgr.shape[:2]
            if max(h0, w0) > 800:
                s = 800.0 / max(h0, w0)
                bgr = cv2.resize(bgr, (max(1, int(round(w0 * s))), max(1, int(round(h0 * s)))))
    except Exception:
        return None, "default", 0

    dh, dw = bgr.shape[:2]
    if dw < 24 or dh < 24:
        return None, "default", 0
    img_area = float(dw * dh)
    faces = []  # list of (fx, fy, area, score)

    det = _get_yunet(cv2, dw, dh)
    if det is not None:
        try:
            _, raw_faces = det.detect(bgr)
            if raw_faces is not None and len(raw_faces):
                parsed = []
                for row in raw_faces:
                    x, y, w, h = float(row[0]), float(row[1]), float(row[2]), float(row[3])
                    score = float(row[14])
                    area = max(0.0, w * h)
                    if w <= 0 or h <= 0 or area / img_area < 0.0004:
                        continue
                    # Ignore half-clipped background/edge faces touching the left/right frame edge
                    if x <= dw * 0.015 or (x + w) >= dw * 0.985:
                        continue
                    fx = x + 0.5 * w
                    # Eye landmarks (right eye: row[4:6], left eye: row[6:8]) anchor cleanly on the eye line.
                    rey, ley = float(row[5]), float(row[7])
                    if y <= rey <= y + h and y <= ley <= y + h:
                        fy = 0.5 * (rey + ley)
                    else:
                        fy = y + 0.36 * h
                    parsed.append((fx, fy, area, score))
                strong = [f for f in parsed if f[3] >= 0.6]
                faces = strong if strong else parsed
        except Exception:
            faces = []

    if not faces and hasattr(cv2, "data") and hasattr(cv2.data, "haarcascades"):
        try:
            cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
            if os.path.isfile(cascade_path):
                gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
                cc = cv2.CascadeClassifier(cascade_path)
                rects = cc.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(28, 28))
                for (x, y, w, h) in rects:
                    area = float(w * h)
                    if area / img_area >= 0.003:
                        faces.append((x + 0.5 * w, y + 0.36 * h, area, 0.8))
        except Exception:
            faces = []

    if not faces:
        return None, "default", 0

    # Ignore tiny background crowd faces (< 15% of the primary foreground face area)
    max_area = max(f[2] for f in faces)
    kept = [f for f in faces if f[2] >= max_area * 0.15]
    total_w = 0.0
    sum_x = 0.0
    sum_y = 0.0
    for fx, fy, area, score in kept:
        wt = (area ** 0.75) * score
        total_w += wt
        sum_x += fx * wt
        sum_y += fy * wt
    if total_w <= 0:
        return None, "default", 0
    cx = max(5, min(95, int(round((sum_x / total_w) / dw * 100.0))))
    cy = max(5, min(95, int(round((sum_y / total_w) / dh * 100.0))))
    return [cx, cy], "face", len(kept)


def _prepare_rgb(data, pil, draft_size=None):
    Image, ImageOps = pil
    Image.MAX_IMAGE_PIXELS = 250000000  # print-quality photos are big; this still stops absurd ones
    im = Image.open(io.BytesIO(data))
    icc = im.info.get("icc_profile") if im.mode == "RGB" else None   # keep colours right; drop CMYK profiles
    if draft_size:
        try:
            im.draft("RGB", draft_size)  # JPEG: decode at a smaller scale, much faster for big photos
        except Exception:
            pass
    im = ImageOps.exif_transpose(im)  # phone photos store "rotate me" in EXIF; bake it in
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        im = im.convert("RGBA")
        flat = Image.new("RGB", im.size, (255, 255, 255))
        flat.paste(im, mask=im.getchannel("A"))
        im = flat
    elif im.mode != "RGB":
        im = im.convert("RGB")
    return im, icc


def web_photo(data, pil, max_side, max_bytes):
    """Any image -> (JPEG bytes no larger than max_side on its long side, aiming under max_bytes)."""
    Image, _ = pil
    im, icc = _prepare_rgb(data, pil, (max_side, max_side))
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    out = b""
    for quality in (82, 76, 70, 64, 58, 52):
        buf = io.BytesIO()
        # No exif= argument, so camera details and any GPS location are not copied into the public file.
        im.save(buf, "JPEG", quality=quality, optimize=True, progressive=True, **({"icc_profile": icc} if icc else {}))
        out = buf.getvalue()
        if len(out) <= max_bytes:
            break
    return out


def web_photo_webp(data, pil, max_side, max_bytes, min_width=None, short_side=None):
    """Any image -> uncropped WebP bytes (preserving aspect ratio so CSS object-position can focus any frame).

    When min_width is set (for grid thumbnails), portrait photos keep at least min_width pixels across
    (up to the source's natural width) instead of shrinking their width below card width.
    When short_side is set (for square mobile list thumbnails), the shorter dimension caps at short_side
    (with the longer side capped at 2x short_side) so CSS object-fit: cover stays crisp at 2x DPI.
    """
    Image, _ = pil
    im, icc = _prepare_rgb(data, pil, (max_side, max_side) if not (min_width or short_side) else None)
    if short_side:
        smin = min(im.width, im.height)
        if smin > short_side:
            scale = float(short_side) / float(smin)
            nw = max(1, int(round(im.width * scale)))
            nh = max(1, int(round(im.height * scale)))
            im = im.resize((nw, nh), Image.LANCZOS)
        cap = int(short_side) * 2
        if max(im.width, im.height) > cap:
            im.thumbnail((cap, cap), Image.LANCZOS)
    elif min_width:
        if im.width > min_width:
            scale = float(min_width) / float(im.width)
            nh = max(1, int(round(im.height * scale)))
            im = im.resize((int(min_width), nh), Image.LANCZOS)
        if im.height > max(max_side, 800):
            im.thumbnail((max(max_side, 800), max(max_side, 800)), Image.LANCZOS)
    else:
        im.thumbnail((max_side, max_side), Image.LANCZOS)
    out = b""
    qualities = (82, 76, 70, 62, 54) if short_side else (86, 82, 78, 72, 66, 58)
    for quality in qualities:
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=quality, method=6, **({"icc_profile": icc} if icc else {}))
        out = buf.getvalue()
        if len(out) <= max_bytes:
            break
    return out


def build_photo_index(artists):
    """Compact photo URL + focal-point map embedded in schedule.json so lineup.html paints
    List square thumbnails and Grid photos on first render without fetching the full artists.json bios."""
    out = {}
    for aid in sorted(artists):
        a = artists[aid]
        if not a.get("photo"):
            continue
        rec = {"jpg": a["photo"]}
        if a.get("photo_sm"):
            rec["sm"] = a["photo_sm"]
        if a.get("photo_thumb"):
            rec["thumb"] = a["photo_thumb"]
        if a.get("photo_webp"):
            rec["webp"] = a["photo_webp"]
        if a.get("focus"):
            rec["focus"] = a["focus"]
        out[aid] = rec
    return out


def download(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with _urlopen_retry(req, timeout=120) as resp:
        data = resp.read(MAX_DOWNLOAD + 1)
    if len(data) > MAX_DOWNLOAD:
        raise ValueError("file is larger than %d MB" % (MAX_DOWNLOAD // (1024 * 1024)))
    return data


def sync_photos(m, cfg, artists, photo_dir, web_prefix, publish, warnings):
    """Make photo_dir hold one photo per artist that has one in Monday, and set artists[id]["photo"].

    Photos whose Monday file is unchanged since the last run (sources.json) are not downloaded again.
    If a download fails, the photo already on disk is kept. Photos of artists no longer in the feed,
    or whose photo was removed in Monday, are deleted. Returns a one-line summary.
    """
    opts = cfg.get("photos", {})
    max_side = int(opts.get("max_side", 800))
    max_bytes = int(opts.get("max_kb", 150)) * 1024
    webp_w = int(opts.get("webp_width", max_side))
    webp_max_bytes = int(opts.get("webp_max_kb", 130)) * 1024
    thumb_w = int(opts.get("thumb_width", 440))
    thumb_max_bytes = int(opts.get("thumb_max_kb", 45)) * 1024
    sm_w = int(opts.get("sm_width", 144))
    sm_max_bytes = int(opts.get("sm_max_kb", 8)) * 1024
    default_focus = normalize_focus(opts.get("default_focus")) or list(DEFAULT_FOCUS)
    overrides = load_focus_overrides(cfg)
    pil = load_pillow()
    ocv = load_opencv()
    os.makedirs(photo_dir, exist_ok=True)
    man_path = os.path.join(photo_dir, MANIFEST)
    try:
        with open(man_path, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, ValueError):
        manifest = {}

    def on_disk(entry, field="file"):
        return bool(entry.get(field)) and os.path.isfile(os.path.join(photo_dir, entry[field]))

    def write_webp_from_bytes(aid, raw_bytes, max_px, limit_bytes, suffix="", min_width=None, short_side=None):
        if not pil:
            return None
        try:
            wbytes = web_photo_webp(raw_bytes, pil, max_px, limit_bytes, min_width=min_width, short_side=short_side)
            wname = "%s%s.webp" % (aid, suffix)
            with open(os.path.join(photo_dir, wname), "wb") as f:
                f.write(wbytes)
            return wname
        except Exception as e:
            warnings.append("WebP encode for artist %s%s failed (%s); keeping fallback" % (aid, suffix, type(e).__name__))
            return None

    def usable(aid, cands):
        # Files that turned out not to be readable images are remembered, so they are not fetched every run.
        bad = set((manifest.get(aid) or {}).get("unreadable", []))
        return [c for c in cands if c["asset"] not in bad]

    # Which artists need a download: no photo yet, or the best Monday file is not the one we have.
    todo = {}
    for aid, a in artists.items():
        cands = usable(aid, a["_photos"])
        old = manifest.get(aid) or {}
        if cands and on_disk(old) and old.get("asset") == cands[0]["asset"]:
            continue
        if cands:
            todo[aid] = cands
    urls = {}
    if todo and (pil or not publish):
        try:
            urls = m.asset_urls(sorted({c["asset"] for cands in todo.values() for c in cands}))
        except SystemExit as e:  # never let a photo problem stop the schedule from publishing
            warnings.append("Could not get photo download links from Monday (%s); kept the photos already saved." % e)
    elif todo:
        warnings.append("Pillow is not installed, so %d new or changed photo(s) were not resized and were skipped "
                        "(the photos already saved are kept). Run the GitHub workflow, or: python -m pip install pillow"
                        % len(todo))

    new_manifest, fetched, failed = {}, 0, 0
    for aid in sorted(artists):
        a = artists[aid]
        in_monday = {c["asset"] for c in a.pop("_photos")}
        old = manifest.get(aid) or {}
        bad = [x for x in old.get("unreadable", []) if x in in_monday]  # forget files deleted in Monday
        entry = None
        if aid not in todo:
            if on_disk(old) and old.get("asset") in in_monday:
                keep_keys = ("asset", "column", "file", "webp", "webp_uncropped", "thumb", "sm",
                             "auto_focus", "auto_focus_kind", "faces")
                entry = {k: old[k] for k in keep_keys if k in old}
                need_webp = pil and (not on_disk(entry, "webp") or not entry.get("webp_uncropped"))
                need_thumb = pil and not on_disk(entry, "thumb")
                need_sm = pil and not on_disk(entry, "sm")
                need_focus = ocv and "auto_focus_kind" not in entry
                if need_webp or need_thumb or need_sm or need_focus:
                    with open(os.path.join(photo_dir, old["file"]), "rb") as f:
                        disk_bytes = f.read()
                    if need_webp:
                        wname = write_webp_from_bytes(aid, disk_bytes, webp_w, webp_max_bytes)
                        if wname:
                            entry["webp"] = wname
                            entry["webp_uncropped"] = True
                    if need_thumb:
                        tname = write_webp_from_bytes(aid, disk_bytes, thumb_w, thumb_max_bytes, "-thumb", min_width=thumb_w)
                        if tname:
                            entry["thumb"] = tname
                    if need_sm:
                        sname = write_webp_from_bytes(aid, disk_bytes, sm_w, sm_max_bytes, "-sm", short_side=sm_w)
                        if sname:
                            entry["sm"] = sname
                    if need_focus:
                        af, akind, nfaces = detect_photo_focus(disk_bytes, pil, ocv)
                        if af:
                            entry["auto_focus"] = af
                        entry["auto_focus_kind"] = akind
                        entry["faces"] = nfaces
        else:
            for cand in todo[aid]:
                url = urls.get(cand["asset"])
                if not url:
                    continue
                try:
                    data = download(url)
                except Exception as e:
                    warnings.append("Photo for %s (%s) could not be downloaded: %s" % (a["name"], cand["column"], e))
                    continue
                wname, tname, sname = None, None, None
                raw_source = data
                if pil:
                    try:
                        jpg_data, name = web_photo(data, pil, max_side, max_bytes), "%s.jpg" % aid
                    except Exception as e:  # not an image after all, or a damaged file: try the next one
                        warnings.append("Photo for %s (%s, %s file) is not a readable image (%s); using the next "
                                        "photo column" % (a["name"], cand["column"], cand["ext"], type(e).__name__))
                        bad.append(cand["asset"])
                        continue
                    wname = write_webp_from_bytes(aid, raw_source, webp_w, webp_max_bytes)
                    tname = write_webp_from_bytes(aid, raw_source, thumb_w, thumb_max_bytes, "-thumb", min_width=thumb_w)
                    sname = write_webp_from_bytes(aid, raw_source, sm_w, sm_max_bytes, "-sm", short_side=sm_w)
                    data = jpg_data
                else:  # preview only: keep the original (stays on this machine)
                    name = "%s.%s" % (aid, cand["ext"])
                with open(os.path.join(photo_dir, name), "wb") as f:
                    f.write(data)
                entry = {"asset": cand["asset"], "column": cand["column"], "file": name}
                if wname:
                    entry["webp"] = wname
                    entry["webp_uncropped"] = True
                if tname:
                    entry["thumb"] = tname
                if sname:
                    entry["sm"] = sname
                if ocv:
                    af, akind, nfaces = detect_photo_focus(raw_source, pil, ocv)
                    if af:
                        entry["auto_focus"] = af
                    entry["auto_focus_kind"] = akind
                    entry["faces"] = nfaces
                fetched += 1
                break
            if entry is None and on_disk(old):
                keep_keys = ("asset", "column", "file", "webp", "webp_uncropped", "thumb", "sm",
                             "auto_focus", "auto_focus_kind", "faces")
                entry, failed = {k: old[k] for k in keep_keys if k in old}, failed + 1
        record = dict(entry or {})
        if bad:
            record["unreadable"] = sorted(set(bad))
        if record:
            new_manifest[aid] = record
        if entry:
            asset = str(entry.get("asset") or "")
            ver = "?v=%s" % asset if re.match(r"^[A-Za-z0-9_.-]+$", asset) else ""
            a["photo"] = web_prefix + entry["file"] + ver
            if entry.get("webp") and on_disk(entry, "webp"):
                a["photo_webp"] = web_prefix + entry["webp"] + ver
            if entry.get("thumb") and on_disk(entry, "thumb"):
                a["photo_thumb"] = web_prefix + entry["thumb"] + ver
            if entry.get("sm") and on_disk(entry, "sm"):
                a["photo_sm"] = web_prefix + entry["sm"] + ver
            focus, focus_src = resolve_focus(aid, asset, entry, overrides, default_focus)
            a["focus"] = focus
            a["focus_src"] = focus_src
        else:
            warnings.append("No photo yet: %s" % a["name"])

    keep = set()
    for e in new_manifest.values():
        for field in ("file", "webp", "thumb", "sm"):
            if e.get(field):
                keep.add(e[field])
    removed = 0
    for name in os.listdir(photo_dir):
        if PHOTO_FILE.match(name) and name not in keep:
            os.remove(os.path.join(photo_dir, name))
            removed += 1
    with open(man_path, "w", encoding="utf-8") as f:
        json.dump(new_manifest, f, indent=1, sort_keys=True)
        f.write("\n")
    artists_with_photo = sum(1 for e in new_manifest.values() if e.get("file"))
    return "Photos: %d artists have one (%d downloaded, %d unchanged%s), %d removed." % (
        artists_with_photo, fetched, artists_with_photo - fetched - failed,
        ", %d kept from last time after a failed download" % failed if failed else "", removed)


def reprocess_local_photos(cfg, photo_dir=None, web_prefix="assets/artists/", artists_path=None, schedule_path=None):
    """Offline photo processor (no Monday token needed): regenerates uncropped WebPs, grid
    thumbnails, and compact mobile-list thumbnails from the JPEGs already in assets/artists/, runs
    auto face detection (when OpenCV is installed), and updates data/artists.json + data/schedule.json.
    """
    opts = cfg.get("photos", {})
    webp_w = int(opts.get("webp_width", opts.get("max_side", 800)))
    webp_max_bytes = int(opts.get("webp_max_kb", 130)) * 1024
    thumb_w = int(opts.get("thumb_width", 440))
    thumb_max_bytes = int(opts.get("thumb_max_kb", 45)) * 1024
    sm_w = int(opts.get("sm_width", 144))
    sm_max_bytes = int(opts.get("sm_max_kb", 8)) * 1024
    default_focus = normalize_focus(opts.get("default_focus")) or list(DEFAULT_FOCUS)
    overrides = load_focus_overrides(cfg)
    pil = load_pillow()
    ocv = load_opencv()

    photo_dir = photo_dir or os.path.join(HERE, "assets", "artists")
    artists_path = artists_path or os.path.join(HERE, "data", "artists.json")
    schedule_path = schedule_path or os.path.join(HERE, "data", "schedule.json")
    man_path = os.path.join(photo_dir, MANIFEST)

    with open(artists_path, encoding="utf-8") as f:
        artists_doc = json.load(f)
    try:
        with open(man_path, encoding="utf-8") as f:
            manifest = json.load(f)
    except (OSError, ValueError):
        manifest = {}

    artists = artists_doc.get("artists") or {}
    counts = {"total": 0, "webp": 0, "thumb": 0, "sm": 0, "face": 0, "manual": 0, "default": 0}
    thumb_bytes = []
    sm_bytes = []

    for aid in sorted(artists):
        a = artists[aid]
        entry = manifest.get(aid)
        if not entry or not entry.get("file"):
            continue
        src_path = os.path.join(photo_dir, entry["file"])
        if not os.path.isfile(src_path):
            continue
        counts["total"] += 1
        with open(src_path, "rb") as f:
            raw = f.read()

        if pil:
            wname = "%s.webp" % aid
            with open(os.path.join(photo_dir, wname), "wb") as f:
                f.write(web_photo_webp(raw, pil, webp_w, webp_max_bytes))
            entry["webp"] = wname
            entry["webp_uncropped"] = True
            counts["webp"] += 1

            tname = "%s-thumb.webp" % aid
            tbytes = web_photo_webp(raw, pil, thumb_w, thumb_max_bytes, min_width=thumb_w)
            with open(os.path.join(photo_dir, tname), "wb") as f:
                f.write(tbytes)
            entry["thumb"] = tname
            counts["thumb"] += 1
            thumb_bytes.append(len(tbytes))

            sname = "%s-sm.webp" % aid
            sbytes = web_photo_webp(raw, pil, sm_w, sm_max_bytes, short_side=sm_w)
            with open(os.path.join(photo_dir, sname), "wb") as f:
                f.write(sbytes)
            entry["sm"] = sname
            counts["sm"] += 1
            sm_bytes.append(len(sbytes))

        if ocv:
            af, akind, nfaces = detect_photo_focus(raw, pil, ocv)
            if af:
                entry["auto_focus"] = af
            else:
                entry.pop("auto_focus", None)
            entry["auto_focus_kind"] = akind
            entry["faces"] = nfaces

        asset = str(entry.get("asset") or "")
        ver = "?v=%s" % asset if re.match(r"^[A-Za-z0-9_.-]+$", asset) else ""
        a["photo"] = web_prefix + entry["file"] + ver
        if entry.get("webp") and os.path.isfile(os.path.join(photo_dir, entry["webp"])):
            a["photo_webp"] = web_prefix + entry["webp"] + ver
        if entry.get("thumb") and os.path.isfile(os.path.join(photo_dir, entry["thumb"])):
            a["photo_thumb"] = web_prefix + entry["thumb"] + ver
        if entry.get("sm") and os.path.isfile(os.path.join(photo_dir, entry["sm"])):
            a["photo_sm"] = web_prefix + entry["sm"] + ver
        focus, focus_src = resolve_focus(aid, asset, entry, overrides, default_focus)
        a["focus"] = focus
        a["focus_src"] = focus_src
        counts[focus_src] += 1

    with open(man_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1, sort_keys=True)
        f.write("\n")
    with open(artists_path, "w", encoding="utf-8") as f:
        json.dump(artists_doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    if schedule_path and os.path.isfile(schedule_path):
        with open(schedule_path, encoding="utf-8") as f:
            sched_doc = json.load(f)
        sched_doc["photos"] = build_photo_index(artists)
        with open(schedule_path, "w", encoding="utf-8") as f:
            json.dump(sched_doc, f, indent=1, ensure_ascii=False)
            f.write("\n")
    avg_kb = (sum(thumb_bytes) / len(thumb_bytes) / 1024.0) if thumb_bytes else 0.0
    avg_sm = (sum(sm_bytes) / len(sm_bytes) / 1024.0) if sm_bytes else 0.0
    print(
        "Reprocessed %d photos (webp: %d, thumbs: %d avg %.1f KB, sm: %d avg %.1f KB | focus -> %d face, %d manual, %d default/review)."
        % (counts["total"], counts["webp"], counts["thumb"], avg_kb, counts["sm"], avg_sm, counts["face"], counts["manual"], counts["default"])
    )
    return counts


def format_stage_name(raw, opts=None):
    """Normalize a Monday group title into a clean display name.

    Mixed-case titles (e.g. 'Scène Francosphère CODOFIL') are kept verbatim so custom sponsor
    casing is never disturbed. ALL-CAPS titles (e.g. 'SCÈNE LUS INTERNATIONALE', 'LUS LA CRAFT
    BIERGARTEN') are title-cased while keeping configured acronyms uppercase and French/English
    particles lowercase.
    """
    text = re.sub(r"\s+", " ", (raw or "").strip())
    if not text or not text.isupper():
        return text
    opts = opts or {}
    acronyms = {w.upper() for w in opts.get("acronyms") or ()}
    lower_words = {w.lower() for w in opts.get("lowercase_words") or ()}
    out = []
    for idx, word in enumerate(text.split(" ")):
        if word.upper() in acronyms:
            out.append(word.upper())
        elif idx > 0 and word.lower() in lower_words:
            out.append(word.lower())
        else:
            # Handle hyphenated/apostrophe words cleanly (e.g. D'ACADIE -> d'Acadie, FAIS-DO-DO -> Fais-Do-Do)
            parts = re.split(r"(['’\-])", word)
            rebuilt = []
            for p_idx, part in enumerate(parts):
                if part in ("'", "’", "-"):
                    rebuilt.append(part)
                elif not part:
                    continue
                elif part.upper() in acronyms:
                    rebuilt.append(part.upper())
                elif (idx > 0 or p_idx > 0) and part.lower() in ("d", "l") and p_idx + 1 < len(parts) and parts[p_idx + 1] in ("'", "’"):
                    rebuilt.append(part.lower())
                else:
                    rebuilt.append(part[0].upper() + part[1:].lower())
            out.append("".join(rebuilt))
    return " ".join(out)


# ---------------------------------------------------------------- build
def build(cfg, edition_key, token):
    ed = cfg["editions"][edition_key]
    sc, ac = cfg["schedule_columns"], cfg["artist_columns"]
    m = Monday(token)

    sd_cfg = cfg.get("stage_display") or {}
    sd_source = sd_cfg.get("source", "group")
    sd_ignore = tuple(s.lower() for s in (sd_cfg.get("ignore_groups") or ()))
    stage_display_col = sc.get("stage_display") if sd_source == "column" else None
    schedule_cols = [sc["date"], sc["start"], sc["end"], sc["stage"], sc["appears_on_schedule"], sc["sponsor"]]
    if stage_display_col:
        schedule_cols.append(stage_display_col)
    schedule_cols += sc["artist_links"]
    rows = m.board_items(ed["schedule_board"], schedule_cols)

    errors, warnings = [], []
    perfs, artist_ids = [], set()
    stage_display_counts = {}
    earliest = cfg["validation"]["earliest_normal_start"]

    # Verify configured schedule columns exist so a renamed/deleted Monday column reports a clear error
    # instead of crashing with a KeyError.
    required_sched = ("date", "start", "end", "stage", "appears_on_schedule")
    if rows:
        present_sched = set(colmap(rows[0]).keys())
        for key in required_sched:
            cid = sc[key]
            if cid not in present_sched:
                errors.append("The schedule board has no column %r (%s): check schedule_columns in feed.config.json" % (cid, key))
        if sc.get("sponsor") and sc["sponsor"] not in present_sched:
            warnings.append("The schedule board has no column %r (sponsor): check schedule_columns in feed.config.json" % sc["sponsor"])
        for lid in sc["artist_links"]:
            if lid not in present_sched:
                warnings.append("The schedule board has no column %r (artist_links): check schedule_columns in feed.config.json" % lid)

    for it in ([] if errors else rows):
        c = colmap(it)
        label = it["name"]
        if ((c.get(sc["appears_on_schedule"]) or {}).get("label") or "") != cfg["appears_on_schedule_label"]:
            continue
        date = (c.get(sc["date"]) or {}).get("date")
        start, end = hhmm(c.get(sc["start"])), hhmm(c.get(sc["end"]))
        stage_label = (c.get(sc["stage"]) or {}).get("label") or ""
        stage = cfg["stage_ids"].get(stage_label.strip().lower())
        links = []
        for lid in sc["artist_links"]:
            links.extend((c.get(lid) or {}).get("linked_item_ids") or [])

        if not (date and start and end):
            warnings.append("Skipped (no date/time): %s" % label)
            continue
        if not stage:
            errors.append("Unknown stage %r on %s - add it to stage_ids in feed.config.json" % (stage_label, label))
            continue
        raw_disp = ""
        if sd_source == "group":
            grp_title = ((it.get("group") or {}).get("title") or "").strip()
            if grp_title and not any(tok in grp_title.lower() for tok in sd_ignore):
                raw_disp = format_stage_name(grp_title, sd_cfg)
        elif stage_display_col:
            raw_disp = re.sub(r"\s+", " ", ((c.get(stage_display_col) or {}).get("text") or "").strip())
        if raw_disp:
            counts = stage_display_counts.setdefault(stage, {})
            counts[raw_disp] = counts.get(raw_disp, 0) + 1
        if not links:
            # Unfilled slot. Named non-artist events ("... - Opening Ceremonies") still count.
            if " - " in label:
                act = label.split(" - ", 1)[1].strip()
            else:
                warnings.append("Unfilled slot skipped: %s" % label)
                continue
        else:
            act = None  # filled in from the artist board below
        if end <= start:
            errors.append("Ends before it starts: %s (%s-%s)" % (label, start, end))
        if start < earliest:
            warnings.append("Starts before %s - check AM/PM: %s" % (earliest, label))

        perfs.append({
            "id": "%s-%s-%s" % (date, stage, start.replace(":", "")),
            "act": act, "origin": "", "stage": stage, "date": date, "start": start, "end": end,
            "note": ((c.get(sc["sponsor"]) or {}).get("display_value") or "").strip().lstrip("-–— ").strip(),
            "artists": [str(x) for x in links],
            "_label": label,
        })
        artist_ids.update(links)

    # Artists (allowlisted columns only)
    artists = {}
    if artist_ids:
        present = m.board_columns(ed["artist_board"], list(ac.values()))
        for key, cid in ac.items():
            if cid not in present:
                warnings.append("The artist board has no column %r (%s): check artist_columns in feed.config.json" % (cid, key))
        photo_keys = cfg.get("photos", {}).get("columns", [])
        for a in m.items_by_id(sorted(artist_ids), list(ac.values())):
            c = colmap(a)
            def txt(key):
                col = c.get(ac[key]) or {}
                return (col.get("text") or "").strip()
            def url(key):
                # Only http(s) links are published: a pasted "javascript:" or "data:" URL must never reach the page.
                col = c.get(ac[key]) or {}
                u = (col.get("url") or "").strip()
                return u if u.lower().startswith(("http://", "https://")) else ""
            artists[a["id"]] = {
                "name": txt("print_name") or a["name"].strip(),
                "origin": txt("origin"),
                "genre": txt("genre"),
                "bio": txt("bio_en"),
                "links": {k: v for k, v in (("website", url("website")), ("facebook", url("facebook")),
                                            ("instagram", url("instagram")), ("video", url("video"))) if v},
                "photo": "",
                "_photos": photo_candidates(c, ac, photo_keys),
            }
            if not artists[a["id"]]["bio"]:
                warnings.append("No English bio yet: %s" % artists[a["id"]]["name"])

    for p in perfs:
        names = [artists[i]["name"] for i in p["artists"] if i in artists]
        if p["act"] is None:
            p["act"] = " + ".join(names) if names else "TBA"
        origins = []
        for i in p["artists"]:
            o = artists.get(i, {}).get("origin")
            if o and o not in origins:
                origins.append(o)
        p["origin"] = " / ".join(origins)

    if not perfs and not errors:
        errors.append("No published performances found (check %s = %r in Monday)" % (
            sc["appears_on_schedule"], cfg["appears_on_schedule_label"]))

    # Same stage, same day, overlapping times is almost always a data entry slip.
    perfs.sort(key=lambda p: (p["date"], p["start"], p["stage"]))
    seen = {}
    for p in perfs:
        if p["id"] in seen:
            errors.append("Two sets at the same stage and time: %s and %s" % (seen[p["id"]], p["_label"]))
        seen[p["id"]] = p["_label"]
    for i, a in enumerate(perfs):
        for b in perfs[i + 1:]:
            if a["date"] == b["date"] and a["stage"] == b["stage"] and a["start"] < b["start"] < a["end"]:
                warnings.append("Overlap at %s on %s: %s (%s-%s) and %s (%s)" % (a["stage"], a["date"], a["act"], a["start"], a["end"], b["act"], b["start"]))
    for p in perfs:
        del p["_label"]

    days = []
    for d in sorted({p["date"] for p in perfs}):
        dt = datetime.date.fromisoformat(d)
        days.append({"date": d, "label": dt.strftime("%a %b ") + str(dt.day), "weekday": dt.strftime("%A")})

    stages_out = {}
    loc_order = []
    try:
        with open(os.path.join(HERE, "locations.json"), encoding="utf-8") as f:
            loc_order = [l.get("id") for l in json.load(f).get("locations", []) if l.get("id")]
    except (OSError, ValueError):
        loc_order = []
    ordered_stage_ids = [sid for sid in loc_order if sid in stage_display_counts] + sorted(
        sid for sid in stage_display_counts if sid not in loc_order
    )
    for sid in ordered_stage_ids:
        counts = stage_display_counts[sid]
        best = max(counts.items(), key=lambda kv: kv[1])[0]
        stages_out[sid] = best
        if len(counts) > 1:
            choices = ", ".join("%r (%d)" % (name, cnt) for name, cnt in counts.items())
            warnings.append("Stage %s has multiple display names in Monday (%s); using %r" % (sid, choices, best))

    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
    schedule = {"edition": edition_key, "updated": now,
                "source": {"schedule_board": ed["schedule_board"], "artist_board": ed["artist_board"]},
                "stages": stages_out, "days": days, "performances": perfs}
    artists_out = {"edition": edition_key, "updated": now, "artists": artists}
    return schedule, artists_out, errors, warnings


def _write_summary(path, payload):
    if not path:
        return
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=1, ensure_ascii=False)
        f.write("\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--edition", help="key under 'editions' in feed.config.json (or 'default')")
    ap.add_argument("--publish", action="store_true", help="write the public files in data/ (gated by public_from)")
    ap.add_argument("--check", action="store_true", help="dry-run validation only (does not download photos or write files)")
    ap.add_argument("--reprocess-photos", action="store_true", help="offline: rebuild uncropped WebPs, grid thumbnails, and face focal points from existing assets/artists/ JPEGs")
    ap.add_argument("--summary-json", help="optional path to write a JSON run summary (errors, warnings, counts)")
    args = ap.parse_args()

    if args.check and args.publish:
        raise SystemExit("Cannot combine --check and --publish.")

    with open(os.path.join(HERE, "feed.config.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    if args.reprocess_photos:
        reprocess_local_photos(cfg)
        return 0
    edition = cfg["default_edition"] if (not args.edition or args.edition == "default") else args.edition
    if edition not in cfg["editions"]:
        raise SystemExit("Unknown edition %r. Known: %s" % (edition, ", ".join(cfg["editions"])))
    token = os.environ.get("MONDAY_TOKEN")
    if not token:
        raise SystemExit("MONDAY_TOKEN is not set. Create a token in Monday (avatar > Developers > My access tokens) "
                         "and set it in this terminal only: $env:MONDAY_TOKEN = '...'")

    schedule, artists, errors, warnings = build(cfg, edition, token)

    for w in warnings:
        print("  WARNING:", w)
    for e in errors:
        print("  ERROR:  ", e)
    if errors:
        _write_summary(args.summary_json, {
            "edition": edition,
            "mode": "check" if args.check else ("publish" if args.publish else "preview"),
            "status": "error",
            "performances": len(schedule["performances"]),
            "days": len(schedule["days"]),
            "artists": len(artists["artists"]),
            "stages": schedule.get("stages") or {},
            "photo_summary": "",
            "errors": errors,
            "warnings": warnings,
            "updated": schedule["updated"],
        })
        print("%d error(s): nothing written. Fix the rows in Monday and run again." % len(errors))
        return 1

    if args.check:
        photo_warnings = []
        has_photo = 0
        for aid in sorted(artists["artists"]):
            a = artists["artists"][aid]
            cands = a.pop("_photos", [])
            if cands:
                has_photo += 1
            else:
                photo_warnings.append("No photo yet: %s" % a["name"])
        for w in photo_warnings:
            print("  WARNING:", w)
        summary = "Photos (dry run): %d of %d artists have a photo in Monday (none downloaded)." % (
            has_photo, len(artists["artists"]))
        print(summary)
        _write_summary(args.summary_json, {
            "edition": edition,
            "mode": "check",
            "status": "ok",
            "performances": len(schedule["performances"]),
            "days": len(schedule["days"]),
            "artists": len(artists["artists"]),
            "stages": schedule.get("stages") or {},
            "photo_summary": summary,
            "errors": [],
            "warnings": warnings + photo_warnings,
            "updated": schedule["updated"],
        })
        print("Check passed: %d performances over %d days, %d artists (dry run; nothing written)." % (
            len(schedule["performances"]), len(schedule["days"]), len(artists["artists"])))
        return 0

    # Publish gate: the edition's public_from date must exist and be in the past (Lafayette Central Time).
    publish = args.publish
    status = 0
    if publish:
        pf = cfg["editions"][edition].get("public_from")
        today = festival_today()
        if not pf or pf > today:
            print("PUBLISH REFUSED for edition %s: public_from is %s. Writing a preview instead." % (edition, pf or "not set"))
            publish, status = False, 2

    out_dir = os.path.join(HERE, "data") if publish else os.path.join(HERE, "data", "preview")
    os.makedirs(out_dir, exist_ok=True)

    # Photos go next to the public site only when publishing; a preview keeps them in data/preview/
    # (git-ignored), so photos of an unannounced lineup never reach the repository either.
    photo_rel = "assets/artists" if publish else "data/preview/artists"
    photo_warnings = []
    summary = sync_photos(Monday(token), cfg, artists["artists"], os.path.join(HERE, *photo_rel.split("/")),
                          photo_rel + "/", publish, photo_warnings)
    schedule["photos"] = build_photo_index(artists["artists"])
    for w in photo_warnings:
        print("  WARNING:", w)
    print(summary)

    for name, obj in (("schedule.json", schedule), ("artists.json", artists)):
        with open(os.path.join(out_dir, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, indent=1, ensure_ascii=False)
            f.write("\n")
    _write_summary(args.summary_json, {
        "edition": edition,
        "mode": "publish" if publish else "preview",
        "status": "embargoed" if status == 2 else "ok",
        "performances": len(schedule["performances"]),
        "days": len(schedule["days"]),
        "artists": len(artists["artists"]),
        "stages": schedule.get("stages") or {},
        "photo_summary": summary,
        "errors": [],
        "warnings": warnings + photo_warnings,
        "updated": schedule["updated"],
    })
    print("Wrote %s: %d performances over %d days, %d artists (%s)." % (
        os.path.relpath(out_dir, HERE), len(schedule["performances"]), len(schedule["days"]),
        len(artists["artists"]), "PUBLIC" if publish else "preview"))
    return status


if __name__ == "__main__":
    sys.exit(main())
