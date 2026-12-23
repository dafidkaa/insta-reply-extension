"""Manual Postiz handoff. No scheduler, retries, or arbitrary request targets."""

import datetime as dt
import json
import os
import re
import sqlite3
import time
from http.client import HTTPConnection, HTTPException
from threading import RLock

import core
import private_settings
import ranking

# Only providers with known text-only settings.
PLATFORMS = {
    "x": {"x"},
    "linkedin": {"linkedin", "linkedin-page"},
    "facebook": {"facebook"},
    "facebook pages": {"facebook"},
    "threads": {"threads"},
    "bluesky": {"bluesky"},
}
PROVIDERS = set.union(*PLATFORMS.values())
ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
UNCERTAIN = (
    "Postiz draft unconfirmed. Check Postiz manually. Repeat exports are blocked."
)


LABELS = {
    "x": "X",
    "linkedin": "LinkedIn",
    "linkedin-page": "LinkedIn",
    "facebook": "Facebook Pages",
    "threads": "Threads",
    "bluesky": "Bluesky",
    "youtube": "YouTube",
    "reddit": "Reddit",
    "tiktok": "TikTok",
    "instagram": "Instagram",
    "instagram-standalone": "Instagram",
    "pinterest": "Pinterest",
}

# One organization per server process. Changes serialize with channel verification
# and draft export to prevent an in-flight handoff from switching credentials.
_LOCK = RLock()
_SESSION = {}


def _config():
    managed = os.environ.get("REPLY_POSTIZ_KEY")
    if managed:
        return managed, os.getenv("REPLY_POSTIZ_DRAFTS") == "1", "environment"
    if core.ROOT in _SESSION:
        return *_SESSION[core.ROOT], "session"
    try:
        if private_settings.file().exists():
            key, drafts = private_settings.read()
            return key, drafts, "windows"
    except (OSError, ValueError, TypeError, RuntimeError):
        return "", False, "unavailable"
    return "", False, "off"


def info():
    with _LOCK:
        key, drafts, mode = _config()
        return {
            "connected": bool(key),
            "drafts": drafts,
            "saved": mode == "windows",
            "managed": mode == "environment",
            "windows": os.name == "nt",
            "error": "Reconnect Postiz to replace an unreadable saved key."
            if mode == "unavailable"
            else "",
        }


def enabled():
    return info()["drafts"]


def _request(payload=None, *, candidate=None):
    if candidate is None:
        key, drafts, _ = _config()
        if not key or (payload is not None and not drafts):
            raise ValueError("Postiz connection or draft export is disabled")
    else:
        key = candidate
        if payload is not None:
            raise ValueError("Cannot write during validation")
    conn = HTTPConnection("127.0.0.1", 4007, timeout=8)
    try:
        headers = {"Authorization": key}
        if payload is None:
            conn.request("GET", "/api/public/v1/integrations", headers=headers)
        else:
            headers["Content-Type"] = "application/json"
            conn.request(
                "POST", "/api/public/v1/posts", json.dumps(payload).encode(), headers
            )
        res = conn.getresponse()
        if res.status not in (200, 201):
            if payload is not None:
                raise RuntimeError(UNCERTAIN)
            reason = {
                401: "Postiz rejected this key. Copy the full key from Postiz settings.",
                403: "Postiz denied access. Check the key and organization.",
                404: "Postiz API missing. Check the local installation on port 4007.",
                429: "Postiz rate limit reached. Try again later.",
            }
            raise RuntimeError(
                reason.get(
                    res.status,
                    "Postiz did not accept the request. Check the local service.",
                )
            )
        raw = res.read(1_000_001)
        if len(raw) > 1_000_000:
            raise ValueError("Response too large")
        rows = json.loads(raw)
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError("Unexpected response")
        return rows
    except (OSError, HTTPException) as exc:
        raise RuntimeError(
            UNCERTAIN
            if payload
            else "Start Postiz on this PC at port 4007 and try again."
        ) from exc
    except ValueError:
        raise RuntimeError(
            UNCERTAIN
            if payload
            else "Unexpected Postiz response. Check the local API version."
        ) from None
    finally:
        conn.close()


def integrations():
    """Compatibility list for older REST clients, using the active workspace key."""
    with _LOCK:
        return [
            {"name": row["name"], "platform": row["identifier"]}
            for row in _request()
            if isinstance(row.get("name"), str)
            and isinstance(row.get("identifier"), str)
        ]


def _available(candidate=None):
    channels = []
    for row in _request(candidate=candidate):
        provider = row.get("identifier")
        key = row.get("id")
        name = row.get("name")
        if (
            row.get("disabled") is not False
            or not isinstance(provider, str)
            or provider not in LABELS
            or not isinstance(key, str)
            or not ID.fullmatch(key)
            or not isinstance(name, str)
            or not name.strip()
            or len(name) > 250
            or len(name.splitlines()) > 1
            or not name.isprintable()
        ):
            continue
        channels.append(
            {
                "id": key,
                "name": name.strip(),
                "provider": provider,
                "platform": LABELS[provider],
                "draftable": provider in PROVIDERS,
            }
        )
    return channels


