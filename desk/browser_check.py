"""uv run --with playwright python desk/browser_check.py"""

import os
import secrets
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

import core
import server
from playwright.sync_api import sync_playwright


def check(p):
    p.set_default_timeout(5000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def click(text):
        p.get_by_role("button", name=text, exact=True).click()

    def fill(name, value):
        p.locator(f'dialog [name="{name}"]').fill(value)

    p.goto(http.origin)
    p.get_by_label("Workspace key").fill(server.TOKEN)
    click("Unlock")
    if os.getenv("REPLY_PREVIEW"):
        p.screenshot(path=os.path.join(os.environ["REPLY_PREVIEW"], "replydesk.png"))
    click("＋ Create brand")
    fill("name", "Cedar Studio")
    fill("keywords", "print, paper")
    fill("accounts", "X @cedar")
    click("Save brand")
    click("＋ Conversation")
    fill(
        "text", "Can anyone recommend a paper for a print? <img src=x onerror=alert(1)>"
    )
    fill("author", "Mia")
    click("Add to inbox")
    p.locator(".item").click()
    assert p.locator("img").count() == 0
    click("✦ Generate replies")
    click("Sample B")
    p.locator("[name=stage]").select_option("Approved")
    p.locator("[name=lead]").select_option("Lead")
    fill("date", "2027-01-03")
    click("Save changes")
    click("Drafts")
    p.get_by_text("Sample B").wait_for()
    click("Calendar")
    p.get_by_text("2027-01-03", exact=False).wait_for()
    click("Pipeline")
    p.locator(".item").wait_for()
    click("Analytics")
    p.locator("progress").first.wait_for()
    click("☾ Dark")
    p.set_viewport_size({"width": 390, "height": 844})
    click("＋")
    fill("name", "Second")
    click("Save brand")
    p.get_by_text("No matching conversations").wait_for()
    assert "Mia" not in p.locator("body").inner_text()
    p.locator("#brand").select_option(label="Cedar Studio")
    p.locator(".item").wait_for()
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    click("Services")
    click("Save model")
    click("Brand profile")
    p.locator("article [name=name]").wait_for()
    click("Lock")
    p.get_by_label("Workspace key").wait_for()
    assert not errors, errors


with (
    tempfile.TemporaryDirectory() as tmp,
    sync_playwright() as pw,
    patch.object(server.ai, "generate", return_value=["Sample A", "Sample B"]),
    patch.object(server.ai, "models", return_value=["fixture"]),
):
    core.ROOT = Path(tmp)
    core.setup()
    server.TOKEN = secrets.token_urlsafe(32)
    with server.listen("127.0.0.1", 0) as http:
        http.origin = f"http://127.0.0.1:{http.server_port}"
        threading.Thread(target=http.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        try:
            check(browser.new_page())
            print("Isolated browser flow passed")
        finally:
            browser.close()
            http.shutdown()
