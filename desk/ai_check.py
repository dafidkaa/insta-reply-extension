"""Isolated browser check for provider choice and cloud prompts. No network providers."""

import os
import secrets
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

import ai
import cloud
import core
import desktop
import server
from playwright.sync_api import expect, sync_playwright


def catalog(provider):
    if provider == "Claude":
        return {
            "ready": False,
            "models": ["sonnet"],
            "reason": "Sign in to Claude first.",
            "sign_in": "claude auth login",
        }
    return {"ready": True, "models": ["codex-demo", "codex-second"]}


def check(p, http, draft):
    p.set_default_timeout(6000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))

    def button(name):
        return p.get_by_role("button", name=name, exact=True)

    def shot(name):
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert p.locator("dialog").evaluate(
            "el => el.scrollWidth <= el.clientWidth + 1"
        )
        if os.getenv("REPLY_PREVIEW"):
            p.screenshot(
                path=str(
                    Path(os.environ["REPLY_PREVIEW"]) / ("switch-" + name + ".png")
                )
            )

    p.goto(desktop.launch_url(http.origin, server.TOKEN))
    expect(button("Draft with AI")).to_be_visible()
    switch = button("Switch AI model")
    expect(switch).to_contain_text("Basalt")
    switch.click()
    button("Claude").click()
    expect(p.get_by_label("Claude model")).to_be_disabled()
    expect(button("Save model")).to_be_disabled()
    expect(button("Copy sign-in command")).to_be_visible()
    button("Codex").click()
    p.get_by_label("Codex model").select_option("codex-second")
    shot("desktop")
    p.once("dialog", lambda d: d.dismiss())
    button("Test AI").click()
    button("Save model").click()
    expect(p.locator(".ai-message")).to_contain_text("Saved codex-second for Cedar")
    expect(switch).to_contain_text("Codex")
    button("Close").click()
    with p.expect_event("dialog") as prompt:
        p.once("dialog", lambda d: d.dismiss())
        button("Draft with AI").click()
    assert "Codex" in prompt.value.message and "Cedar" in prompt.value.message
    expect(button("Draft with AI")).to_be_enabled()
    draft.assert_not_called()
    p.once("dialog", lambda d: d.accept())
    button("Draft with AI").click()
    expect(button("Draft again")).to_be_visible()
    draft.assert_called_once()
    assert draft.call_args.args[:2] == ("Codex", "codex-second")
    switch.click()
    button("Workspace").click()
    expect(p.get_by_label("Basalt model")).to_have_value("example")
    p.get_by_label("Basalt model").select_option("second-local")
    p.once("dialog", lambda d: d.accept())
    button("Set workspace default").click()
    expect(p.locator(".ai-message")).to_contain_text("keeps its saved model")
    expect(switch).to_contain_text("Codex")
    button("This brand").click()
    expect(p.get_by_label("Codex model")).to_have_value("codex-second")
    for width in (320, 390, 800):
        p.set_viewport_size({"width": width, "height": 830})
        shot(str(width))
    button("Use workspace default").click()
    expect(p.locator(".ai-message")).to_contain_text("now uses the workspace default")
    expect(switch).to_contain_text("second-local")
    # A second client can switch the model while this picker is open.
    server.api("POST", "/api/ai/default", {"ai_provider": "Basalt", "model": "example"})
    button("Refresh models").click()
    expect(p.get_by_label("Basalt model")).to_have_value("example")
    expect(switch).to_contain_text("example")
    button("Close").click()
    expect(p.locator("#ai-modal")).to_have_count(0)
    assert not errors, errors


if __name__ == "__main__":
    with (
        tempfile.TemporaryDirectory() as tmp,
        sync_playwright() as pw,
        patch.object(cloud, "catalog", side_effect=catalog),
        patch.object(ai, "_basalt_models", return_value=["example", "second-local"]),
        patch.object(
            cloud,
            "draft",
            return_value={"message": {"content": '{"replies":["First","Second"]}'}},
        ) as draft,
    ):
        core.ROOT = Path(tmp) / "ReplyDeskData"
        core.setup()
        server.TOKEN = secrets.token_urlsafe(32)
        server.api(
            "POST", "/api/ai/default", {"ai_provider": "Basalt", "model": "example"}
        )
        with core.database() as db:
            brand = core.save_brand(db, {"name": "Cedar", "keywords": "paper"})
            core.add(
                db, brand, {"text": "Can you recommend paper?", "platform": "Other"}
            )
        with server.listen("127.0.0.1", 0) as http:
            threading.Thread(target=http.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
            try:
                check(browser.new_page(), http, draft)
                print(
                    "AI switching, scope, sign-in state, cloud consent and small screens passed"
                )
            finally:
                browser.close()
                http.shutdown()
