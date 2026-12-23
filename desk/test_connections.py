"""No browser, credentials or requests to real providers."""

import json
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import core
import desktop
import server


class Connections(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(tmp)))
        self.enterContext(
            patch.object(server, "TOKEN", secrets.token_urlsafe(32), create=True)
        )
        self.enterContext(patch.object(desktop, "_USED", {}))
        self.enterContext(patch.object(desktop, "_SESSIONS", {}))
        core.setup()
        self.http = self.enterContext(server.listen("127.0.0.1", 0))
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.addCleanup(self.http.shutdown)

    def call(self, path, body=None, key=None, **headers):
        conn = HTTPConnection("127.0.0.1", self.http.server_port, timeout=5)
        try:
            headers["Authorization"] = "Bearer " + (
                server.TOKEN if key is None else key
            )
            headers["Content-Type"] = "application/json"
            conn.request(
                "GET" if body is None else "POST",
                "/api/" + path,
                None if body is None else json.dumps(body),
                headers,
            )
            res = conn.getresponse()
            return res.status, json.loads(res.read())
        finally:
            conn.close()

    def test_shortcut(self):
        url = desktop.launch_url(self.http.origin, server.TOKEN)
        self.assertNotIn(server.TOKEN, url)
        ticket = url.split("#unlock=")[1]
        self.assertEqual(self.call("brands", key=ticket)[0], 401)
        self.assertEqual(
            self.call("desktop/session", {}, ticket, Origin="https://invalid.test")[0],
            403,
        )
        self.assertEqual(self.call("desktop/session", {}, ticket + "a")[0], 403)
        with patch.object(desktop.time, "time", return_value=time.time() + 70):
            self.assertEqual(self.call("desktop/session", {}, ticket)[0], 403)
        status, result = self.call("desktop/session", {}, ticket)
        self.assertEqual(status, 200)
        session = result["session"]
        self.assertNotEqual(session, server.TOKEN)
        self.assertEqual(self.call("desktop/session", {}, ticket)[0], 403)
        self.assertEqual(self.call("brands", key=session)[0], 200)
        with patch.object(desktop.time, "time", return_value=time.time() + 43201):
            self.assertEqual(self.call("brands", key=session)[0], 401)
        self.assertEqual(self.call("desktop/lock", {}, session)[0], 200)
        self.assertEqual(self.call("brands", key=session)[0], 401)
        self.assertEqual(self.call("brands")[0], 200)

    def test_loopback_restrictions(self):
        with patch.object(server.client_setup, "install") as install:
            self.assertEqual(self.call("mcp/install", {})[0], 400)
            self.assertEqual(
                self.call("mcp/install", {"confirm": "connect-codex"}, key="")[0], 401
            )
            self.http.origin = f"https://127.0.0.1:{self.http.server_port}"
            for path, data in [
                ("mcp", None),
                ("mcp/probe", {}),
                ("mcp/install", {"confirm": "connect-codex"}),
                ("ai/default", {"ai_provider": "Basalt", "model": "sample"}),
                ("postiz/setup", {"action": "connect"}),
                ("desktop/links", None),
                ("desktop/session", {}),
            ]:
                self.assertEqual(self.call(path, data)[0], 403)
            install.assert_not_called()

    def test_launch_when_ready(self):
        (core.ROOT / "access.txt").write_text(server.TOKEN)
        with (
            patch.dict(desktop.os.environ, {"REPLY_PORT": str(self.http.server_port)}),
            patch.object(desktop.subprocess, "Popen") as start,
            patch.object(desktop.webbrowser, "open") as browser,
        ):
            desktop.open_workspace()
            start.assert_not_called()
            self.assertTrue(
                browser.call_args.args[0].startswith(self.http.origin + "/#unlock=")
            )

    def test_cold_start_on_unused_port(self):
        private_home = core.ROOT / "cold"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        processes = []
        start = subprocess.Popen

        def capture(*args, **kwargs):
            process = start(*args, **kwargs)
            processes.append(process)
            return process

        with (
            patch.dict(
                desktop.os.environ,
                {"REPLY_PORT": str(port), "REPLY_HOME": str(private_home)},
            ),
            patch.object(core, "ROOT", private_home / "ReplyDeskData"),
            patch.object(desktop.webbrowser, "open") as browser,
            patch.object(desktop.subprocess, "Popen", side_effect=capture),
        ):
            try:
                desktop.open_workspace()
                self.assertEqual(len(processes), 1)
                ticket = browser.call_args.args[0].split("#unlock=")[1]
                conn = HTTPConnection("127.0.0.1", port, timeout=5)
                try:
                    conn.request(
                        "POST",
                        "/api/desktop/session",
                        b"{}",
                        {
                            "Content-Type": "application/json",
                            "Authorization": "Bearer " + ticket,
                        },
                    )
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertIn("session", json.loads(response.read()))
                finally:
                    conn.close()
            finally:
                for process in processes:
                    process.terminate()
                    process.wait(timeout=5)

    def test_no_model_context(self):
        with patch.object(
            server.ai, "generate", return_value=["Example", "Another"]
        ) as generate:
            status, data = self.call(
                "ai/test", {"model": "installed", "knowledge": "do not use"}
            )
            self.assertEqual(status, 200)
            self.assertEqual(data["sample"], "Example")
            self.assertNotIn("do not use", str(generate.call_args))
            self.assertEqual(generate.call_args.args[2], [])

    @patch.object(server.ai, "models", return_value=["sample"])
    @patch.object(server.ai, "generate", return_value=["First", "Second"])
    def test_workspace_default_and_brand_override(self, generate, models):
        self.assertEqual(self.call("status")[1]["defaultProvider"], "Ollama")
        self.assertEqual(self.call("ai/models/Basalt"), (200, {"models": ["sample"]}))
        models.assert_called_with("Basalt")
        self.assertEqual(self.call("ai/models/proxy")[0], 400)
        default = {"ai_provider": "Basalt", "model": "sample"}
        self.assertEqual(self.call("ai/default", default, key="")[0], 401)
        self.assertEqual(
            self.call("ai/default", default | {"model": "missing"})[0], 400
        )
        self.assertEqual(self.call("ai/default", default)[0], 200)
        core.setup()
        status = self.call("status")[1]
        self.assertEqual(
            (status["defaultProvider"], status["defaultModel"]), ("Basalt", "sample")
        )
        models.assert_called_with("Basalt")
        self.assertEqual(self.call("ai/test", {})[1]["ai_provider"], "Basalt")
        self.assertEqual(self.call("brands")[1], [])
        first = "brands/" + self.call("brands", {"name": "First"})[1]["id"]
        second = (
            "brands/"
            + self.call("brands", {"name": "Second", "model": "existing"})[1]["id"]
        )

        def draft(path, provider, name):
            item = self.call(
                path + "/items", {"platform": "Other", "text": "Can you help?"}
            )[1]
            self.assertEqual(
                self.call(path + "/items/" + item["id"] + "/generate", {})[0], 200
            )
            profile = generate.call_args.args[0]
            self.assertEqual(
                (profile["ai_provider"], profile["model"]), (provider, name)
            )

        draft(first, "Basalt", "sample")
        draft(second, "Ollama", "existing")
        self.assertEqual(
            self.call(second, {"ai_provider": "remote", "model": "other"})[0], 400
        )
        self.assertEqual(self.call(second, default)[0], 200)
        self.assertEqual(
            self.call("ai/default", default | {"ai_provider": "Ollama"})[0], 200
        )
        draft(second, "Basalt", "sample")
        self.assertEqual(self.call(second, {"model": ""})[0], 200)
        draft(second, "Ollama", "sample")

    def test_default_changed_while_drafting(self):
        brand = "brands/" + self.call("brands", {"name": "One"})[1]["id"]
        item = self.call(brand + "/items", {"platform": "Other", "text": "Question"})[1]
        path = brand + "/items/" + item["id"]

        def change(*args, **kwargs):
            with patch.object(server.ai, "models", return_value=["sample"]):
                self.assertEqual(
                    self.call(
                        "ai/default", {"ai_provider": "Basalt", "model": "sample"}
                    )[0],
                    200,
                )
            return ["First", "Second"]

        with patch.object(server.ai, "generate", side_effect=change):
            status, response = self.call(path + "/generate", {})
        self.assertEqual(status, 400)
        self.assertIn("changed", response["error"])
        self.assertEqual(self.call(path)[1]["stage"], "New")

    def test_account_scope(self):
        a, b = (self.call("brands", {"name": name})[1]["id"] for name in ("One", "Two"))
        path = "brands/" + a
        add = {"action": "add", "name": "@one", "platform": "Facebook Pages"}
        self.assertEqual(self.call(path + "/accounts", add)[0], 200)
        for override in (
            {},
            {"platform": "Facebook", "name": "Pages @two"},
            {"name": "alice\nX @two"},
            {"name": "https://example.test"},
            {"platform": "invalid"},
        ):
            self.assertEqual(self.call(path + "/accounts", add | override)[0], 400)
        item = {
            "platform": "Facebook",
            "account": "Facebook Pages @one",
            "text": "Hello",
        }
        self.assertEqual(self.call(path + "/items", item)[0], 400)
        item["platform"] = "Facebook Pages"
        self.assertEqual(self.call("brands/" + b + "/items", item)[0], 400)
        response = self.call(path + "/items", item)
        self.assertEqual(response[0], 200)
        remove = {"action": "remove", "account": item["account"]}
        with core.database() as db:
            db.execute(
                "INSERT INTO postiz_links VALUES(?,?,?,?,?)",
                (a, item["account"], "abc", "facebook", "Test"),
            )
        self.assertEqual(self.call(path + "/accounts", remove)[0], 400)
        self.assertEqual(
            self.call("postiz/" + a + "/unmap", remove | {"id": "abc"})[0], 200
        )
        self.assertEqual(self.call(path + "/accounts", remove)[1]["accounts"], "")
        self.assertEqual(
            self.call(path + "/items/" + response[1]["id"])[1]["account"],
            item["account"],
        )