def _channels():
    return [
        {k: c[k] for k in ("id", "name", "provider")}
        for c in _available()
        if c["draftable"]
    ]


def _save(key, drafts, remember):
    try:
        if remember:
            private_settings.save(key, drafts)
            _SESSION.pop(core.ROOT, None)
        else:
            private_settings.forget()
            if key:
                _SESSION[core.ROOT] = (key, drafts)
            else:
                _SESSION.pop(core.ROOT, None)
    except OSError:
        raise RuntimeError(
            "Could not update the private Postiz connection. Check local file permissions."
        ) from None


def _configure(method, data):
    if method == "GET":
        return info()
    if method != "POST":
        raise ValueError("Unsupported request")
    action = data.get("action")
    if action == "check":
        return info() | {"channels": _available()}
    if info()["managed"]:
        raise ValueError("This connection is managed by server environment settings.")
    if action == "connect":
        key = core.clean(data, "key", True)
        if not re.fullmatch(r"[!-~]{1,4096}", key):
            raise ValueError("Paste only the Postiz API key.")
        channels = _available(key)
        _save(key, data.get("drafts") is True, data.get("remember") is True)
        return info() | {"channels": channels}
    if action == "drafts" and type(data.get("drafts")) is bool:
        key, _, mode = _config()
        if not key:
            raise ValueError("Connect Postiz first.")
        _save(key, data["drafts"], mode == "windows")
        return info()
    if action == "disconnect":
        _save("", False, False)
        return info()
    raise ValueError("Unknown Postiz setup action")


