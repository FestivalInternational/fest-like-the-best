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
        cands = build_feed.photo_candidates(cols, ac, ["photo_preferred", "photo_resized", "photo_band"])
        self.assertEqual([c["asset"] for c in cands], ["11", "12", "13"])
        self.assertEqual([c["column"] for c in cands], ["photo_preferred", "photo_resized", "photo_band"])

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


class TestBuildRoutes(unittest.TestCase):
    def test_poster_to_latlng_identity_origin(self):
        geo = {"origin": [30.2245, -92.0185], "m": [[1, 0, 0], [0, 1, 0]]}
        lat, lng = build_routes.poster_to_latlng(geo, [0, 0])
        self.assertAlmostEqual(lat, 30.2245, places=6)
        self.assertAlmostEqual(lng, -92.0185, places=6)


if __name__ == "__main__":
    unittest.main()
