"""Unit tests for the Python data pipeline (standard library only).

Run from the repository root:
    python -m unittest discover -s tests -p "test_*.py" -v
"""
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import build_feed  # noqa: E402
import build_routes  # noqa: E402


class _FakeResp:
    def __init__(self, payload):
        self._buf = io.BytesIO(payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8"))

    def read(self, n=-1):
        return self._buf.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class TestBuildFeedHelpers(unittest.TestCase):
    def test_hhmm(self):
        self.assertEqual(build_feed.hhmm({"hour": 9, "minute": 5}), "09:05")
        self.assertEqual(build_feed.hhmm({"hour": 20, "minute": None}), "20:00")
        self.assertIsNone(build_feed.hhmm({"hour": None, "minute": 0}))
        self.assertIsNone(build_feed.hhmm(None))

    def test_photo_candidates_priority_and_filter(self):
        ac = {"photo_preferred": "c1", "photo_resized": "c2", "photo_band": "c3"}
        cols = {
            "c1": {"files": [{"asset_id": "10", "name": "notes.pdf"}, {"asset_id": "11", "name": "hero.PNG"}]},
            "c2": {"files": [{"asset_id": "12", "name": "mid.jpg"}]},
            "c3": {"files": [{"asset_id": "13", "name": "band.webp"}]},
        }
        with open(os.path.join(ROOT, "feed.config.json"), encoding="utf-8") as f:
            photo_cols = json.load(f)["photos"]["columns"]
        self.assertEqual(photo_cols, ["photo_resized", "photo_preferred", "photo_band"])
        cands = build_feed.photo_candidates(cols, ac, photo_cols)
        self.assertEqual([c["asset"] for c in cands], ["12", "11", "13"])
        self.assertEqual([c["column"] for c in cands], ["photo_resized", "photo_preferred", "photo_band"])

    def test_format_stage_name(self):
        opts = {
            "acronyms": ["LUS", "LFT", "LA", "CODOFIL"],
            "lowercase_words": ["de", "des", "du", "et", "le", "les", "of", "the", "and"],
        }
        self.assertEqual(build_feed.format_stage_name("SCÈNE LUS INTERNATIONALE", opts), "Scène LUS Internationale")
        self.assertEqual(build_feed.format_stage_name("SCÈNE OCHSNER LAFAYETTE GENERAL FAIS DO DO", opts), "Scène Ochsner Lafayette General Fais Do Do")
        self.assertEqual(build_feed.format_stage_name("SCÈNE WELLCARE LAFAYETTE", opts), "Scène Wellcare Lafayette")
        self.assertEqual(build_feed.format_stage_name("LUS LA CRAFT BIERGARTEN", opts), "LUS LA Craft Biergarten")
        self.assertEqual(build_feed.format_stage_name("PAVILLON DE CUISINE", opts), "Pavillon de Cuisine")
        self.assertEqual(build_feed.format_stage_name("SCÈNE DES JEUNES", opts), "Scène des Jeunes")
        # Mixed-case titles are preserved verbatim (custom sponsor casing untouched)
        self.assertEqual(build_feed.format_stage_name("Scène Francosphère CODOFIL", opts), "Scène Francosphère CODOFIL")
        self.assertEqual(build_feed.format_stage_name("Sonic Scène des Jeunes", opts), "Sonic Scène des Jeunes")

    def test_festival_today_iso_format(self):
        today = build_feed.festival_today()
        self.assertRegex(today, r"^\d{4}-\d{2}-\d{2}$")

    def test_urlopen_retry_recovers_after_429(self):
        err429 = urllib.error.HTTPError("https://api.monday.com/v2", 429, "Too Many Requests", {"Retry-After": "0"}, io.BytesIO(b""))
        ok_resp = _FakeResp({"data": {"ok": True}})
        with mock.patch("urllib.request.urlopen", side_effect=[err429, ok_resp]) as m_open, \
             mock.patch("time.sleep") as m_sleep:
            with build_feed._urlopen_retry(urllib.request.Request("https://api.monday.com/v2"), retries=2, backoff=0.01) as resp:
                self.assertEqual(json.load(resp), {"data": {"ok": True}})
        self.assertEqual(m_open.call_count, 2)
        m_sleep.assert_called_once()

    def test_urlopen_retry_does_not_retry_401(self):
        err401 = urllib.error.HTTPError("https://api.monday.com/v2", 401, "Unauthorized", {}, io.BytesIO(b"bad token"))
        with mock.patch("urllib.request.urlopen", side_effect=err401) as m_open, \
             mock.patch("time.sleep") as m_sleep:
            with self.assertRaises(urllib.error.HTTPError):
                build_feed._urlopen_retry(urllib.request.Request("https://api.monday.com/v2"), retries=3, backoff=0.01)
        self.assertEqual(m_open.call_count, 1)
        m_sleep.assert_not_called()


class TestBuildFeedBuild(unittest.TestCase):
    def _sample_cfg(self):
        with open(os.path.join(ROOT, "feed.config.json"), encoding="utf-8") as f:
            return json.load(f)

    def test_build_sanitizes_urls_and_validates(self):
        cfg = self._sample_cfg()
        sc, ac = cfg["schedule_columns"], cfg["artist_columns"]
        fake_rows = [
            {
                "id": "1", "name": "Thu Set 1", "group": {"id": "g1", "title": "SCÈNE OCHSNER LAFAYETTE GENERAL FAIS DO DO"},
                "column_values": [
                    {"id": sc["date"], "date": "2026-04-23"},
                    {"id": sc["start"], "hour": 18, "minute": 0},
                    {"id": sc["end"], "hour": 19, "minute": 15},
                    {"id": sc["stage"], "label": "Fais Do Do"},
                    {"id": sc["appears_on_schedule"], "label": "Yes"},
                    {"id": sc["sponsor"], "display_value": "- Sponsor X"},
                    {"id": sc["artist_links"][0], "linked_item_ids": ["999"]},
                    {"id": sc["artist_links"][1], "linked_item_ids": []},
                    {"id": sc["artist_links"][2], "linked_item_ids": []},
                    {"id": sc["artist_links"][3], "linked_item_ids": []},
                ],
            },
            {
                "id": "2", "name": "Hidden Draft", "group": {"id": "g_draft", "title": "HIDDEN DRAFT GROUP"},
                "column_values": [
                    {"id": sc["date"], "date": "2026-04-23"},
                    {"id": sc["start"], "hour": 20, "minute": 0},
                    {"id": sc["end"], "hour": 21, "minute": 0},
                    {"id": sc["stage"], "label": "Fais Do Do"},
                    {"id": sc["appears_on_schedule"], "label": "No"},
                    {"id": sc["sponsor"], "display_value": ""},
                    {"id": sc["artist_links"][0], "linked_item_ids": ["999"]},
                    {"id": sc["artist_links"][1], "linked_item_ids": []},
                    {"id": sc["artist_links"][2], "linked_item_ids": []},
                    {"id": sc["artist_links"][3], "linked_item_ids": []},
                ],
            },
            {
                "id": "3", "name": "Early AM Slip", "group": {"id": "g2", "title": "SCÈNE LUS INTERNATIONALE"},
                "column_values": [
                    {"id": sc["date"], "date": "2026-04-23"},
                    {"id": sc["start"], "hour": 8, "minute": 45},
                    {"id": sc["end"], "hour": 9, "minute": 45},
                    {"id": sc["stage"], "label": "Internationale"},
                    {"id": sc["appears_on_schedule"], "label": "Yes"},
                    {"id": sc["sponsor"], "display_value": ""},
                    {"id": sc["artist_links"][0], "linked_item_ids": ["999"]},
                    {"id": sc["artist_links"][1], "linked_item_ids": []},
                    {"id": sc["artist_links"][2], "linked_item_ids": []},
                    {"id": sc["artist_links"][3], "linked_item_ids": []},
                ],
            },
        ]
        fake_artists = [{
            "id": "999", "name": "Raw Name",
            "column_values": [
                {"id": ac["print_name"], "text": "Zydeco Test Band"},
                {"id": ac["origin"], "text": "Louisiana"},
                {"id": ac["genre"], "text": "Zydeco"},
                {"id": ac["bio_en"], "text": "Great band."},
                {"id": ac["website"], "url": "https://example.com"},
                {"id": ac["facebook"], "url": "javascript:alert(1)"},
                {"id": ac["instagram"], "url": "data:text/html,xss"},
                {"id": ac["video"], "url": "http://youtu.be/abc"},
                {"id": ac["photo_preferred"], "files": []},
                {"id": ac["photo_resized"], "files": []},
                {"id": ac["photo_band"], "files": []},
            ],
        }]

        with mock.patch.object(build_feed.Monday, "board_items", return_value=fake_rows), \
             mock.patch.object(build_feed.Monday, "board_columns", return_value=set(ac.values())), \
             mock.patch.object(build_feed.Monday, "items_by_id", return_value=fake_artists):
            sched, arts, errors, warnings = build_feed.build(cfg, "2026", "fake-token")

        self.assertEqual(errors, [])
        self.assertEqual(len(sched["performances"]), 2)
        self.assertEqual(sched["stages"], {
            "internationale": "Scène LUS Internationale",
            "faisdodo": "Scène Ochsner Lafayette General Fais Do Do",
        })
        self.assertTrue(any("Starts before" in w for w in warnings))
        a = arts["artists"]["999"]
        self.assertEqual(a["name"], "Zydeco Test Band")
        # Non-http(s) URLs must never reach the public JSON.
        self.assertEqual(a["links"], {"website": "https://example.com", "video": "http://youtu.be/abc"})

    def test_stage_display_conflict_warns_and_ignores_placeholder_groups(self):
        cfg = self._sample_cfg()
        sc = cfg["schedule_columns"]

        def make_row(idx, start_h, group_title):
            return {
                "id": str(idx), "name": "Thu - Event %d" % idx, "group": {"id": "g%d" % idx, "title": group_title},
                "column_values": [
                    {"id": sc["date"], "date": "2026-04-23"},
                    {"id": sc["start"], "hour": start_h, "minute": 0},
                    {"id": sc["end"], "hour": start_h + 1, "minute": 0},
                    {"id": sc["stage"], "label": "Fais Do Do"},
                    {"id": sc["appears_on_schedule"], "label": "Yes"},
                    {"id": sc["sponsor"], "display_value": ""},
                ] + [{"id": lid, "linked_item_ids": []} for lid in sc["artist_links"]],
            }

        fake_rows = [
            make_row(1, 14, "SCÈNE OCHSNER LAFAYETTE GENERAL FAIS DO DO"),
            make_row(2, 16, "SCÈNE OSCHNER LAFAYETTE GENERAL FAIS DO DO"),
            make_row(3, 18, "SCÈNE OCHSNER LAFAYETTE GENERAL FAIS DO DO"),
            make_row(4, 20, "TBA's for placeholders"),
        ]
        with mock.patch.object(build_feed.Monday, "board_items", return_value=fake_rows):
            sched, _arts, errors, warnings = build_feed.build(cfg, "2026", "fake-token")
        self.assertEqual(errors, [])
        self.assertEqual(sched["stages"], {"faisdodo": "Scène Ochsner Lafayette General Fais Do Do"})
        self.assertTrue(any("multiple display names" in w for w in warnings))
        self.assertFalse(any("TBA" in w for w in warnings))

    def test_embargo_refuses_publish_for_2027(self):
        cfg = self._sample_cfg()
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "feed.config.json"), "w", encoding="utf-8") as f:
                json.dump(cfg, f)
            fake_sched = {"edition": "2027", "updated": "2026-12-05T00:00:00+00:00", "source": {}, "days": [], "performances": []}
            fake_arts = {"edition": "2027", "updated": "2026-12-05T00:00:00+00:00", "artists": {}}
            with mock.patch.object(build_feed, "HERE", tmp), \
                 mock.patch.object(build_feed, "build", return_value=(fake_sched, fake_arts, [], [])), \
                 mock.patch.dict(os.environ, {"MONDAY_TOKEN": "fake"}), \
                 mock.patch.object(sys, "argv", ["build_feed.py", "--edition", "2027", "--publish"]):
                rc = build_feed.main()
            self.assertEqual(rc, 2)
            self.assertFalse(os.path.exists(os.path.join(tmp, "data", "schedule.json")))
            self.assertTrue(os.path.exists(os.path.join(tmp, "data", "preview", "schedule.json")))

    def test_missing_schedule_column_reports_clear_error_instead_of_keyerror(self):
        cfg = self._sample_cfg()
        sc = cfg["schedule_columns"]
        # Simulate a Monday board where the configured end-time column ID was removed or renamed.
        bad_rows = [{
            "id": "1", "name": "Thu Set 1", "group": {"id": "g1", "title": "SCÈNE LUS INTERNATIONALE"},
            "column_values": [
                {"id": sc["date"], "date": "2026-04-23"},
                {"id": sc["start"], "hour": 18, "minute": 0},
                # intentionally omit sc["end"]
                {"id": sc["stage"], "label": "Internationale"},
                {"id": sc["appears_on_schedule"], "label": "Yes"},
                {"id": sc["sponsor"], "display_value": ""},
            ] + [{"id": lid, "linked_item_ids": []} for lid in sc["artist_links"]],
        }]
        with mock.patch.object(build_feed.Monday, "board_items", return_value=bad_rows):
            _sched, _arts, errors, _warnings = build_feed.build(cfg, "2026", "fake-token")
        self.assertTrue(any(sc["end"] in e and "end" in e for e in errors))

    def test_sync_photos_appends_asset_version_cache_buster(self):
        cfg = self._sample_cfg()
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "999.jpg"), "wb") as f:
                f.write(b"fake-jpg")
            with open(os.path.join(tmp, "999.webp"), "wb") as f:
                f.write(b"fake-webp")
            with open(os.path.join(tmp, "999-thumb.webp"), "wb") as f:
                f.write(b"fake-thumb")
            with open(os.path.join(tmp, "999-sm.webp"), "wb") as f:
                f.write(b"fake-sm")
            with open(os.path.join(tmp, "sources.json"), "w", encoding="utf-8") as f:
                json.dump({
                    "999": {
                        "asset": "3012923781", "column": "photo_preferred",
                        "file": "999.jpg", "webp": "999.webp", "webp_uncropped": True,
                        "thumb": "999-thumb.webp", "sm": "999-sm.webp",
                        "auto_focus": [42, 22], "auto_focus_kind": "face", "faces": 1,
                    }
                }, f)
            artists = {"999": {"name": "Test Band", "_photos": [{"asset": "3012923781", "column": "photo_preferred", "ext": "jpg"}]}}
            warnings = []
            build_feed.sync_photos(build_feed.Monday("fake"), cfg, artists, tmp, "assets/artists/", True, warnings)
        self.assertEqual(artists["999"]["photo"], "assets/artists/999.jpg?v=3012923781")
        self.assertEqual(artists["999"]["photo_webp"], "assets/artists/999.webp?v=3012923781")
        self.assertEqual(artists["999"]["photo_thumb"], "assets/artists/999-thumb.webp?v=3012923781")
        self.assertEqual(artists["999"]["photo_sm"], "assets/artists/999-sm.webp?v=3012923781")
        self.assertEqual(artists["999"]["focus"], [42, 22])
        self.assertEqual(artists["999"]["focus_src"], "face")
        self.assertEqual(warnings, [])
        idx = build_feed.build_photo_index(artists)
        self.assertEqual(idx["999"], {
            "jpg": "assets/artists/999.jpg?v=3012923781",
            "sm": "assets/artists/999-sm.webp?v=3012923781",
            "thumb": "assets/artists/999-thumb.webp?v=3012923781",
            "webp": "assets/artists/999.webp?v=3012923781",
            "focus": [42, 22],
        })

    def test_resolve_focus_priority_and_asset_invalidation(self):
        entry = {"auto_focus": [64, 52], "auto_focus_kind": "face"}
        overrides = {
            "1": {"focus": [30, 20], "asset": "a1"},
            "2": {"focus": [75, 40]},
        }
        # Matching asset uses manual override
        self.assertEqual(build_feed.resolve_focus("1", "a1", entry, overrides, [50, 30]), ([30, 20], "manual"))
        # New photo asset invalidates stale override and falls back to auto face detection
        self.assertEqual(build_feed.resolve_focus("1", "a2", entry, overrides, [50, 30]), ([64, 52], "face"))
        # Override without pinned asset still applies
        self.assertEqual(build_feed.resolve_focus("2", "any", entry, overrides, [50, 30]), ([75, 40], "manual"))
        # No override and no detected face falls back to default focus
        self.assertEqual(build_feed.resolve_focus("3", "a3", {"auto_focus_kind": "default"}, overrides, [50, 30]), ([50, 30], "default"))

    def test_check_mode_validates_without_writing_data_or_downloading(self):
        cfg = self._sample_cfg()
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "feed.config.json"), "w", encoding="utf-8") as f:
                json.dump(cfg, f)
            summary_path = os.path.join(tmp, "summary.json")
            fake_sched = {"edition": "2026", "updated": "2026-12-11T00:00:00+00:00", "source": {}, "stages": {}, "days": [{"date": "2026-04-23"}], "performances": [{"id": "p1"}]}
            fake_arts = {"edition": "2026", "updated": "2026-12-11T00:00:00+00:00", "artists": {
                "1": {"name": "Has Photo", "_photos": [{"asset": "55", "column": "photo_band", "ext": "jpg"}]},
                "2": {"name": "No Photo Band", "_photos": []},
            }}
            with mock.patch.object(build_feed, "HERE", tmp), \
                 mock.patch.object(build_feed, "build", return_value=(fake_sched, fake_arts, [], ["Sample warning"])), \
                 mock.patch.object(build_feed, "sync_photos") as m_photos, \
                 mock.patch.dict(os.environ, {"MONDAY_TOKEN": "fake"}), \
                 mock.patch.object(sys, "argv", ["build_feed.py", "--edition", "default", "--check", "--summary-json", summary_path]):
                rc = build_feed.main()
            self.assertEqual(rc, 0)
            m_photos.assert_not_called()
            self.assertFalse(os.path.exists(os.path.join(tmp, "data")))
            with open(summary_path, encoding="utf-8") as f:
                summary = json.load(f)
            self.assertEqual(summary["edition"], "2026")
            self.assertEqual(summary["mode"], "check")
            self.assertEqual(summary["status"], "ok")
            self.assertIn("No photo yet: No Photo Band", summary["warnings"])


