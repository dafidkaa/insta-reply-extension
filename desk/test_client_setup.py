"""Only temporary settings and fixture dashboards, including the real offline probe."""

import json
import os
import secrets
import tempfile
import threading
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

import client_setup as cs
import core


class ClientSetup(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.home / "config.toml"
        self.enterContext(
            patch.dict(os.environ, {"CODEX_HOME": str(self.home), "REPLY_PORT": "9331"})
        )
        self.enterContext(
            patch.object(core, "ROOT", self.home / "spaces here" / "ReplyDeskData")
        )
        self.enterContext(
            patch.object(cs.shutil, "which", return_value=str(self.home / "uv.exe"))
        )
        self.probe = self.enterContext(
            patch.object(cs, "probe", return_value={"ok": True, "tools": cs.TOOLS})
        )

    def test_setup_backup_idempotent(self):
        old = b'[mcp_servers.other]\r\ncommand="existing" # secret marker'
        self.path.write_bytes(old)
        info = cs.info()
        self.assertNotIn("secret marker", str(info))
        self.assertIn("9331", info["toml"])
        self.assertEqual(
            tomllib.loads(info["toml"])["mcp_servers"]["replydesk"]["args"],
            json.loads(info["json"])["mcpServers"]["replydesk"]["args"],
        )
        self.assertTrue(cs.install()["installed"])
        self.assertFalse(cs.install()["installed"])
        self.assertEqual(next(self.home.glob("*.bak")).read_bytes(), old)
        self.assertTrue(self.path.read_bytes().startswith(old))
        self.assertTrue(cs.info()["configured"])
        self.probe.assert_called_once()

    def test_fresh(self):
        self.assertTrue(cs.install()["configured"])
        self.assertFalse(list(self.home.glob("*.bak")))

    def test_refuse_conflicts_and_malformed_settings(self):
        for text in (
            '[mcp_servers.replydesk]\ncommand="other"',
            "[bad",
            "mcp_servers={}",
            "mcp_servers=1",
            cs.info()["toml"] + "enabled=false\n",
        ):
            self.path.write_text(text)
            self.assertFalse(cs.info()["can_install"])
            with self.assertRaises(RuntimeError):
                cs.install()
            self.assertEqual(self.path.read_text(), text)
        self.probe.assert_not_called()

    def test_refuse_overwrite_on_race_or_missing_uv(self):
        self.probe.side_effect = lambda: self.path.write_text("# Other process")
        with self.assertRaises(RuntimeError):
            cs.install()
        self.assertEqual(self.path.read_text(), "# Other process")
        with patch.object(cs.shutil, "which", return_value=None):
            self.assertFalse(cs.info()["available"])
            with self.assertRaises(RuntimeError):
                cs.install()

    def test_failed_probe_leaves_original(self):
        self.path.write_text("# original")
        self.probe.side_effect = RuntimeError("Bridge unavailable")
        with self.assertRaises(RuntimeError):
            cs.install()
        self.assertEqual(self.path.read_text(), "# original")
        self.assertFalse(list(self.home.glob("*.bak")))


@unittest.skipUnless(
    os.getenv("REPLY_TEST_STDIO") == "1",
    "Set REPLY_TEST_STDIO=1 after caching uv dependencies",
)
class Probe(unittest.TestCase):
    def test_real_probe_isolated(self):
        import server

        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(core, "ROOT", folder / "ReplyDeskData"))
        self.enterContext(
            patch.object(server, "TOKEN", secrets.token_urlsafe(32), create=True)
        )
        self.enterContext(patch.object(server.ai, "models", return_value=["fixture"]))
        core.setup()
        (core.ROOT / "access.txt").write_text(server.TOKEN)
        http = self.enterContext(server.listen("127.0.0.1", 0))
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.shutdown)
        self.enterContext(
            patch.dict(
                os.environ,
                {"REPLY_PORT": str(http.server_port), "CODEX_HOME": str(folder)},
            )
        )
        with patch.object(server, "api", wraps=server.api) as calls:
            self.assertEqual(cs.probe(), {"ok": True, "tools": cs.TOOLS})
            calls.assert_called_once_with("GET", "/api/status", {})
            (core.ROOT / "access.txt").write_text(secrets.token_urlsafe(32))
            with self.assertRaises(RuntimeError):
                cs.probe()
