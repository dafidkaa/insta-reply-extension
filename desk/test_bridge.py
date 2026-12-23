import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import bridge
import core
import server

ORIGIN = "chrome-extension://" + "a" * 32


class Pairing(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        self.enterContext(patch.object(bridge, "SESSIONS", {}))
        self.enterContext(patch.object(bridge, "CODES", {}))
        self.enterContext(patch.object(server, "TOKEN", "owner", create=True))
        core.setup()
        with core.database() as db:
            self.a, self.b = [
                core.save_brand(
                    db,
                    {"name": name, "accounts": "X @example", "knowledge": "Not sent"},
                )["id"]
                for name in ("Studio", "Shop")
            ]
        self.code = bridge.manage(self.a, "issue")["code"]
        info = bridge.dispatch("/bridge/exchange", ORIGIN, "", {"code": self.code})
        self.auth = "Bearer " + info["token"]
        self.assertNotIn("knowledge", info)
        self.data = {
            "brand": self.a,
            "account": "X @example",
            "platform": "X",
            "text": "Hello",
        }

    def send(self, path, **extra):
        return bridge.dispatch("/bridge/" + path, ORIGIN, self.auth, self.data | extra)

    def test_scopes(self):
        with self.assertRaises(PermissionError):
            bridge.dispatch("/bridge/exchange", ORIGIN, "", {"code": self.code})
        with self.assertRaises(PermissionError):
            bridge.dispatch("/bridge/profile", ORIGIN.replace("a", "b"), self.auth, {})
        with self.assertRaises(PermissionError):
            self.send("capture", brand=self.b)
        for args in (
            {"account": "X other"},
            {"platform": "LinkedIn"},
            {"url": "https://x.com.example/test"},
        ):
            with self.assertRaises(ValueError):
                self.send("capture", **args)
        i = self.send("capture", draft="not allowed", stage="Published")
        self.assertEqual(set(i), {"id", "score", "blocked"})
        with self.assertRaises(PermissionError):
            self.send("generate", item="0" * 32)
        with patch.object(server.ai, "generate", return_value=["Hi", "Hello"]):
            self.send("generate", item=i["id"], mode="Helpful")
        with self.assertRaises(ValueError):
            self.send("edit", item=i["id"], previous="stale", draft="Overwrite")
        self.send("edit", item=i["id"], previous="Hi", draft="Edited", stage="Approved")
        with core.database() as db:
            row = core.read(db, self.a, i["id"])
            self.assertEqual((row["draft"], row["stage"]), ("Edited", "Draft"))
            self.assertEqual(core.snapshot(db, core.read(db, self.b))["items"], [])
        bridge.manage(self.a, "revoke")
        with self.assertRaises(PermissionError):
            self.send("profile")

    def test_expiry(self):
        code = bridge.manage(self.a, "issue")["code"]
        with (
            patch.object(bridge.time, "time", return_value=10**11),
            self.assertRaises(PermissionError),
        ):
            bridge.dispatch("/bridge/exchange", ORIGIN, "", {"code": code})
        with self.assertRaises(PermissionError):
            self.send("profile")

    def test_http_boundaries(self):
        h = self.enterContext(server.listen("127.0.0.1", 0))
        threading.Thread(target=h.serve_forever, daemon=True).start()
        self.addCleanup(h.shutdown)
        for path, origin, key, expected in [
            ("/bridge/profile", ORIGIN, self.auth, 200),
            ("/bridge/profile", "https://x.com", self.auth, 403),
            ("/bridge/profile", ORIGIN, "Bearer owner", 403),
            ("/api/brands", ORIGIN, "Bearer owner", 403),
            ("/api/brands", h.origin, self.auth, 401),
        ]:
            c = HTTPConnection("127.0.0.1", h.server_port)
            c.request(
                "POST",
                path,
                "{}",
                {
                    "Authorization": key,
                    "Content-Type": "application/json",
                    "Origin": origin,
                },
            )
            self.assertEqual(c.getresponse().status, expected)
            c.close()
