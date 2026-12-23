"""Synthetic pages only. All provider calls are intercepted."""

import json
import os
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import Mock, patch

import core
import discovery
import feeds
import jobs
import scrapier
import server

REDDIT = "reddit-post-search"
X = "twitter-post-search"
VIDEO = "abcdefghijk"
TOPIC = "Can you recommend paper?"
PAGE = {
    "success": True,
    "data": {
        "posts": [
            {
                "title": TOPIC,
                "author_id": "ignored",
                "post_id": "abc123",
                "created_time": datetime.now(UTC).isoformat(),
                "score": 42,
            }
        ],
        "next_cursor": "do not follow",
    },
}


class Discovery(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        self.http = self.enterContext(patch.object(scrapier, "HTTPSConnection"))
        self.yt = self.enterContext(patch.object(feeds, "HTTPSConnection"))
        self.enterContext(
            patch.dict(
                os.environ,
                {
                    "REPLY_SCRAPIER_KEY": "dummy",
                    "REPLY_SCRAPIER_SOURCES": REDDIT,
                    "REPLY_SCRAPIER_DAILY": "10",
                    "REPLY_YOUTUBE_KEY": "dummy",
                    "REPLY_YOUTUBE_VIDEOS": VIDEO,
                },
            )
        )
        self.enterContext(patch.object(discovery, "PENDING", {}))
        core.setup()
        with core.database() as db:
            self.a, self.b = [
                core.save_brand(
                    db, {"name": n, "keywords": "paper", "exclusions": "blocked"}
                )["id"]
                for n in ("A", "B")
            ]

    def call(self, brand, action="", **args):
        return server.api(
            "POST" if action else "GET",
            f"/api/brands/{brand}/discovery",
            {"action": action, **args},
        )

    def items(self, brand):
        return server.api("GET", f"/api/brands/{brand}/items", {})

    def test_timestamp_and_edit_version(self):
        stamp = int(datetime.now(UTC).timestamp()) - 3600
        key = str((stamp * 1000 - 1288834974657) << 22)
        row = scrapier.row(X, {"id": key, "text": TOPIC})
        self.assertEqual(row["time"], stamp)
        with core.database() as db:
            b = core.read(db, self.a)
            i = core.add(db, b, row, stamp)
            core.edit(db, b, i["id"], {"notes": "new note"})
            with self.assertRaises(ValueError):
                core.edit(db, b, i["id"], {"revision": i["revision"], "notes": "lost"})

    def test_normalization(self):
        examples = [
            (
                "linkedin-post-search",
                "posts",
                {"description": TOPIC, "url": "https://linkedin.com/posts/123?x=1"},
            ),
            ("youtube-search-full", "items", {"title": TOPIC, "id": VIDEO}),
            (
                "youtube-comments-scraper",
                "comments",
                {"comment": TOPIC, "video_id": VIDEO, "cid": "abc"},
            ),
            (X, "results", {"id": "1234", "text": TOPIC}),
            (REDDIT, "posts", {"title": TOPIC, "post_id": "abcd"}),
        ]
        for slug, key, item in examples:
            rows, ignored, more = scrapier.parse(
                slug, {"results": {key: [item | {"author": "private"}, {}]}}
            )
            self.assertEqual(len(rows), 1)
            self.assertEqual(ignored, 1)
            self.assertNotIn("private", str(rows))
            self.assertFalse(more)
        self.assertEqual(scrapier.parameters(REDDIT, "paper")["include_body"], "false")
        self.assertEqual(
            scrapier.parameters("linkedin-post-search", "paper")["include_comments"],
            "false",
        )
        self.assertEqual(
            scrapier.parameters("youtube-search-full", "paper")["fetch_metadata"],
            "false",
        )
        for term in ("@person", "https://x.com/1", "a\nb"):
            with self.assertRaises(ValueError):
                scrapier.parameters(X, term)
        with self.assertRaises(ValueError):
            scrapier.parse(X, {"result_format": "fragments", "results": {}})

    def test_offline_preview(self):
        page = {
            "results": [
                {"text": TOPIC, "id": "4321"},
                {"text": "blocked", "id": "3214"},
                {"text": "Other", "id": "4321"},
            ]
        }
        res = self.call(self.a, "preview", source=X, page=page)
        self.assertEqual((res["count"], res["skipped"]), (1, 2))
        self.assertEqual(self.items(self.a), [])
        for brand, authorized in ((self.a, False), (self.b, True)):
            with self.assertRaises(ValueError):
                self.call(
                    brand, "import", confirm=res["confirm"], authorized=authorized
                )
        self.call(self.a, "import", confirm=res["confirm"], authorized=True)
        self.assertFalse(self.items(self.a)[0]["high_intent"])
        self.assertEqual(self.items(self.a)[0]["factors"]["freshness"], 0)
        self.assertEqual(self.call(self.a, "preview", source=X, page=page)["count"], 0)
        self.http.assert_not_called()

    def test_single_live_contract_with_stubs(self):
        with self.assertRaises(ValueError):
            self.call(self.a, "quote", source=X, term="topic")
        quote = self.call(self.a, "quote", source=REDDIT, term="paper")
        self.http.assert_not_called()

        def response(body):
            return Mock(status=200, read=Mock(return_value=json.dumps(body).encode()))

        conn = self.http.return_value
        conn.getresponse.side_effect = [
            response(
                {
                    "endpoints": [
                        {
                            "apis": [
                                {"endpoint": "/reddit-post-search/", "cost_credit": 10}
                            ]
                        }
                    ]
                }
            ),
            response(PAGE),
        ]
        result = self.call(
            self.a, "search", confirm=quote["confirm"], authorized=True, term="ignored"
        )
        self.assertTrue(result["more"])
        self.assertEqual(result["added"], 1)
        self.assertTrue(self.items(self.a)[0]["high_intent"])
        self.assertNotIn("ignored", str(self.items(self.a)))
        self.assertEqual(self.call(self.b)["used"], 10)
        self.assertEqual(self.call(self.b)["runs"], [])
        with self.assertRaises(ValueError):
            self.call(self.b, "quote", source=REDDIT, term="paper")
        with self.assertRaises(ValueError):
            self.call(self.a, "search", confirm=quote["confirm"], authorized=True)
        self.assertEqual(conn.request.call_count, 2)
        args = conn.request.call_args.args
        self.assertEqual(args[:2], ("POST", "/api/v2/reddit-post-search/"))
        self.assertEqual(json.loads(args[2])["queries"], "paper")
        self.assertEqual(args[3]["X-API-Key"], "dummy")

    def test_price_mismatch(self):
        token = self.call(self.a, "quote", source=REDDIT, term="paper")["confirm"]
        self.http.return_value.getresponse.return_value = Mock(
            status=200, read=Mock(return_value=b'{"endpoints":[]}')
        )
        with self.assertRaises(RuntimeError):
            self.call(self.a, "search", authorized=True, confirm=token)
        self.assertEqual(self.call(self.a)["used"], 0)
        self.http.return_value.request.assert_called_once_with(
            "GET", "/api/v2/endpoints"
        )

    def test_unknown_charge(self):
        quote = self.call(self.a, "quote", source=REDDIT, term="paper")
        with (
            patch.object(scrapier, "price_check"),
            patch.object(scrapier, "fetch", side_effect=TimeoutError),
            self.assertRaises(RuntimeError),
        ):
            self.call(self.a, "search", authorized=True, confirm=quote["confirm"])
        self.assertEqual(self.call(self.a)["used"], 10)

    def test_withheld_draft_does_not_starve_other_items(self):
        for text in [TOPIC, "Looking for paper"]:
            server.api(
                "POST",
                f"/api/brands/{self.a}/items",
                {"text": text, "platform": "Reddit"},
            )
        self.call(self.a, "drafts", per_day=3)
        with patch.object(
            server.ai, "generate", side_effect=[ValueError("withheld"), ["A", "B"]]
        ) as model:
            with self.assertLogs("discovery", level="WARNING"):
                discovery.prepare()
            discovery.prepare()
            discovery.prepare()
            self.assertEqual(model.call_count, 2)
            self.assertNotEqual(
                model.call_args_list[0].args[1]["id"],
                model.call_args_list[1].args[1]["id"],
            )

    def test_folder_and_drafting(self):
        self.call(self.a, "watch", enabled=True)
        path = discovery.folder(self.a) / (REDDIT + ".json")
        path.write_text(json.dumps(PAGE))
        discovery.scan_files()
        discovery.scan_files()
        self.assertEqual(len(self.items(self.a)), 1)
        self.assertEqual(self.items(self.b), [])
        self.assertEqual(len(self.call(self.a)["runs"]), 1)
        with patch.object(
            server.ai, "generate", return_value=["First", "Second"]
        ) as generate:
            discovery.prepare()
            generate.assert_not_called()
            self.call(self.a, "drafts", per_day=1)
            discovery.prepare()
            self.assertEqual(self.items(self.a)[0]["stage"], "Draft")
            server.api(
                "POST",
                f"/api/brands/{self.a}/items",
                {"text": TOPIC, "platform": "YouTube"},
            )
            discovery.prepare()
            generate.assert_called_once()
        self.call(self.a, "watch", enabled=False)
        path.write_text("invalid")
        discovery.scan_files()
        self.assertEqual(len(self.call(self.a)["runs"]), 2)
        self.http.assert_not_called()

    def test_youtube_official(self):
        with self.assertRaises(ValueError):
            feeds.comments("otherabcdef")
        self.yt.assert_not_called()
        comment = {
            "id": "cid",
            "snippet": {
                "textDisplay": TOPIC,
                "publishedAt": "2025-03-01T10:00:00Z",
                "likeCount": 4,
            },
        }
        page = {"items": [{"snippet": {"topLevelComment": comment}}]}
        self.yt.return_value.getresponse.return_value = Mock(
            status=200, read=Mock(return_value=json.dumps(page).encode())
        )
        rows = feeds.read(feeds.sources("youtube-comments:" + VIDEO)[0])
        self.assertEqual(
            rows[0]["url"], "https://www.youtube.com/watch?v=" + VIDEO + "&lc=cid"
        )
        with core.database() as db:
            self.assertEqual(jobs.ingest(db, core.read(db, self.a), rows), 1)
        self.assertEqual(self.items(self.a)[0]["source"], "YouTube Data API")
