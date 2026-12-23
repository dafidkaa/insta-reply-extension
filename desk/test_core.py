import os
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import core
import feeds
import jobs
import server


class Workspace(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        core.setup()
        self.a = self.post(
            "",
            name="A",
            knowledge="A only",
            accounts="X @one",
            keywords="paper",
            exclusions="politics",
            website="https://example.org/shop?q=1&utm_source=old",
        )
        self.b = self.post("", name="B", accounts="X @two")
        self.first = "/" + self.a["id"]
        self.second = "/" + self.b["id"]
        self.i = self.post(
            self.first + "/items",
            text="Recommend a paper?",
            platform="X",
            account="X @one",
        )
        self.path = "/items/" + self.i["id"]

    def post(self, path, **data):
        return server.api("POST", "/api/brands" + path, data)

    def get(self, path):
        return server.api("GET", "/api/brands" + path, {})

    def test_isolation(self):
        self.post(self.first + self.path, stage="Approved", draft="Private sample")
        self.assertNotIn("Private sample", str(self.get(self.second)))
        self.assertNotIn("A only", str(self.get(self.second)))
        with self.assertRaises(ValueError):
            self.post(self.second + self.path, notes="No")
        with self.assertRaises(ValueError):
            self.post(
                self.second + "/items", text="test", account="X @one", platform="X"
            )
        with self.assertRaises(ValueError):
            self.get(self.second + self.path)
        with patch.object(server.ai, "generate", return_value=["Hi", "Hello"]) as mock:
            with self.assertRaises(ValueError):
                self.post(self.second + self.path + "/generate")
            mock.assert_not_called()
            for brand, expected in [
                (self.first, ["Private sample"]),
                (self.second, []),
            ]:
                item = self.post(brand + "/items", platform="Threads", text="test")
                self.post(brand + "/items/" + item["id"] + "/generate")
                self.assertEqual(mock.call_args.args[2], expected)

    def test_outcomes(self):
        path = self.first + self.path
        self.assertIn("q=1&utm_source=X", self.i["tracked"])
        self.assertNotIn("old", self.i["tracked"])
        self.assertTrue(0 < self.i["score"] <= 100)
        with self.assertRaises(ValueError):
            self.post(path, stage="Published", draft="Hi")
        self.post(path, draft="Hi", stage="Approved")
        with self.assertRaises(ValueError):
            self.post(path, draft="Bye", stage="Published")
        self.post(path, stage="Published", revenue=20, api_cost=5, lead="Won")
        self.post(path, visits=5)
        a = self.get(self.first)
        self.assertEqual(a["groups"]["topic"]["paper"]["roi"], 300)
        self.assertEqual(a["analytics"]["published"], 1)
        self.assertEqual(a["analytics"]["cpl"], 5)
        self.assertIsNone(self.get(self.second)["analytics"]["roi"])

    def test_guardrails(self):
        for p, t in [("X", "politics"), ("Hacker News", "test")]:
            item = self.post(self.first + "/items", platform=p, text=t)
            with self.assertRaises(ValueError):
                self.post(self.first + "/items/" + item["id"] + "/generate")
        with self.assertRaises(ValueError):
            self.post(
                self.first + "/items",
                text="test",
                platform="X",
                url="javascript:alert(1)",
            )
        with self.assertRaises(ValueError):
            self.post(self.first + self.path, revenue=float("nan"))

    def test_feeds_and_backup(self):
        with self.assertRaises(ValueError):
            feeds.sources("substack:localhost:4007")
        sub = feeds.sources("substack:paper")[0]
        story = list(
            feeds.parse(
                *sub[:2],
                b"<rss><channel><item><title>Paper</title><link>https://paper.substack.com/p/1</link><pubDate>Wed, 23 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>",
            )
        )
        yt = list(
            feeds.parse(
                "YouTube",
                "www.youtube.com",
                b'<feed xmlns="urn:atom" xmlns:yt="urn:yt"><entry><yt:videoId>01234567890</yt:videoId><title>Paper</title><published>2026-01-01T00:00:00Z</published></entry></feed>',
            )
        )
        self.assertEqual(len(yt), 1)
        self.assertEqual(len(story), 1)
        self.post(self.first, feeds="substack:paper", recurring=True)
        with (
            patch.object(
                jobs,
                "headlines",
                return_value=[{"title": "Paper", "id": 2, "time": 123}],
            ),
            patch.object(feeds, "read", return_value=story),
        ):
            self.assertEqual(jobs.discover(), 2)
            self.assertEqual(jobs.discover(), 0)
        self.assertEqual(self.get(self.second)["items"], [])
        jobs.backup()
        db = sqlite3.connect(next((core.ROOT / "backups").glob("*.sqlite")))
        self.addCleanup(db.close)
        self.assertEqual(db.execute("pragma integrity_check").fetchone()[0], "ok")
        self.assertEqual(len(core.brands(db)), 2)

    def test_postiz_read_only(self):
        with (
            patch.dict(os.environ, {"REPLY_POSTIZ_KEY": "fixture"}),
            patch.object(server.postiz, "HTTPConnection") as conn,
        ):
            response = conn.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = (
                b'[{"name":"Sample","identifier":"x","private":"hidden"}]'
            )
            self.assertEqual(
                server.api("GET", "/api/postiz", {}),
                [{"name": "Sample", "platform": "x"}],
            )
            conn.return_value.request.assert_called_once_with(
                "GET",
                "/api/public/v1/integrations",
                headers={"Authorization": "fixture"},
            )

    def test_http(self):
        http = self.enterContext(server.listen("127.0.0.1", 0))
        http.origin = f"http://127.0.0.1:{http.server_port}"
        self.enterContext(patch.object(server, "TOKEN", "fixture", create=True))
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.shutdown)
        auth = {"Authorization": "Bearer fixture"}
        for headers, code in [
            ({}, 401),
            (auth, 200),
            (auth | {"Host": "bad"}, 403),
            (auth | {"Origin": "https://bad.example"}, 403),
            (auth | {"Sec-Fetch-Site": "cross-site"}, 403),
        ]:
            conn = HTTPConnection("127.0.0.1", http.server_port)
            conn.request("GET", "/api/brands", headers=headers)
            self.assertEqual(conn.getresponse().status, code)
            conn.close()
