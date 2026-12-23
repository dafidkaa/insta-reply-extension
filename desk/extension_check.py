"""An unpacked extension, a loopback-only server and synthetic context-menu event."""

import os
import secrets
import shutil
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

import core
import server
from playwright.sync_api import sync_playwright


def install(target, port):
    root = Path(__file__).resolve().parents[1]
    target.mkdir()
    for folder in ("background", "content", "popup", "icons", "_locales"):
        shutil.copytree(root / folder, target / folder)
    for name in (
        "manifest.json",
        "popup/desk.js",
        "popup/desk.html",
        "background/service-worker.js",
    ):
        text = (root / name).read_text(encoding="utf-8").replace("8765", str(port))
        if name == "background/service-worker.js":
            # Native menu clicks are outside Playwright's browser surface.
            text = text.replace(
                "chrome.contextMenus.onClicked.addListener(async (info, tab) =>",
                "chrome.contextMenus.onClicked.addListener(globalThis.fixtureClick=async (info, tab) =>",
            )
        (target / name).write_text(text, encoding="utf-8")


def check(ctx, origin, brand):
    ctx.set_default_timeout(7000)
    worker = (
        ctx.service_workers[0]
        if ctx.service_workers
        else ctx.wait_for_event("serviceworker")
    )
    dashboard = ctx.new_page()
    dashboard.goto(origin)
    dashboard.get_by_label("Workspace key").fill(server.TOKEN)
    dashboard.get_by_text("Unlock", exact=True).click()
    dashboard.get_by_text("Connections", exact=True).click()
    dashboard.locator("[data-open=browser]").click()
    dashboard.get_by_text("Create pairing code", exact=True).click()
    code = dashboard.get_by_label("Pairing code").input_value()
    with ctx.expect_page() as page:
        worker.evaluate("""() => globalThis.fixtureClick({
          menuItemId:'replydesk-capture',selectionText:'Recommend paper <script>?</script>',
          pageUrl:'https://x.com/fixture/status/54321?utm_secret=removed#text'}, {id:123})""")
    p = page.value
    p.locator("#code").fill(code)
    p.get_by_text("Connect brand", exact=True).click()
    p.get_by_text("Connected to Sample", exact=True).wait_for()
    assert p.locator("#source").input_value() == "https://x.com/fixture/status/54321"
    assert p.locator("#platform").input_value() == "X"
    assert p.locator("#account").input_value() == ""
    p.locator("#account").select_option(label="X @one")
    p.get_by_text("Save to inbox").click()
    p.locator("#generate").click()
    p.locator("#reply").fill("Hand edit")
    p.locator("#save").click()
    p.get_by_text("Draft saved for review.", exact=True).wait_for()
    assert "private faq" not in p.locator("body").inner_text()
    assert not worker.evaluate(
        "async () => Boolean((await chrome.storage.session.get('activeReplyContext')).activeReplyContext)"
    )
    dashboard.get_by_text("Revoke all for this brand").click()
    dashboard.get_by_text("0 active connections", exact=False).wait_for()
    p.locator("#reply").fill("Revoked")
    p.locator("#save").click()
    p.get_by_text("Connection expired.", exact=False).wait_for()
    with core.database() as db:
        data = core.snapshot(db, brand)
        assert len(data["items"]) == 1
        assert data["items"][0]["draft"] == "Hand edit"
        assert data["items"][0]["stage"] == "Draft"


with (
    tempfile.TemporaryDirectory() as tmp,
    sync_playwright() as pw,
    patch.object(server.ai, "generate", return_value=["One", "Two"]),
    patch.object(server.ai, "models", return_value=["fixture"]),
):
    core.ROOT = Path(tmp) / "data"
    core.setup()
    with core.database() as db:
        b = core.save_brand(
            db,
            {
                "name": "Sample",
                "knowledge": "private faq",
                "accounts": "X @one\nReddit @two",
            },
        )
    server.TOKEN = secrets.token_urlsafe(32)
    with server.listen("127.0.0.1", 0) as http:
        ext = Path(tmp) / "extension"
        install(ext, http.server_port)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        context = pw.chromium.launch_persistent_context(
            str(Path(tmp) / "profile"),
            channel="chromium",
            executable_path=os.getenv("CHROME_BIN"),
            headless=True,
            args=[
                f"--disable-extensions-except={ext}",
                f"--load-extension={ext}",
                "--disable-background-networking",
            ],
        )
        try:
            check(context, http.origin, b)
            print(
                "Isolated extension pairing, capture, draft, edit and revocation passed"
            )
        finally:
            context.close()
            http.shutdown()