def _setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS postiz_links(
        brand TEXT REFERENCES brands(id), account TEXT, integration TEXT UNIQUE, provider TEXT, name TEXT,
        PRIMARY KEY(brand,account))""")
    db.execute("""CREATE TABLE IF NOT EXISTS postiz_receipts(
        brand TEXT, item TEXT, integration TEXT, created INTEGER, post TEXT,
        PRIMARY KEY(brand,item), FOREIGN KEY(brand,item) REFERENCES items(brand,id))""")


def _links(db, brand):
    return [
        {"account": a, "id": k, "provider": p, "name": n}
        for a, k, p, n in db.execute(
            "SELECT account,integration,provider,name FROM postiz_links WHERE brand=?",
            (brand,),
        )
    ]


def linked_accounts(db, brand):
    _setup(db)
    return {link["account"] for link in _links(db, brand)}


def _accounts(b):
    return {
        account.strip() for account in b["accounts"].splitlines() if account.strip()
    }


def _verify(channel):
    found = [c for c in _channels() if c["id"] == channel["id"]]
    if found != [{key: channel[key] for key in ("id", "name", "provider")}]:
        raise ValueError(
            "Channel unavailable or changed. Reload channels and verify the destination."
        )


def _import(brand, data):
    key = core.clean(data, "id", True)
    name = core.clean(data, "name", True)
    provider = core.clean(data, "provider", True)
    channels = [c for c in _available() if c["id"] == key]
    if (
        len(channels) != 1
        or channels[0]["name"] != name
        or channels[0]["provider"] != provider
    ):
        raise ValueError("Channel changed. Refresh the list and choose again.")
    account = LABELS[provider] + " " + name
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        b = core.read(db, brand)
        link = db.execute(
            "SELECT brand,account,provider,name FROM postiz_links WHERE integration=?",
            (key,),
        ).fetchone()
        if link:
            if link[0] != brand:
                raise ValueError(
                    "That channel is linked to another brand. Unlink it there first."
                )
            if link[2:] != (provider, name):
                raise ValueError("Channel changed. Unlink and reconnect it first.")
            account = link[1]
        else:
            if db.execute(
                "SELECT 1 FROM postiz_links WHERE brand=? AND account=?",
                (brand, account),
            ).fetchone():
                account += " (" + key + ")"
            try:
                db.execute(
                    "INSERT INTO postiz_links VALUES(?,?,?,?,?)",
                    (brand, account, key, provider, name),
                )
            except sqlite3.IntegrityError:
                raise ValueError("Choose a unique account label.") from None
        if account not in _accounts(b):
            core.save_brand(
                db, {"accounts": (b["accounts"] + "\n" + account).strip()}, brand
            )
        return {"account": account, "links": _links(db, brand)}


def _link(brand, action, data):
    account = core.clean(data, "account", True)
    key = core.clean(data, "id", True)
    if action == "map":
        name = core.clean(data, "name", True)
        provider = core.clean(data, "provider", True)
        _verify({"id": key, "name": name, "provider": provider})
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        b = core.read(db, brand)
        if action == "unmap":
            db.execute(
                "DELETE FROM postiz_links WHERE brand=? AND account=? AND integration=?",
                (brand, account, key),
            )
        else:
            platform = core.account_platform(account)
            if platform and provider not in PLATFORMS.get(platform.casefold(), set()):
                raise ValueError("Choose a Postiz channel for the same platform.")
            if account not in _accounts(b):
                raise ValueError("Choose a saved brand account")
            try:
                db.execute(
                    "INSERT INTO postiz_links VALUES(?,?,?,?,?)",
                    (brand, account, key, provider, name),
                )
            except sqlite3.IntegrityError as exc:
                raise ValueError(
                    "Account or channel already linked. Unlink it first."
                ) from exc
        return _links(db, brand)


def _status(db, brand, item):
    i = core.read(db, brand, item)
    row = db.execute(
        "SELECT integration,created,post FROM postiz_receipts WHERE brand=? AND item=?",
        (brand, item),
    ).fetchone()
    if row:
        key, created, post = row
        return {
            "status": "saved" if post else "unconfirmed",
            "id": key,
            "created": created,
            "post": post,
        }
    b = core.read(db, brand)
    if (
        i["stage"] != "Approved"
        or not i["draft"]
        or core.score(b, i)["blocked"]
        or ranking.excluded(i["draft"], b["exclusions"])
    ):
        return {"status": "unavailable"}
    if i["account"] in _accounts(b):
        for link in _links(db, brand):
            if link["account"] == i["account"] and link["provider"] in PLATFORMS.get(
                i["platform"].casefold(), set()
            ):
                return {"status": "ready", "channel": link}
    return {"status": "unmapped"}


def _export(brand, item, data):
    # User confirms the precise saved text and destination shown in the preview.
    if set(data) != {"draft", "channel", "confirm"} or data["confirm"] != "save-draft":
        raise ValueError("Confirm the Postiz draft first")
    with core.database() as db:
        status = _status(db, brand, item)
        if status["status"] in ("saved", "unconfirmed"):
            return status
        if status["status"] != "ready" or data["channel"] != status["channel"]:
            raise ValueError("Review approval, account mapping and platform")
        selected = status["channel"]
        i = core.read(db, brand, item)
        if i["draft"] != data["draft"]:
            raise ValueError("Approved text changed. Refresh first.")
    _verify(selected)
    # Reserve durably before I/O, including the case of process termination during POST.
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        recent = _status(db, brand, item)
        if recent["status"] in ("saved", "unconfirmed"):
            return recent
        if recent != status or i != core.read(db, brand, item):
            raise ValueError("Review the updated conversation before exporting")
        db.execute(
            "INSERT INTO postiz_receipts VALUES(?,?,?,?,NULL)",
            (brand, item, selected["id"], int(time.time())),
        )
    settings = {"__type": selected["provider"]}
    if selected["provider"] == "x":
        settings["who_can_reply_post"] = "everyone"
    response = _request(
        {
            "type": "draft",
            "date": dt.datetime.now(dt.UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "shortLink": False,
            "tags": [],
            "posts": [
                {
                    "integration": {"id": selected["id"]},
                    "value": [{"content": i["draft"], "image": []}],
                    "settings": settings,
                }
            ],
        }
    )
    if (
        len(response) != 1
        or response[0].get("integration") != selected["id"]
        or not isinstance(response[0].get("postId"), str)
        or not ID.fullmatch(response[0]["postId"])
    ):
        raise RuntimeError(UNCERTAIN)
    with core.database() as db:
        db.execute(
            "UPDATE postiz_receipts SET post=? WHERE brand=? AND item=?",
            (response[0]["postId"], brand, item),
        )
        core.event(db, i, "Saved Postiz draft")
        return _status(db, brand, item)


def api(method, path, data):
    with _LOCK:
        if path == "/api/postiz/setup":
            return _configure(method, data)
        return _brand_api(method, path, data)


def _brand_api(method, path, data):
    match = re.fullmatch(
        r"/api/postiz/([a-f0-9]{32})(?:/(channels|map|unmap|import|[a-f0-9]{32}))?",
        path,
    )
    if not match:
        raise ValueError("Unknown Postiz route")
    brand, action = match.groups()
    if not enabled() and action not in (None, "import", "unmap"):
        if method == "GET" and action and len(action) == 32:
            return {"status": "disabled"}
        raise ValueError("Postiz draft integration is disabled")
    with core.database() as db:
        core.read(db, brand)
        _setup(db)
        if method == "GET":
            if not action:
                return _links(db, brand)
            if action == "channels":
                return _channels()
            if len(action) == 32:
                return _status(db, brand, action)
    if method == "POST" and action == "import":
        return _import(brand, data)
    if method == "POST" and action in ("map", "unmap"):
        return _link(brand, action, data)
    if method == "POST" and action and len(action) == 32:
        return _export(brand, action, data)
    raise ValueError("Unknown Postiz action")
