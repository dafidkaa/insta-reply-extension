"""Short-lived, brand-scoped extension capabilities. No owner key in Chrome."""

import re
import secrets
import time
from threading import RLock
from urllib.parse import urlsplit

import core

LOCK = RLock()
CODES = {}
SESSIONS = {}
SITES = {
    "X": ("x.com", "twitter.com"),
    "Reddit": ("reddit.com",),
    "LinkedIn": ("linkedin.com",),
    "YouTube": ("youtube.com", "youtu.be"),
    "YouTube Studio": ("studio.youtube.com",),
    "Facebook": ("facebook.com",),
    "Facebook Pages": ("facebook.com",),
    "Instagram": ("instagram.com",),
    "Threads": ("threads.net", "threads.com"),
    "TikTok": ("tiktok.com",),
    "Pinterest": ("pinterest.com",),
    "Bluesky": ("bsky.app",),
    "Product Hunt": ("producthunt.com",),
    "Substack": ("substack.com",),
}


def prune():
    for entries in (CODES, SESSIONS):
        for k, v in list(entries.items()):
            if v["until"] <= time.time():
                del entries[k]


def profile(brand_id):
    with core.database() as db:
        b = core.read(db, brand_id)
    accounts = list(
        dict.fromkeys(x.strip() for x in b["accounts"].splitlines() if x.strip())
    )
    return {"brand": b["id"], "name": b["name"], "accounts": accounts}


def manage(brand_id, action):
    p = profile(brand_id)
    with LOCK:
        prune()
        if action in ("issue", "revoke"):
            for code in list(CODES):
                if CODES[code]["brand"] == brand_id:
                    del CODES[code]
        if action == "issue":
            if not any(core.account_platform(a) in SITES for a in p["accounts"]):
                raise ValueError("Add a supported social account in Connections first.")
            code = secrets.token_urlsafe(18)
            CODES[code] = {"brand": brand_id, "until": time.time() + 120}
            return {"code": code}
        if action == "revoke":
            for k in list(SESSIONS):
                if SESSIONS[k]["brand"] == brand_id:
                    del SESSIONS[k]
        if action not in ("status", "revoke"):
            raise ValueError("Unknown pairing action")
        return {"sessions": sum(s["brand"] == brand_id for s in SESSIONS.values())}


def verify(origin, token):
    with LOCK:
        prune()
        session = SESSIONS.get(token)
        if not session or session["origin"] != origin:
            raise PermissionError("Connection expired. Pair this brand again.")
        return session


def capture(brand_id, d):
    platform = core.clean(d, "platform", True)
    account = core.clean(d, "account", True)
    url = core.clean(d, "url")
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    if platform not in SITES or not account.casefold().startswith(
        platform.casefold() + " "
    ):
        raise ValueError("Choose a mapped account for this platform")
    if (
        platform == "YouTube"
        and account.casefold().startswith("youtube studio ")
        or platform == "Facebook"
        and account.casefold().startswith("facebook pages ")
    ):
        raise ValueError("Select the exact account platform")
    if url and (
        parsed.scheme != "https"
        or parsed.username
        or parsed.password
        or parsed.port
        or "\\" in url
        or not any(host == s or host.endswith("." + s) for s in SITES[platform])
    ):
        raise ValueError("Source must be a public HTTPS link on this platform")
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        b = core.read(db, brand_id)
        item = core.add(
            db,
            b,
            {
                "platform": platform,
                "text": core.clean(d, "text", True),
                "account": account,
                "url": url,
            },
            source="Browser selection",
        )
        core.event(db, item, "Browser capture")
        return item


def dispatch(path, origin, authorization, d):
    if path == "/bridge/exchange":
        with LOCK:
            prune()
            grant = CODES.pop(core.clean(d, "code", True), None)
            if not grant:
                raise PermissionError("Invalid or expired pairing code")
            profile_data = profile(grant["brand"])
            token = secrets.token_urlsafe(32)
            until = int(time.time()) + 8 * 3600
            SESSIONS[token] = {
                "origin": origin,
                "brand": grant["brand"],
                "until": until,
                "captures": {},
            }
            return profile_data | {"token": token, "until": until}
    if not authorization.startswith("Bearer "):
        raise PermissionError("Missing connection")
    token = authorization[7:]
    session = verify(origin, token)
    brand = session["brand"]
    if path == "/bridge/disconnect":
        with LOCK:
            SESSIONS.pop(token, None)
        return {}
    if path == "/bridge/profile":
        return profile(brand)
    if core.clean(d, "brand", True) != brand:
        raise PermissionError("Brand mismatch")
    if path == "/bridge/capture":
        item = capture(brand, d)
        with LOCK:
            session["captures"][item["id"]] = item["account"]
        return {k: item[k] for k in ("id", "score", "blocked")}
    key = core.clean(d, "item", True)
    account = session["captures"].get(key)
    if not account:
        raise PermissionError("Capture not available to this session")
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        item = core.read(db, brand, key)
        b = core.read(db, brand)
        if account != item["account"] or account not in map(
            str.strip, b["accounts"].splitlines()
        ):
            raise ValueError("Account mapping changed")
        if path == "/bridge/edit":
            if item["stage"] != "Draft" or item["draft"] != d.get("previous"):
                raise ValueError("Draft changed. Continue in the dashboard.")
            core.edit(
                db, b, key, {"draft": core.clean(d, "draft", True), "stage": "Draft"}
            )
            return {"saved": True}
        if path != "/bridge/generate" or item["stage"] != "New" or item["draft"]:
            raise ValueError("Review this item in the dashboard")
    mode = core.clean(d, "mode")
    if mode not in (
        "Helpful",
        "Support",
        "Expertise",
        "Follow-up",
        "Conversational",
        "Product recommendation",
    ):
        raise ValueError("Choose a reply goal")
    result = core.generate_reply(brand, key, mode, expected=item)
    verify(origin, token)
    return {"alternatives": result["alternatives"]}


def accepts(origin):
    return bool(re.fullmatch(r"chrome-extension://[a-p]{32}", origin))
