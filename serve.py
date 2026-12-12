"""Local server for the festival pages that never lets the browser use stale data files.

Usage:  python serve.py            (then open http://localhost:8765/ ; python3 on Mac/Linux)
        python serve.py 9000       (different port)

Dev helper: a page served from here may POST to /__save/<name>.svg, .json or .png and the body is
written to assets/<name> (used by tools/pdf2svg.html, tools/poster-routes.html, tools/og-image.html),
or POST to /__save-data/photo-focus.json (used by tools/photo-focus.html, which writes
data/photo-focus.json and updates artist focus coordinates in data/artists.json).
Only allowlisted names, only with the X-FLTB-Save header (so other websites can't trigger it),
and the server only ever listens on 127.0.0.1.
"""
import functools
import gzip
import http.server
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SAVE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}\.(svg|json|png)$")
# The map pictures made by tools/map-images.html: assets/map/base.webp, icons.svg, info.json, tiles/<z>/<x>_<y>.webp
SAVE_MAP = re.compile(r"^map/(base\.webp|icons\.svg|info\.json|tiles/[0-9]/[0-9]{1,3}_[0-9]{1,3}\.webp)$")
SAVE_MAX = 64 * 1024 * 1024
COMPRESS_EXTS = {".html", ".js", ".css", ".json", ".svg"}


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map, **{
        ".woff2": "font/woff2",
        ".webp": "image/webp",
    })

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, must-revalidate")
        super().end_headers()

    def do_GET(self):
        accept = self.headers.get("Accept-Encoding") or ""
        if "gzip" in accept and not self.headers.get("Range"):
            fs_path = self.translate_path(self.path)
            ext = os.path.splitext(fs_path)[1].lower()
            if ext in COMPRESS_EXTS and os.path.isfile(fs_path):
                try:
                    with open(fs_path, "rb") as f:
                        raw = f.read()
                    gz = gzip.compress(raw, compresslevel=6)
                    self.send_response(200)
                    self.send_header("Content-Type", self.guess_type(fs_path))
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Vary", "Accept-Encoding")
                    self.send_header("Content-Length", str(len(gz)))
                    self.end_headers()
                    self.wfile.write(gz)
                    return
                except OSError:
                    pass
        super().do_GET()

    def _save_photo_focus(self, data):
        try:
            doc = json.loads(data.decode("utf-8"))
        except ValueError:
            self.send_error(400, "not json")
            return
        if not isinstance(doc, dict) or not isinstance(doc.get("overrides"), dict):
            self.send_error(400, "expected {overrides: {...}}")
            return
        clean = {}
        for aid, val in sorted(doc["overrides"].items()):
            if not re.match(r"^[A-Za-z0-9_.-]{1,64}$", str(aid)) or not isinstance(val, dict):
                self.send_error(400, "invalid override entry")
                return
            f = val.get("focus")
            if not isinstance(f, list) or len(f) != 2:
                self.send_error(400, "invalid focus")
                return
            try:
                fx = max(0, min(100, int(round(float(f[0])))))
                fy = max(0, min(100, int(round(float(f[1])))))
            except (TypeError, ValueError):
                self.send_error(400, "invalid focus numbers")
                return
            entry = {"focus": [fx, fy]}
            asset = str(val.get("asset") or "").strip()
            if asset and re.match(r"^[A-Za-z0-9_.-]{1,64}$", asset):
                entry["asset"] = asset
            clean[str(aid)] = entry
        out_doc = {
            "_about": "Manual artist photo focal points [x%, y%] set via tools/photo-focus.html. Overrides auto face detection while an artist's Monday asset ID is unchanged.",
            "overrides": clean,
        }
        focus_path = os.path.join(HERE, "data", "photo-focus.json")
        os.makedirs(os.path.dirname(focus_path), exist_ok=True)
        with open(focus_path, "w", encoding="utf-8") as f:
            json.dump(out_doc, f, indent=1, sort_keys=True)
            f.write("\n")

        # Also patch data/artists.json and data/schedule.json["photos"] right away so refreshing lineup.html reflects changes immediately.
        updated = 0
        artists_path = os.path.join(HERE, "data", "artists.json")
        schedule_path = os.path.join(HERE, "data", "schedule.json")
        sources_path = os.path.join(HERE, "assets", "artists", "sources.json")
        default_focus = [50, 30]
        try:
            with open(os.path.join(HERE, "feed.config.json"), encoding="utf-8") as f:
                df = (json.load(f).get("photos") or {}).get("default_focus")
                if isinstance(df, list) and len(df) == 2:
                    default_focus = [int(round(float(df[0]))), int(round(float(df[1])))]
        except (OSError, ValueError, TypeError):
            pass
        if os.path.isfile(artists_path):
            try:
                with open(artists_path, encoding="utf-8") as f:
                    arts_doc = json.load(f)
                try:
                    with open(sources_path, encoding="utf-8") as f:
                        sources = json.load(f)
                except (OSError, ValueError):
                    sources = {}
                focus_by_id = {}
                for aid, a in (arts_doc.get("artists") or {}).items():
                    if not a.get("photo"):
                        continue
                    src_entry = sources.get(aid) or {}
                    cur_asset = str(src_entry.get("asset") or "")
                    ov = clean.get(aid)
                    if ov and (not ov.get("asset") or not cur_asset or ov["asset"] == cur_asset):
                        a["focus"], a["focus_src"] = list(ov["focus"]), "manual"
                    elif isinstance(src_entry.get("auto_focus"), list) and src_entry.get("auto_focus_kind") == "face":
                        a["focus"], a["focus_src"] = list(src_entry["auto_focus"]), "face"
                    else:
                        a["focus"], a["focus_src"] = list(default_focus), "default"
                    focus_by_id[aid] = list(a["focus"])
                    updated += 1
                with open(artists_path, "w", encoding="utf-8") as f:
                    json.dump(arts_doc, f, indent=1, ensure_ascii=False)
                    f.write("\n")
                if os.path.isfile(schedule_path) and focus_by_id:
                    try:
                        with open(schedule_path, encoding="utf-8") as f:
                            sched_doc = json.load(f)
                        photos_map = sched_doc.get("photos")
                        if isinstance(photos_map, dict):
                            for aid, fxy in focus_by_id.items():
                                if isinstance(photos_map.get(aid), dict):
                                    photos_map[aid]["focus"] = fxy
                            with open(schedule_path, "w", encoding="utf-8") as f:
                                json.dump(sched_doc, f, indent=1, ensure_ascii=False)
                                f.write("\n")
                    except (OSError, ValueError):
                        pass
            except (OSError, ValueError):
                pass
        body = ("saved data/photo-focus.json (%d override(s), updated %d artists)" % (len(clean), updated)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.headers.get("X-FLTB-Save") != "1":
            self.send_error(404)
            return
        if self.path == "/__save-data/photo-focus.json":
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= SAVE_MAX:
                self.send_error(413)
                return
            self._save_photo_focus(self.rfile.read(length))
            return
        name = self.path[len("/__save/"):] if self.path.startswith("/__save/") else ""
        if not (SAVE_NAME.match(name) or SAVE_MAP.match(name)):
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= SAVE_MAX:
            self.send_error(413)
            return
        data = self.rfile.read(length)
        if name.endswith(".svg") and b"<svg" not in data[:4096]:
            self.send_error(400, "not an svg")
            return
        if name.endswith(".png") and not data.startswith(bytes([0x89]) + b"PNG"):
            self.send_error(400, "not a png")
            return
        if name.endswith(".webp") and not (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
            self.send_error(400, "not a webp")
            return
        if name.endswith(".json"):
            try:
                json.loads(data.decode("utf-8"))
            except ValueError:
                self.send_error(400, "not json")
                return
        out = os.path.join(HERE, "assets", *name.split("/"))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, "wb") as f:
            f.write(data)
        body = ("saved assets/%s (%d bytes)" % (name, length)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    port = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 8765))
    handler = functools.partial(NoCacheHandler, directory=HERE)
    http.server.ThreadingHTTPServer.request_queue_size = 64   # default 5 drops connections when two test runs load pages at once
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print("Serving on http://localhost:%d/  (Ctrl+C to stop)" % port)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
