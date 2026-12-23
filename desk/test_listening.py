"""Synthetic fixtures only. No real accounts, search queries or brand data."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs

import core
import listening

QUESTION = {
    "url": "https://stackoverflow.com/q/12345",
    "engine": "stackoverflow",
    "title": "Paper classification",
}
CONFIG = {
    "engines": [
        {"name": engine, "enabled": True} for engine, _ in listening.SOURCES.values()
    ]
}


def response(page, status=200):
    reply = Mock(status=status)
    reply.read.return_value = json.dumps(page).encode()
    return reply


class Listening(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        self.enterContext(patch.dict(os.environ, {"REPLY_SEARXNG_PORT": "8082"}))
        self.conn = self.enterContext(patch.object(listening, "HTTPConnection"))
        self.local = self.conn.return_value
        self.local.getresponse.return_value = response(CONFIG)
        core.setup()
        with core.database() as db:
            self.a, self.b = [
                core.save_brand(
                    db, {"name": name, "exclusions": "blocked", "competitors": "secret"}
                )["id"]
                for name in ("Test A", "Test B")
            ]

    def get(self):
        return listening.route("GET", self.a, {})

    def post(self, action, **kw):
        return listening.route("POST", self.a, {"action": action, **kw})

    def add(self, **kw):
        form = {
            "platform": "Stack Overflow",
            "query": "paper",
            "authorized": True,
            "hours": 6,
        }
        return self.post("add", **(form | kw))["watches"][0]["id"]

    def inbox(self):
        with core.database() as db:
            return [
                json.loads(row[0])
                for row in db.execute("SELECT data FROM items WHERE brand=?", (self.a,))
            ]

    def test_explicit_opt_in_and_query_validation(self):
        for invalid in [
            {"authorized": False},
            {"authorized": 1},
            {"hours": True},
            {"hours": 2},
            {"query": "!g paper"},
            {"query": "paper !bang"},
            {"query": "site:other.com"},
            {"query": "x" * 101},
            {"platform": "Unknown"},
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.add(**invalid)
        self.assertEqual(self.get()["watches"], [])
        listening.tick()
        self.add()
        with self.assertRaisesRegex(ValueError, "already"):
            self.add(query="PAPER")
        self.conn.assert_not_called()

    def test_local_test_only_checks_configuration(self):
        self.assertIn("Connected", self.post("test")["message"])
        self.conn.assert_called_once_with("127.0.0.1", 8082, timeout=12)
        self.local.request.assert_called_once_with("GET", "/config")
        self.assertEqual(self.get()["health"]["used"], 0)

    def test_canonical_permalinks_only(self):
        for kind, valid in {
            "Stack Overflow": "stackoverflow.com/questions/1234/sample",
            "Lemmy": "lemmy.world/post/128",
            "YouTube": "www.youtube.com/watch?v=abcdefghijk",
            "X": "x.com/sample/status/4567",
            "LinkedIn": "www.linkedin.com/posts/sample-activity-1234567-test",
            "Threads": "www.threads.com/@someone/post/sample",
            "Bluesky": "bsky.app/profile/example.org/post/aaaaaaaaaaaaa",
            "Reddit": "www.reddit.com/r/test/comments/ab234/sample/",
        }.items():
            with self.subTest(kind=kind):
                url = "https://" + valid
                self.assertTrue(listening.permalink(kind, url))
                for bad in [
                    "http://" + valid,
                    "https://other.invalid/" + valid,
                    "https://guest@" + valid,
                    "https://" + valid.split("/")[0] + "/profile",
                    url + "/../../bad",
                    None,
                    [],
                ]:
                    self.assertIsNone(listening.permalink(kind, bad))
        self.assertIsNone(
            listening.permalink(
                "YouTube", "https://www.youtube.com/watch?v=abcdefghijk&lc=child"
            )
        )
        self.assertIsNone(
            listening.permalink("Lemmy", "https://other.example/post/123")
        )
        self.assertIsNone(
            listening.permalink("X", "https://x.com.evil.invalid/me/status/123")
        )

    def test_imports_only_valid_matches_dedupes_and_keeps_dates(self):
        page = {
            "results": [
                QUESTION,
                QUESTION
                | {"url": "https://stackoverflow.com/questions/12345/alias?track=123"},
                QUESTION
                | {
                    "url": "https://stackoverflow.com/q/2345",
                    "publishedDate": "2024-01-01T00:00:00Z",
                },
                QUESTION
                | {"url": "https://stackoverflow.com/q/3333", "title": "blocked paper"},
                QUESTION
                | {"url": "https://stackoverflow.com/q/4444", "engine": "other"},
                QUESTION
                | {"url": "https://stackoverflow.com/q/5555", "title": "unrelated"},
                QUESTION | {"url": "https://other.invalid/q/635"},
                None,
                123,
            ]
        }
        self.local.getresponse.side_effect = [response(CONFIG), response(page)] * 2
        self.add()
        listening.tick()
        status = self.get()
        self.assertEqual(status["health"]["added"], 2)
        self.assertEqual(status["health"]["errors"], 0)
        self.assertEqual(
            status["watches"][0]["next_check"], status["health"]["last_success"] + 21600
        )
        items = {i["url"]: i for i in self.inbox()}
        self.assertTrue(items[QUESTION["url"]]["unknown_time"])
        self.assertEqual(
            items["https://stackoverflow.com/q/2345"]["created"], 1704067200
        )
        self.assertEqual({i["stage"] for i in items.values()}, {"New"})
        self.assertEqual(
            {i["source"] for i in items.values()}, {"SearXNG · Stack Overflow"}
        )
        # A second query containing the same links must not add them again.
        self.add(query="paper classification")
        listening.tick()
        self.assertEqual(len(self.inbox()), 2)
        self.assertEqual(self.get()["health"]["used"], 2)

    def test_only_approved_topic_and_engine_leave_workspace(self):
        self.local.getresponse.side_effect = [
            response(CONFIG),
            response({"results": []}),
        ]
        self.add(platform="Reddit")
        listening.tick()
        self.assertEqual(self.local.request.call_count, 2)
        method, path, body, _ = self.local.request.call_args.args
        self.assertEqual((method, path), ("POST", "/search"))
        self.assertEqual(
            parse_qs(body),
            {
                "format": ["json"],
                "q": ["site:reddit.com paper"],
                "engines": ["duckduckgo"],
                "pageno": ["1"],
                "safesearch": ["1"],
            },
        )
        self.assertNotIn("paper", json.dumps(self.get()["health"]))

    def test_disabled_engine_stops_before_query(self):
        self.local.getresponse.return_value = response(
            {"engines": [{"name": "stackoverflow", "enabled": False}]}
        )
        self.add()
        listening.tick()
        self.local.request.assert_called_once_with("GET", "/config")
        self.assertEqual(self.get()["health"]["errors"], 1)

    def test_provider_failure_backs_off_and_recovers(self):
        err = {"results": [], "unresponsive_engines": [["stackoverflow", "CAPTCHA"]]}
        self.local.getresponse.side_effect = [
            response(CONFIG),
            response(err),
            response(CONFIG),
            response({"results": []}),
        ]
        key = self.add()
        result = self.post("run", id=key)["watches"][0]
        self.assertIn("CAPTCHA", result["message"])
        self.assertEqual(result["last_success"], 0)
        self.assertGreater(result["next_check"] - result["last_check"], 6 * 3600)
        with self.assertRaises(ValueError):
            self.post("run", id=key)
        listening.tick()
        self.assertEqual(self.local.request.call_count, 2)
        with patch.object(
            listening.time, "time", return_value=result["next_check"] + 1
        ):
            listening.tick()
            self.assertEqual(self.get()["health"]["errors"], 0)
            self.assertTrue(self.get()["health"]["last_success"])

    def test_bad_http_never_redirects_or_echoes_private_body(self):
        for status in (301, 403, 429, 500):
            self.local.getresponse.return_value = response("private", status)
            with self.assertRaises(listening.SourceError) as error:
                listening.search("Lemmy", "paper")
            self.assertNotIn("private", str(error.exception))
        self.assertEqual(self.local.request.call_count, 4)
        self.local.getresponse.side_effect = TimeoutError("private")
        self.assertNotIn("private", self.post("test")["message"])
        self.assertEqual(self.local.close.call_count, 5)

    def test_pause_resume_remove_and_brand_isolation(self):
        key = self.add()
        for action in ("pause", "remove", "resume", "run"):
            with self.assertRaises(ValueError):
                listening.route("POST", self.b, {"action": action, "id": key})
        self.assertEqual(listening.route("GET", self.b, {})["watches"], [])
        self.post("pause", id=key)
        listening.tick()
        self.conn.assert_not_called()
        self.post("resume", id=key)
        self.assertEqual(self.get()["health"]["active"], 1)
        self.post("remove", id=key)
        self.assertEqual(self.get()["watches"], [])

    def test_concurrent_claim_and_pause_discard_results(self):
        key = self.add()

        def intercept(platform, query):
            with self.assertRaises(ValueError):
                self.post("run", id=key)
            self.post("pause", id=key)
            return [
                {
                    "text": "paper",
                    "url": QUESTION["url"],
                    "platform": platform,
                    "time": None,
                }
            ]

        with patch.object(listening, "search", side_effect=intercept):
            listening.tick()
        self.assertEqual(self.get()["health"]["used"], 1)
        self.assertEqual(self.inbox(), [])

    def test_utc_cap_survives_removal_and_covers_manual_and_worker(self):
        self.local.getresponse.side_effect = [
            response(CONFIG),
            response({"results": []}),
        ]
        with patch.object(listening, "DAILY_LIMIT", 1):
            key = self.add()
            self.post("run", id=key)
            self.post("remove", id=key)
            new = self.add()
            listening.tick()
            with self.assertRaisesRegex(ValueError, "Daily"):
                self.post("run", id=new)
            self.assertEqual(self.get()["health"]["used"], 1)
            self.assertEqual(self.local.request.call_count, 2)

    def test_manually_pasted_full_url_blocks_short_form(self):
        with core.database() as db:
            core.add(
                db,
                core.read(db, self.a),
                {
                    "text": "paper question",
                    "platform": "Stack Overflow",
                    "url": "https://stackoverflow.com/questions/12345/topic?utm_source=example",
                },
            )
        self.local.getresponse.side_effect = [
            response(CONFIG),
            response({"results": [QUESTION]}),
        ]
        self.add()
        listening.tick()
        self.assertEqual(self.get()["health"]["added"], 0)
        self.assertEqual(len(self.inbox()), 1)

    def test_bounded_worker_and_imports(self):
        page = {
            "results": [
                QUESTION | {"url": "https://stackoverflow.com/q/" + str(i + 1)}
                for i in range(50)
            ]
        }
        self.local.getresponse.side_effect = [response(CONFIG), response(page)] * 4
        for query in ("paper", "first", "second", "third"):
            self.add(query=query)
        listening.tick()
        self.assertEqual(len(self.inbox()), 10)
        self.assertEqual(self.get()["health"]["used"], 3)
        listening.tick()
        self.assertEqual(self.get()["health"]["used"], 4)

    def test_invalid_missing_or_ambiguous_dates(self):
        for value in (
            None,
            "invalid",
            "2020-01-01T12:00:00",
            "2999-01-01T12:00:00Z",
            [],
        ):
            self.assertIsNone(listening._published(value))
        self.assertEqual(listening._published("2024-01-01T03:00:00+03:00"), 1704067200)

    def test_unexpected_provider_is_an_error(self):
        self.local.getresponse.side_effect = [
            response(CONFIG),
            response({"results": [QUESTION | {"engine": "other"}]}),
        ]
        self.add()
        listening.tick()
        self.assertEqual(self.get()["health"]["errors"], 1)
        self.assertEqual(self.inbox(), [])
