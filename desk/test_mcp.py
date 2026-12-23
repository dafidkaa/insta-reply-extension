# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0"]
# ///
"""End-to-end test against an isolated HTTP server, stdio process and fake AI."""

import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
except ModuleNotFoundError:
    if __name__ == "__main__":
        raise SystemExit("Run uv run --script desk/test_mcp.py")
    ClientSession = None


@unittest.skipIf(ClientSession is None, "Run uv run --script desk/test_mcp.py")
class MCPTest(unittest.IsolatedAsyncioTestCase):
    async def test_stdio(self):
        import cloud
        import core
        import server

        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(core, "ROOT", root / "ReplyDeskData"))
        self.enterContext(
            patch.object(server, "TOKEN", secrets.token_urlsafe(32), create=True)
        )
        self.enterContext(
            patch.object(server.ai, "generate", return_value=["First", "Second"])
        )
        self.enterContext(
            patch.object(
                server.ai, "_basalt_models", return_value=["local-1", "local-2"]
            )
        )
        self.enterContext(
            patch.object(server.ai, "_weights", return_value={"local-tag": 5000000})
        )
        self.enterContext(
            patch.object(
                cloud,
                "catalog",
                side_effect=lambda provider: {
                    "models": ["demo"] if provider == "Codex" else ["sonnet"],
                    "ready": provider == "Codex",
                    "reason": "" if provider == "Codex" else "Sign in first",
                },
            )
        )
        core.setup()
        key = core.ROOT / "access.txt"
        key.write_text(server.TOKEN)
        http = self.enterContext(server.listen("127.0.0.1", 0))
        port = http.server_port
        http.origin = f"http://127.0.0.1:{port}"
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.shutdown)
        params = StdioServerParameters(
            command=sys.executable,
            args=[str(Path(__file__).with_name("mcp_server.py"))],
            env={"REPLY_HOME": str(root), "REPLY_PORT": str(port)},
        )
        async with stdio_client(params) as streams, ClientSession(*streams) as client:
            await client.initialize()
            self.assertEqual(
                {t.name for t in (await client.list_tools()).tools},
                {
                    "save_brand",
                    "list_brands",
                    "list_ai_models",
                    "set_ai_model",
                    "reset_ai_model",
                    "test_ai_model",
                    "add_opportunity",
                    "generate_draft",
                    "search_opportunities",
                    "analytics",
                    "daily_queue",
                    "learning_insights",
                    "listening_health",
                    "weekly_plan",
                },
            )

            async def invoke(name, error=False, **kwargs):
                result = await client.call_tool(name, kwargs)
                self.assertEqual(result.isError, error, str(result))
                self.assertNotIn(server.TOKEN, str(result))
                return result.structuredContent

            a = (
                await invoke(
                    "save_brand", profile={"name": "A", "knowledge": "private"}
                )
            )["id"]
            b = (await invoke("save_brand", profile={"name": "B"}))["id"]
            options = await invoke("list_ai_models", brand_id=a)
            self.assertEqual(
                options["catalog"]["Basalt"]["models"], ["local-1", "local-2"]
            )
            self.assertFalse(options["catalog"]["Claude"]["ready"])
            self.assertNotIn("private", str(options))
            await invoke(
                "set_ai_model", provider="Basalt", model="local-1", scope="workspace"
            )
            for args in [
                {"scope": "brand"},
                {"scope": "workspace", "brand_id": a},
                {"scope": "brand", "brand_id": "../default"},
            ]:
                await invoke(
                    "set_ai_model", True, provider="Codex", model="demo", **args
                )
            await invoke(
                "set_ai_model",
                True,
                provider="Claude",
                model="sonnet",
                scope="workspace",
            )
            await invoke(
                "set_ai_model",
                True,
                provider="Codex",
                model="--help",
                scope="workspace",
            )
            override = await invoke(
                "set_ai_model",
                provider="Codex",
                model="demo",
                scope="brand",
                brand_id=a,
            )
            self.assertTrue(override["override"])
            self.assertEqual(override["active"]["cloud_consent"], "Codex/demo")
            self.assertEqual(
                (await invoke("list_ai_models", brand_id=b))["active"]["model"],
                "local-1",
            )
            sample = await invoke("test_ai_model", provider="Basalt", model="local-2")
            self.assertEqual(sample["sample"], "First")
            inherited = await invoke("reset_ai_model", brand_id=a)
            self.assertFalse(inherited["override"])
            self.assertEqual(inherited["active"]["model"], "local-1")
            await invoke("save_brand", brand_id=a, profile={"keywords": "test"})
            await invoke("save_brand", True, brand_id=a, profile={"recurring": True})
            self.assertNotIn("private", str(await invoke("list_brands")))
            item = await invoke(
                "add_opportunity", brand_id=a, platform="Manual", text="test?"
            )
            self.assertEqual(
                (await invoke("search_opportunities", brand_id=b))["opportunities"], []
            )
            results = await invoke("search_opportunities", brand_id=a, query="test")
            self.assertEqual(results["opportunities"][0]["id"], item["id"])
            await invoke("generate_draft", True, brand_id=b, item_id=item["id"])
            reply = await invoke("generate_draft", brand_id=a, item_id=item["id"])
            self.assertEqual(reply["stage"], "Draft")
            queue = await invoke("daily_queue", brand_id=a)
            self.assertEqual(queue["items"][0]["id"], item["id"])
            self.assertNotIn("private", str(queue))
            self.assertNotIn("alternatives", str(queue))
            self.assertEqual((await invoke("daily_queue", brand_id=b))["items"], [])
            await invoke("daily_queue", True, brand_id=b, limit=51)
            self.assertEqual(
                (await invoke("listening_health", brand_id=a))["active"], 0
            )
            self.assertEqual(
                (await invoke("learning_insights", brand_id=a))["samples"], 0
            )
            self.assertEqual(len((await invoke("weekly_plan", brand_id=a))["ideas"]), 3)
            self.assertEqual(
                (await invoke("analytics", brand_id=a))["analytics"]["drafted"], 1
            )
            await invoke("analytics", True, brand_id="../status")
            key.write_text(secrets.token_urlsafe(32))
            await invoke("list_brands", True)


if __name__ == "__main__":
    unittest.main()
