"""Synthetic multi-brand workspace. No searches, real accounts or provider requests."""

import os
import secrets
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

import core
import desktop
import listening
import server
from playwright.sync_api import expect, sync_playwright


def local_search(path, fields=None):
    if path == "/config":
        return {"engines": [{"name": "stackoverflow", "enabled": True}]}
    assert fields["q"] == "paper" and fields["engines"] == "stackoverflow"
    return {
        "results": [
            {
                "title": "Paper classification models",
                "engine": "stackoverflow",
                "url": "https://stackoverflow.com/questions/1234/paper",
            }
        ]
    }


def seed():
    with core.database() as db:
        a = core.save_brand(
            db,
            {
                "name": "Framecut",
                "keywords": "editing, video, clips",
                "accounts": "X @framecut\nLinkedIn Framecut Studio\nReddit u/framecut",
                "goals": {"LinkedIn Framecut Studio": "Audience"},
                "knowledge": "Editing and exports work offline.",
            },
        )
        b = core.save_brand(
            db,
            {
                "name": "Cedar Print",
                "keywords": "paper, print",
                "accounts": "X @cedar\nX @help\nYouTube Cedar Print",
                "goal": "Support",
                "goals": {"X @cedar": "Sales"},
            },
        )
        for brand, platform, author, question in [
            (
                a,
                "X",
                "@jo",
                "We cut three client webinars a week. Can anyone recommend an editing tool that makes clips without uploading footage to the cloud?",
            ),
            (
                a,
                "LinkedIn",
                "Noa",
                "What makes the first five seconds of a video worth watching?",
            ),
            (
                b,
                "X",
                "@mia",
                "I’m stuck choosing paper for an art print. How can I tell if a proof is accurate?",
            ),
            (b, "YouTube", "Mia", "Any tips on printing photos on textured paper?"),
            (a, "X", "@jo", "My video export is slow. Where should I start?"),
        ]:
            item = core.add(
                db,
                brand,
                {
                    "text": question,
                    "author": author,
                    "platform": platform,
                    "url": "https://x.com/jo/status/12345"
                    if "webinars" in question
                    else "",
                },
                int(time.time()) - 480,
            )
            if "webinars" in question:
                core.add(
                    db,
                    b,
                    {
                        "text": question,
                        "platform": "X",
                        "author": author,
                        "url": "https://twitter.com/jo/status/12345",
                    },
                )
                core.edit(
                    db,
                    brand,
                    item["id"],
                    {
                        "stage": "Draft",
                        "draft": "We make Framecut. Editing and exports work offline. Try a short clip with Wi-Fi off to check the workflow before using client footage.",
                    },
                )
        return a, b


