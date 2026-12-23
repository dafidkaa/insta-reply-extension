"""Isolated UI test. All external connections and model calls are fakes."""

import json
import os
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

import core
import discovery
import scrapier
import server
from playwright.sync_api import sync_playwright


def check(p):
    p.set_default_timeout(6000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def click(text):
        p.get_by_role("button", name=text, exact=True).click()

    def shot(name):
        if os.getenv("REPLY_PREVIEW"):
            p.screenshot(
                path=str(
                    Path(os.environ["REPLY_PREVIEW"]) / ("replydesk-" + name + ".png")
                ),
                full_page=True,
            )

    p.goto(http.origin)
    p.get_by_label("Workspace key").fill(server.TOKEN)
    click("Unlock")
    click("Discovery")
    click("Import JSON")
    p.locator("#pick").select_option("reddit-post-search")
    p.locator("#json-text").fill(
        json.dumps(
            {
                "data": {
                    "posts": [
                        {
                            "post_id": "abc123",
                            "title": "Can anyone recommend a scheduling tool for design teams?",
                            "score": 93,
                            "created_time": stamp,
                        },
                        {
                            "post_id": "abc34",
                            "title": "We’re buying a scheduling tool. What does per-seat pricing look like?",
                            "score": 57,
                            "created_time": stamp,
                        },
                        {
                            "post_id": "abc55",
                            "title": "How do you share a content calendar with freelance designers?",
                            "score": 170,
                            "created_time": stamp,
                        },
                        {
                            "post_id": "abc77",
                            "title": "Getting stuck on the first step of a scheduling workflow.",
                            "score": 2,
                            "created_time": stamp,
                        },
                    ]
                }
            }
        )
    )
    click("Preview import")
    assert p.locator("#commit-import").is_disabled()
    p.locator("#source-consent").check()
    click("Import 4 conversations")
    p.locator(".item").first.wait_for()
    click("Plan a search")
    p.locator("#query").fill("content calendar")
    click("Review cost")
    p.locator("#source-consent").check()
    click("Spend 10 credits and import")
    p.get_by_text("1 conversation added", exact=True).wait_for()
    assert p.locator(".item").count() == 5
    click("Set draft limit")
    p.locator("#draft-limit").fill("1")
    click("Save draft limit")
    p.get_by_text("Up to 1 goal-matched", exact=False).wait_for()
    shot("discovery")
    discovery.prepare()
    p.locator("footer [data-act=refresh]").click()
    p.locator(".item").first.wait_for()
    click("Inbox")
    p.locator(".daily").wait_for()
    if os.getenv("REPLY_PREVIEW"):
        p.locator("#toast:empty").wait_for(state="attached", timeout=8500)
    shot("inbox")
    click("Drafts")
    p.locator(".item").click()
    p.locator("select[name=stage]").select_option("Approved")
    click("Save changes")
    p.get_by_text("Approved", exact=True).last.wait_for()
    p.set_viewport_size({"width": 390, "height": 844})
    click("Menu")
    click("Analytics")
    click("Import CSV")
    p.locator("#outcomes-text").fill(
        "utm_content,visits,revenue\n"
        + server.api("GET", "/api/brands/" + brand["id"] + "/items", {})[0]["id"]
        + ",42,120"
    )
    click("Preview changes")
    click("Apply changes")
    p.get_by_text("1 of 5 conversations", exact=False).wait_for()
    click("Menu")
    click("Discovery")
    p.locator("#discovery h2").first.wait_for()
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    click("Menu")
    click("Inbox")
    p.locator(".daily").wait_for()
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors


with (
    tempfile.TemporaryDirectory() as tmp,
    sync_playwright() as pw,
    patch.dict(
        os.environ,
        {
            "REPLY_SCRAPIER_SOURCES": "twitter-post-search",
            "REPLY_SCRAPIER_DAILY": "10",
            "REPLY_SCRAPIER_KEY": "dummy",
            "REPLY_POSTIZ_KEY": "",
        },
    ),
    patch.object(scrapier, "HTTPSConnection", side_effect=AssertionError),
    patch.object(scrapier, "price_check"),
    patch.object(
        scrapier,
        "fetch",
        return_value={
            "data": {
                "results": [
                    {
                        "text": "Our editorial team is trying out a new content calendar this week.",
                        "id": "1234",
                    }
                ]
            }
        },
    ),
    patch.object(
        server.ai,
        "generate",
        return_value=[
            "Which parts of your design review need to happen before scheduling?",
            "I’d start by separating approvals and publishing.",
        ],
    ),
    patch.object(server.ai, "models", return_value=["fixture"]),
):
    core.ROOT = Path(tmp)
    core.setup()
    stamp = datetime.now(UTC).isoformat()
    with core.database() as db:
        brand = core.save_brand(
            db,
            {
                "name": "Cedar Studio",
                "keywords": "scheduling, content calendar",
                "audience": "design teams",
                "knowledge": "Plan your content calendar and get feedback before scheduling.",
            },
        )
    server.TOKEN = "fixture"
    with server.listen("127.0.0.1", 0) as http:
        threading.Thread(target=http.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        try:
            check(browser.new_page(viewport={"width": 1360, "height": 890}))
            print(
                "Discovery, simulated credit confirmation, draft limits, review and CSV passed"
            )
        finally:
            browser.close()
            http.shutdown()
