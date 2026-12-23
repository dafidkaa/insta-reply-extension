"""Provider selection shared by the dashboard and the local MCP bridge."""

import re
import time

import ai
import cloud
import core


def _choice(profile):
    provider, model = profile["ai_provider"], profile["model"]
    remote = provider in cloud.PROVIDERS
    return {
        "ai_provider": provider,
        "model": model,
        "cloud": remote,
        "cloud_consent": f"{provider}/{model}" if remote else None,
    }


def settings(db, brand=None):
    default = _choice(core.draft_profile(db, {}))
    profile = core.read(db, brand) if brand else {}
    override = bool(profile.get("model"))
    return {
        "providers": list(ai.PROVIDERS),
        "brand_id": brand,
        "workspace": default,
        "active": _choice(core.draft_profile(db, profile)) if override else default,
        "override": override,
    }


def _save(brand, body):
    if brand and body.get("use_default") is True:
        if body.get("model") or body.get("ai_provider"):
            raise ValueError("Choose a model or use the workspace default.")
        provider, model = "", ""
    else:
        provider = core.clean(body, "ai_provider", True)
        model = core.clean(body, "model", True)
        if provider not in ai.PROVIDERS or model not in ai.models(provider):
            raise ValueError("Choose an available provider and model.")
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        if brand:
            core.save_brand(
                db, {"ai_provider": provider, "model": model}, brand, checked_model=True
            )
        else:
            db.execute(
                "INSERT OR REPLACE INTO ai_defaults(id, provider, model) VALUES(1,?,?)",
                (provider, model),
            )
        return settings(db, brand)


def _test(body):
    with core.database() as db:
        default = core.draft_profile(db, {})
    provider = core.clean(body, "ai_provider") or default["ai_provider"]
    model = core.clean(body, "model")
    if provider not in ai.PROVIDERS or (
        provider != default["ai_provider"] and not model
    ):
        raise ValueError("Choose a provider and a model.")
    model = model or default["model"]
    start = time.monotonic()
    replies = ai.generate(
        {
            "name": "Sample print studio",
            "ai_provider": provider,
            "model": model,
            "knowledge": "Customers can request one printed proof on the chosen paper before approving a run.",
        },
        {
            "text": "How can I check the colors of a poster before printing a whole batch?",
            "platform": "Other",
        },
        [],
        "Helpful",
        cloud_consent=body.get("cloud_consent"),
    )
    return {
        "ai_provider": provider,
        "model": model,
        "sample": replies[0],
        "seconds": round(time.monotonic() - start, 1),
    }


def route(method, path, body):
    if method == "GET":
        scope = re.fullmatch(r"/api/ai/settings(?:/([a-f0-9]{32}))?", path)
        if scope:
            with core.database() as db:
                db.execute("BEGIN")
                return settings(db, scope[1])
        inventory = re.fullmatch(r"/api/ai/models/([A-Za-z]+)", path)
        if inventory and inventory[1] in ai.PROVIDERS:
            provider = inventory[1]
            if provider in cloud.PROVIDERS:
                return cloud.catalog(provider)
            return {"models": ai.models(provider)}
    if method == "POST":
        if path == "/api/ai/test":
            return _test(body)
        if path == "/api/ai/default":
            saved = _save(None, body)
            return saved | {
                "defaultProvider": saved["workspace"]["ai_provider"],
                "defaultModel": saved["workspace"]["model"],
            }
        brand = re.fullmatch(r"/api/ai/brand/([a-f0-9]{32})", path)
        if brand:
            return _save(brand[1], body)
    raise ValueError("Unknown AI request.")