def check(p):
    p.set_default_timeout(6500)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def click(text):
        p.get_by_role("button", name=text, exact=True).click()

    def shot(name):
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"), name
        if os.getenv("REPLY_PREVIEW"):
            p.screenshot(
                path=str(
                    Path(os.environ["REPLY_PREVIEW"]) / ("review-" + name + ".png")
                ),
                full_page=True,
            )

    p.goto(desktop.launch_url(http.origin, server.TOKEN))
    expect(p.locator(".td-head h2")).to_have_text("5 to review")
    expect(p.locator(".td-source b")).to_contain_text("Framecut")
    shot("desktop")
    p.set_viewport_size({"width": 390, "height": 844})
    shot("phone")
    p.set_viewport_size({"width": 320, "height": 720})
    shot("narrow")
    p.set_viewport_size({"width": 1320, "height": 940})
    click("Dark")
    shot("dark")
    click("Light")
    p.locator("[data-switch]").click()
    expect(p.locator(".td-source b")).to_contain_text("Cedar Print")
    expect(p.locator("#td-copy")).to_have_value("")
    p.locator("[data-switch]").click()
    expect(p.locator("#td-copy")).to_have_value(
        "We make Framecut. Editing and exports work offline. Try a short clip with Wi-Fi off to check the workflow before using client footage."
    )
    p.locator("#brand").select_option("")
    click("Add conversation")
    p.locator("#add [name=brandId]").select_option(label="Cedar Print")
    expect(p.locator("#add [name=account]")).to_contain_text("@help")
    click("Close")
    p.locator("#td-copy").fill("A human edit for this brand.")
    p.once("dialog", lambda d: d.dismiss())
    click("Skip")
    expect(p.locator("#td-copy")).to_have_value("A human edit for this brand.")
    p.get_by_text("Give feedback", exact=True).click()
    click("Too long")
    expect(p.locator(".td-feedback summary")).to_contain_text("Too long")
    click("Approve & next")
    expect(p.locator(".td-head h2")).to_have_text("4 to review")
    click("Skip")
    expect(p.locator(".td-head h2")).to_have_text("3 to review")
    click("Undo skip")
    expect(p.locator(".td-head h2")).to_have_text("4 to review")
    p.locator("#brand").select_option(label="Cedar Print")
    p.locator("[data-pick]").filter(has_text="proof").click()
    expect(p.locator("#td-account")).to_have_value("")
    p.locator("#td-account").select_option("X @help")
    click("Add lead")
    click("Draft with AI")
    expect(p.locator("#td-copy")).to_have_value("Use a printed proof.")
    click("Version 2")
    click("Save draft")
    expect(p.locator("[data-review=save]")).to_be_disabled()
    click("Open details")
    expect(p.locator("#edit [name=account]")).to_have_value("X @help")
    expect(p.locator("#edit [name=draft]")).to_have_value("Compare it in daylight.")
    click("Close")
    click("Brand profile")
    p.locator("[data-goal-account='X @help']").select_option("Audience")
    click("Save brand")
    expect(p.locator("#toast")).to_have_text("Saved")
    click("Pause learning")
    expect(p.locator(".learn h3")).to_have_text("Learning paused")
    click("Resume learning")
    expect(p.locator(".learn h3")).to_contain_text("from your reviews")
    shot("learning")
    click("Calendar")
    p.locator("[data-idea]").first.click()
    p.locator(".plan [name=account]").select_option("X @cedar")
    click("Draft local post")
    expect(p.locator("dialog #approve")).to_have_text("Approve post")
    expect(p.locator("dialog [name=stage]")).to_have_value("Draft")
    click("Close")
    shot("calendar")
    click("Discovery")
    click("Check SearXNG")
    expect(p.locator(".listening [role=status]")).to_contain_text("Connected")
    p.locator(".listening [name=platform]").select_option("Bluesky author")
    expect(p.locator(".listening-provider")).to_contain_text("public API")
    p.locator(".listening [name=platform]").select_option("Stack Overflow")
    p.locator(".listening [name=query]").fill("paper")
    p.locator(".listening [name=authorized]").check()
    click("Save search")
    click("Run now")
    p.locator(".item").filter(has_text="classification models").wait_for()
    click("Pause")
    expect(p.locator(".listening li")).to_contain_text("Paused")
    shot("discovery")
    click("New brand")
    p.locator("#brand-assist summary").click()
    p.locator("#brand-text").fill(
        "Brand: Studio Park\nDescription: We print posters for artists.\nTopics: print, paper"
    )
    click("Use pasted text")
    expect(p.locator("#brand-assist-status")).to_contain_text("Review")
    expect(p.locator("#new [name=name]")).to_have_value("Studio Park")
    shot("onboarding")
    p.locator("#new button.primary").click()
    p.locator(".connections").wait_for()
    click("Today")
    p.locator("#brand").select_option(label="Framecut")
    p.locator("[data-pick]").filter(has_text="export").click()
    click("Open details")
    p.get_by_text("1 other conversation with @jo on X", exact=True).wait_for()
    click("Close")
    click("Brand profile")
    p.once("dialog", lambda d: d.accept())
    click("Reset learning")
    click("Undo reset")
    expect(p.locator(".learn")).to_contain_text("1 usable writing")
    assert not errors, errors


with (
    tempfile.TemporaryDirectory() as tmp,
    sync_playwright() as pw,
    patch.object(
        server.ai,
        "generate",
        return_value=["Use a printed proof.", "Compare it in daylight."],
    ),
    patch.object(server.ai, "models", return_value=["fixture"]),
    patch.object(listening, "_local", side_effect=local_search),
    patch.object(
        listening, "HTTPSConnection", side_effect=AssertionError("Unexpected provider")
    ),
):
    core.ROOT = Path(tmp) / "ReplyDeskData"
    core.setup()
    seed()
    server.TOKEN = secrets.token_urlsafe(32)
    with server.listen("127.0.0.1", 0) as http:
        threading.Thread(target=http.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        try:
            check(browser.new_page(viewport={"width": 1320, "height": 940}))
            print(
                "Isolated Today, account goals, listening, feedback, planning and onboarding passed"
            )
        finally:
            browser.close()
            http.shutdown()
