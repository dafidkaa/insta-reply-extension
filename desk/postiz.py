"""Manual Postiz handoff. No scheduler, retries, or arbitrary request targets."""

import datetime as dt
import json
import os
import re
import sqlite3
import time
from http.client import HTTPConnection, HTTPException

import core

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


def enabled():
    return (
        bool(os.environ.get("REPLY_POSTIZ_KEY"))
        and os.getenv("REPLY_POSTIZ_DRAFTS") == "1"
    )


def _request(payload=None):
    if not enabled():
        raise ValueError("Postiz draft integration is disabled")
    conn = HTTPConnection("127.0.0.1", 4007, timeout=8)
    try:
        headers = {"Authorization": os.environ["REPLY_POSTIZ_KEY"]}
        if payload is None:
            conn.request("GET", "/api/public/v1/integrations", headers=headers)
        else:
            headers["Content-Type"] = "application/json"
            conn.request(
                "POST", "/api/public/v1/posts", json.dumps(payload).encode(), headers
            )
        res = conn.getresponse()
        if res.status not in (200, 201):
            raise RuntimeError("Postiz request refused")
        raw = res.read(1_000_001)
        if len(raw) > 1_000_000:
            raise RuntimeError("Postiz response too large")
        rows = json.loads(raw)
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise RuntimeError("Unexpected Postiz response")
        return rows
    except (OSError, ValueError, HTTPException, RuntimeError) as exc:
        raise RuntimeError(
            UNCERTAIN if payload else "Check Postiz read access"
        ) from exc
    finally:
        conn.close()


def _channels():
    channels = []
    for row in _request():
        provider = row.get("identifier")
        key = row.get("id")
        name = row.get("name")
        if (
            row.get("disabled") is not False
            or not isinstance(provider, str)
            or provider not in PROVIDERS
            or not isinstance(key, str)
            or not ID.fullmatch(key)
            or not isinstance(name, str)
            or not name.strip()
        ):
            continue
        channels.append({"id": key, "name": name, "provider": provider})
    return channels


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
    if i["stage"] != "Approved" or not i["draft"] or core.score(b, i)["blocked"]:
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
    match = re.fullmatch(
        r"/api/postiz/([a-f0-9]{32})(?:/(channels|map|unmap|[a-f0-9]{32}))?", path
    )
    if not match:
        raise ValueError("Unknown Postiz route")
    brand, action = match.groups()
    if not enabled():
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
    if method == "POST" and action in ("map", "unmap"):
        return _link(brand, action, data)
    if method == "POST" and action and len(action) == 32:
        return _export(brand, action, data)
    raise ValueError("Unknown Postiz action")
