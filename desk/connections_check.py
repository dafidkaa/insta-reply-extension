"""Fresh browser, temporary credentials and config. No live social accounts."""

import json
import os
import secrets
import tempfile
import threading
import tomllib
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch

import client_setup
import core
import desktop
import postiz
import server
from playwright.sync_api import sync_playwright


class FixturePostiz:
    calls: ClassVar[list] = []

    def __init__(self, host, port, **kwargs):
        assert (host, port) == ("127.0.0.1", 4007)

    def request(self, method, path, body=None, headers=None):
        self.calls.append((method, path))
        self.status = 200 if headers["Authorization"] == "fake-key" else 401
        if method == "POST":
            assert path == "/api/public/v1/posts"
            assert json.loads(body)["type"] == "draft"
            self.rows = [{"postId": "demo", "integration": "demo-channel"}]
        else:
            assert path == "/api/public/v1/integrations"
            self.rows = [
                {
                    "id": "demo-channel",
                    "name": "@cedar",
                    "disabled": False,
                    "identifier": "x",
                },
                {
                    "id": "y",
                    "name": "Cedar Print",
                    "disabled": False,
                    "identifier": "youtube",
                },
                {
                    "id": "fake",
                    "name": "<img src=x onerror=alert()>",
                    "disabled": False,
                    "identifier": "instagram",
                },
            ]

    def getresponse(self):
        return self

    def read(self, limit):
        return json.dumps(self.rows).encode()

    def close(self):
        pass


