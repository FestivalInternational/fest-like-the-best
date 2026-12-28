#!/usr/bin/env python3
"""Assemble a clean public-only dist/ directory for static hosting (e.g., Cloudflare Pages).

Usage:
    python tools/build_dist.py            # writes dist/ in the repository root
    python tools/build_dist.py out_dir    # custom output directory

Why this exists:
    The repository contains authoring files (raw PDFs, 6.7 MB sitemap-raw.svg, Python ETL scripts,
    dev tools, tests, internal docs) that patrons never need. Publishing dist/ keeps the live
    host small, fast, and free of internal files. Standard library only (Python 3.8+).
"""
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Top-level runtime files (copied only if present, so optional/in-flight files work cleanly)
ROOT_FILES = [
    "index.html",
    "lineup.html",
    "itinerary.html",
    "planner.html",
    "print.html",
    "brand.css",
    "embed.js",
    "i18n.js",
    "routes.js",
    "overlay.js",
    "site-overlay.js",
    "common.js",
    "plan.js",
    "card.js",
    "artist.js",
    "sw.js",
    "manifest.json",
    "_headers",
]

DATA_FILES = [
    "data/schedule.json",
    "data/artists.json",
]

ASSET_FILES = [
    "assets/logo.png",
    "assets/swirl.png",
    "assets/og-image.png",
    "assets/poster-routes.json",
    "assets/sitemap.svg",
]

ASSET_DIRS = [
    "assets/map",
    "assets/icons",
    "assets/vendor",
    "assets/fonts",
    "i18n",
]

ARTIST_PHOTO_RE = re.compile(r"^\d+(?:-(?:thumb|sm))?\.(jpe?g|png|webp)$", re.I)


def copy_file(src_rel, dest_root):
    src = os.path.join(ROOT, *src_rel.split("/"))
    if not os.path.isfile(src):
        return 0
    dst = os.path.join(dest_root, *src_rel.split("/"))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(src, dst)
    return os.path.getsize(dst)


def main():
    out = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "dist")
    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(out, exist_ok=True)

    count, total_bytes = 0, 0
    for rel in ROOT_FILES + DATA_FILES + ASSET_FILES:
        sz = copy_file(rel, out)
        if sz:
            count += 1
            total_bytes += sz

    for dir_rel in ASSET_DIRS:
        src_dir = os.path.join(ROOT, *dir_rel.split("/"))
        if not os.path.isdir(src_dir):
            continue
        for dirpath, _, filenames in os.walk(src_dir):
            for name in sorted(filenames):
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, ROOT).replace(os.sep, "/")
                total_bytes += copy_file(rel, out)
                count += 1

    artists_dir = os.path.join(ROOT, "assets", "artists")
    if os.path.isdir(artists_dir):
        for name in sorted(os.listdir(artists_dir)):
            if ARTIST_PHOTO_RE.match(name):
                total_bytes += copy_file("assets/artists/" + name, out)
                count += 1

    print("Built %s: %d files (%.1f MB)" % (os.path.relpath(out, ROOT), count, total_bytes / (1024 * 1024)))


if __name__ == "__main__":
    main()