class TestMondayPanelCallback(unittest.TestCase):
    def _load_callback(self):
        import importlib.util
        path = os.path.join(ROOT, "tools", "monday_panel_callback.py")
        spec = importlib.util.spec_from_file_location("monday_panel_callback", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def test_format_report_and_column_values(self):
        cb = self._load_callback()
        summary = {
            "edition": "2026",
            "performances": 98,
            "days": 5,
            "artists": 64,
            "photo_summary": "Photos: 60 artists have one.",
            "errors": [],
            "warnings": ["No photo yet: Band X"],
        }
        headline, md, plain = cb.format_report(
            "success", "publish", "2026", summary, True, "", "https://github.com/org/repo/actions/runs/1", "https://schedule.festivalinternational.org/"
        )
        self.assertIn("Published 2026 schedule", headline)
        self.assertIn("No photo yet: Band X", md)
        self.assertIn("No photo yet: Band X", plain)

        vals_ok = cb.build_column_values("success", "publish", "https://run", "https://schedule.festivalinternational.org/")
        self.assertEqual(vals_ok["status"], {"label": "Report Created"})
        self.assertEqual(vals_ok["link"]["url"], "https://schedule.festivalinternational.org/")

        vals_err = cb.build_column_values("error", "publish", "https://run", "https://schedule.festivalinternational.org/")
        self.assertEqual(vals_err["status"], {"label": "Error"})
        self.assertEqual(vals_err["link"]["url"], "https://run")

    def test_main_skips_monday_gracefully_without_panel_token(self):
        cb = self._load_callback()
        with tempfile.TemporaryDirectory() as tmp:
            step_file = os.path.join(tmp, "step.md")
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": step_file, "MONDAY_PANEL_TOKEN": ""}, clear=False), \
                 mock.patch.object(cb, "update_monday_panel") as m_upd:
                rc = cb.main(["--outcome", "success", "--mode", "check", "--edition", "2026", "--item-id", "9001"])
            self.assertEqual(rc, 0)
            m_upd.assert_not_called()
            self.assertTrue(os.path.isfile(step_file))

    def test_main_posts_update_when_panel_token_present(self):
        cb = self._load_callback()
        with mock.patch.dict(os.environ, {"MONDAY_PANEL_TOKEN": "fake-panel-token"}, clear=False), \
             mock.patch.object(cb, "update_monday_panel") as m_upd:
            rc = cb.main([
                "--outcome", "error", "--mode", "publish", "--edition", "2027",
                "--message", "Edition 2027 is still embargoed.", "--item-id", "9001", "--run-url", "https://run/1",
            ])
        self.assertEqual(rc, 0)
        m_upd.assert_called_once()
        args = m_upd.call_args[0]
        self.assertEqual(args[1], cb.DEFAULT_BOARD_ID)
        self.assertEqual(args[2], "9001")
        self.assertEqual(args[3]["status"], {"label": "Error"})
        self.assertIn("embargoed", args[4])


class TestBuildRoutes(unittest.TestCase):
    def test_poster_to_latlng_identity_origin(self):
        geo = {"origin": [30.2245, -92.0185], "m": [[1, 0, 0], [0, 1, 0]]}
        lat, lng = build_routes.poster_to_latlng(geo, [0, 0])
        self.assertAlmostEqual(lat, 30.2245, places=6)
        self.assertAlmostEqual(lng, -92.0185, places=6)


if __name__ == "__main__":
    unittest.main()
