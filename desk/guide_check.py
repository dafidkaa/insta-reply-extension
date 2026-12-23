"""Exercise the local guide with an empty isolated workspace and no remote APIs."""

import os
import secrets
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

import core
import desktop
import server
from playwright.sync_api import expect, sync_playwright


def check(context, http):
    page = context.new_page()
    page.goto(http.origin)
    expect(
        page.get_by_role("link", name="Read the user guide", exact=False)
    ).to_have_attribute("href", "/guide")
    page.close()
    page = context.new_page()
    page.goto(desktop.launch_url(http.origin, server.TOKEN))
    expect(page.get_by_text("Create your first brand")).to_be_visible()
    with context.expect_page() as opened:
        page.get_by_role("link", name="User guide", exact=True).click()
    guide = opened.value
    expect(guide.get_by_role("heading", name="ReplyDesk user guide")).to_be_visible()
    guide.wait_for_load_state("load")
    errors = []
    requests = []
    guide.on("pageerror", lambda e: errors.append(str(e)))
    guide.on("request", lambda req: requests.append(req.url))
    guide.reload()
    expect(guide.get_by_role("heading", name="ReplyDesk user guide")).to_be_visible()
    expect(guide.locator("section")).to_have_count(8)
    assert guide.evaluate("window.opener === null")
    assert guide.evaluate("sessionStorage.getItem('keyValue') === null")

    def shot(name):
        assert guide.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if os.getenv("REPLY_PREVIEW"):
            guide.screenshot(
                path=str(Path(os.environ["REPLY_PREVIEW"]) / ("guide-" + name + ".png"))
            )

    shot("desktop")
    guide.get_by_role("link", name="Control with Codex").click()
    expect(guide).to_have_url(http.origin + "/guide#control-with-codex")
    name = guide.get_by_label("Brand for examples")
    name.fill("Cedar Studio")
    copy = (
        guide.locator("blockquote")
        .filter(has_text="rank the five best")
        .get_by_role("button")
    )
    copy.click()
    expect(guide.get_by_text("Copied", exact=True)).to_be_visible()
    value = guide.evaluate("navigator.clipboard.readText()")
    assert "$replydesk For Cedar Studio, rank" in value and "[brand]" not in value
    shot("examples")
    name.fill("<img src=x onerror=alert(1)>")
    assert guide.locator("img").count() == 0
    name.fill("")
    field = guide.get_by_label("Find a feature")
    field.fill("Switch drafting AI")
    expect(guide.get_by_role("heading", name="Switch drafting AI")).to_be_visible()
    field.fill("SearXNG")
    expect(guide.locator("section:visible")).to_have_count(1)
    expect(guide.get_by_role("heading", name="Find conversations")).to_be_visible()
    field.fill("missing-test-entry")
    expect(guide.get_by_text("No matching chapters", exact=False)).to_be_visible()
    field.fill("")
    for width in (320, 390, 754, 900):
        guide.set_viewport_size({"width": width, "height": 840})
        shot(str(width))
    guide.set_viewport_size({"width": 390, "height": 844})
    guide.get_by_label("Jump to chapter").select_option(
        label="Daily review and learning"
    )
    expect(guide).to_have_url(http.origin + "/guide#daily-review-and-learning")
    expect(
        guide.get_by_role("heading", name="Daily review and learning")
    ).to_be_in_viewport()
    assert requests and all(
        url
        in {
            http.origin + p
            for p in ("/guide", "/guide.md", "/style.css", "/guide.css", "/guide.js")
        }
        for url in requests
    ), requests
    assert not errors, errors
    with core.database() as db:
        assert core.brands(db) == []


if __name__ == "__main__":
    with (
        tempfile.TemporaryDirectory() as tmp,
        sync_playwright() as pw,
        patch.object(server.ai, "models", return_value=[]),
    ):
        core.ROOT = Path(tmp) / "ReplyDeskData"
        core.setup()
        server.TOKEN = secrets.token_urlsafe(32)
        with server.listen("127.0.0.1", 0) as http:
            threading.Thread(target=http.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
            try:
                context = browser.new_context(
                    viewport={"width": 1300, "height": 900},
                    permissions=["clipboard-read", "clipboard-write"],
                )
                context.set_default_timeout(6000)
                check(context, http)
                print(
                    "Guide navigation, search, prompt copy, responsive layout and isolation passed."
                )
            finally:
                browser.close()
                http.shutdown()