def check(p):
    p.set_default_timeout(7000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def click(label):
        p.get_by_role("button", name=label, exact=True).click()

    def panel(key):
        p.locator("[data-open=" + key + "]").click()

    def wait(text, timeout=7000):
        p.get_by_text(text, exact=False).first.wait_for(timeout=timeout)

    def shot(name):
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if os.getenv("REPLY_PREVIEW"):
            p.screenshot(
                path=str(
                    Path(os.environ["REPLY_PREVIEW"]) / ("replydesk-" + name + ".png")
                ),
                full_page=True,
            )

    p.goto(desktop.launch_url(http.origin, server.TOKEN))
    wait("Create your first brand")
    assert p.url == http.origin + "/"
    assert p.evaluate("sessionStorage.keyValue") != server.TOKEN
    shot("welcome")
    click("Connections")
    panel("ai")
    p.get_by_label("Local provider").select_option("Basalt")
    assert p.get_by_label("Basalt model").input_value() == "sample-basalt"
    click("Test AI")
    wait("Basalt · sample-basalt replied")
    click("Set workspace default")
    wait("Workspace default saved")
    shot("basalt")
    click("Get started")
    click("Create brand")
    p.get_by_label("Brand name").fill("Cedar Studio")
    p.locator("#new button.primary").click()
    p.locator(".connections[aria-busy=false]").wait_for()
    shot("connections")
    assert not FixturePostiz.calls
    panel("ai")
    assert p.get_by_label("Basalt model").input_value() == "sample-basalt"
    click("Test AI")
    wait("Check a printed proof")
    p.get_by_label("Local provider").select_option("Ollama")
    p.get_by_label("Ollama model").select_option("sample:2b")
    click("Save model")
    wait("Saved sample:2b for Cedar Studio")
    panel("mcp")
    click("Test MCP")
    wait("10 tools available", 45000)
    p.get_by_text("Other AI clients").click()
    click("Copy JSON")
    copied = json.loads(p.evaluate("navigator.clipboard.readText()"))
    assert server.TOKEN not in str(copied)
    assert "--offline" in copied["mcpServers"]["replydesk"]["args"]
    p.once("dialog", lambda d: d.dismiss())
    click("Connect Codex")
    assert not config.exists()
    p.once("dialog", lambda d: d.accept())
    click("Connect Codex")
    wait("Codex configuration verified", 45000)
    assert (
        "replydesk" in tomllib.loads(config.read_text(encoding="utf-8"))["mcp_servers"]
    )
    panel("social")
    p.get_by_label("Handle or page name").fill("@sample")
    p.locator("#body-social select").select_option("LinkedIn")
    click("Add account")
    wait("Manual account added")
    shot("social")
    click("Use Postiz")
    assert not FixturePostiz.calls
    assert (
        p.get_by_role("link", name="Open Postiz settings").get_attribute("href")
        == "http://127.0.0.1:4007/settings?tab=agents"
    )
    shot("setup")
    p.get_by_label("Postiz API key").fill("invalid-key")
    click("Connect Postiz")
    wait("Postiz rejected this key")
    assert not p.get_by_label("Postiz API key").input_value()
    if os.name == "nt":
        p.get_by_label("Remember securely").check()
    p.get_by_label("Postiz API key").fill("fake-key")
    click("Connect Postiz")
    wait("Key verified")
    assert not p.locator("img").count()
    assert "fake-key" not in p.content()
    assert "fake-key" not in p.evaluate("JSON.stringify([localStorage,sessionStorage])")
    assert not postiz.enabled()
    p.locator("[data-cmd=import]").first.click()
    wait("linked to Cedar Studio")
    p.get_by_label("Allow approved drafts").check()
    wait("Draft export enabled")
    assert postiz.enabled()
    assert all(m == "GET" for m, _ in FixturePostiz.calls)
    shot("channels")
    click("Go to inbox")
    click("Add conversation")
    p.locator("#add [name=platform]").select_option("X")
    account = p.locator("#add [name=account]")
    assert "LinkedIn" not in account.inner_text()
    account.select_option("X @cedar")
    p.locator("#add [name=text]").fill("Which paper should I use?")
    click("Add to inbox")
    p.locator(".item").click()
    p.locator("[name=draft]").fill("Test a single sheet first.")
    click("Approve reply")
    wait("Approved. Nothing was sent.")
    click("Preview Postiz draft")
    assert all(m == "GET" for m, _ in FixturePostiz.calls)
    click("Save draft in Postiz")
    wait("Saved Postiz draft")
    assert len([m for m, _ in FixturePostiz.calls if m == "POST"]) == 1
    click("Close")
    click("Dark")
    p.set_viewport_size({"width": 390, "height": 844})
    click("Menu")
    shot("menu")
    click("Connections")
    p.locator(".connections[aria-busy=false]").wait_for()
    assert "sample:2b" in p.locator("#connect-ai").inner_text()
    shot("phone")
    panel("postiz")
    click("Load channels")
    wait("Key verified")
    shot("phone-postiz")
    panel("browser")
    click("Create pairing code")
    p.get_by_label("Pairing code").wait_for()
    click("Copy code")
    wait("Copied.")
    assert (
        p.evaluate("navigator.clipboard.readText()")
        == p.get_by_label("Pairing code").input_value()
    )
    click("Revoke all for this brand")
    wait("All pairings revoked")
    click("New brand")
    p.get_by_label("Brand name").fill("Second")
    p.locator("#new button.primary").click()
    wait("Choose what to use with Second")
    assert "@cedar" not in p.locator("article").inner_text()
    panel("ai")
    assert p.get_by_label("Basalt model").input_value() == "sample-basalt"
    p.get_by_label("Basalt model").select_option("another-local-language-model-basalt")
    click("Save model")
    wait("Saved another-local-language-model-basalt for Second")
    shot("phone-basalt")
    p.locator("#brand").select_option(label="Cedar Studio")
    wait("Choose what to use with Cedar Studio")
    panel("ai")
    assert p.get_by_label("Ollama model").input_value() == "sample:2b"
    click("Use workspace default")
    wait("Cedar Studio now uses the workspace default")
    assert p.get_by_label("Basalt model").input_value() == "sample-basalt"
    panel("social")
    p.once("dialog", lambda d: d.accept())
    click("Unlink")
    wait("Postiz link removed")
    p.once("dialog", lambda d: d.accept())
    p.get_by_role("button", name="Remove", exact=True).first.click()
    wait("Account removed")
    panel("postiz")
    p.once("dialog", lambda d: d.accept())
    click("Disconnect Postiz")
    wait("Postiz key removed")
    assert not postiz.info()["connected"]
    click("Menu")
    click("Lock")
    p.get_by_label("Workspace key").wait_for()
    assert not errors, errors


with (
    tempfile.TemporaryDirectory() as tmp,
    sync_playwright() as pw,
    patch.dict(
        os.environ,
        {
            "CODEX_HOME": str(Path(tmp) / "codex"),
            "REPLY_POSTIZ_KEY": "",
            "REPLY_POSTIZ_FRONTEND": "",
        },
    ),
    patch.object(postiz, "HTTPConnection", FixturePostiz),
    patch.object(
        server.ai,
        "models",
        side_effect=lambda provider: (
            ["sample-basalt", "another-local-language-model-basalt"]
            if provider == "Basalt"
            else ["qwen3.5:9b", "sample:2b"]
        ),
    ),
    patch.object(
        server.ai,
        "generate",
        return_value=["Check a printed proof.", "Test one sheet."],
    ),
):
    core.ROOT = Path(tmp) / "ReplyDeskData"
    core.setup()
    server.TOKEN = secrets.token_urlsafe(32)
    (core.ROOT / "access.txt").write_text(server.TOKEN)
    config = Path(tmp) / "codex" / "config.toml"
    assert client_setup._target() == config
    with server.listen("127.0.0.1", 0) as http:
        os.environ["REPLY_PORT"] = str(http.server_port)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        try:
            page = browser.new_page(viewport={"width": 1360, "height": 870})
            page.add_init_script("""let clipboardText = "";
            Object.defineProperty(navigator, "clipboard", {value:{
            writeText: async text => { clipboardText=text; }, readText: async () => clipboardText
            }});""")
            check(page)
            print(
                "Isolated launcher, MCP, Codex setup, social labels, Postiz, export and phone flow passed"
            )
        finally:
            browser.close()
            http.shutdown()
