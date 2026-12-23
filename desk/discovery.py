"""Brand-scoped discovery review, budget reservations and local draft preparation."""

import hashlib
import json
import logging
import os
import re
import secrets
import time
from datetime import UTC, datetime
from http.client import HTTPException
from threading import Lock

import adaptive
import campaigns
import cloud
import core
import ranking
import scrapier

logger = logging.getLogger(__name__)
PENDING = {}
LOCK = Lock()
LIVE_ERRORS = (
    HTTPException,
    OSError,
    ValueError,
    TypeError,
    KeyError,
    AttributeError,
    RuntimeError,
)
VIDEO_KEY = "REPLY_YOUTUBE_KEY"


def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS watch_folders(
        brand TEXT PRIMARY KEY REFERENCES brands(id), enabled INTEGER)""")
    db.execute("""CREATE TABLE IF NOT EXISTS file_imports(
        brand TEXT REFERENCES brands(id), source TEXT, fingerprint TEXT,
        PRIMARY KEY(brand,source))""")
    db.execute("""CREATE TABLE IF NOT EXISTS discovery_runs(
      brand TEXT REFERENCES brands(id), run TEXT PRIMARY KEY, source TEXT,
      created INTEGER, credits INTEGER, status TEXT, added INTEGER DEFAULT 0)""")
    db.execute("""CREATE TABLE IF NOT EXISTS draft_attempts(
      brand TEXT REFERENCES brands(id), item TEXT, tried INTEGER,
      PRIMARY KEY(brand,item))""")
    db.execute("""CREATE TABLE IF NOT EXISTS draft_rules(
      brand TEXT PRIMARY KEY REFERENCES brands(id), per_day INTEGER)""")
    db.execute("CREATE INDEX IF NOT EXISTS discovery_date ON discovery_runs(created)")


def midnight():
    return int(
        datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    )


def usage(db):
    return db.execute(
        "SELECT COALESCE(sum(credits),0) FROM discovery_runs WHERE created>=?",
        (midnight(),),
    ).fetchone()[0]


def rule(db, brand):
    r = db.execute("SELECT per_day FROM draft_rules WHERE brand=?", (brand,)).fetchone()
    return r[0] if r else 0


def watching(db, brand):
    return bool(
        db.execute(
            "SELECT 1 FROM watch_folders WHERE brand=? AND enabled=1", (brand,)
        ).fetchone()
    )


def status(db, b):
    rows = db.execute(
        """SELECT source,created,credits,status,added FROM discovery_runs
            WHERE brand=? ORDER BY rowid DESC LIMIT 10""",
        (b["id"],),
    )
    return {
        "watch": watching(db, b["id"]),
        "limit": scrapier.limit(),
        "used": usage(db),
        "allowed": scrapier.allowed(),
        "sources": {k: v[2] for k, v in scrapier.CATALOG.items()},
        "auto": rule(db, b["id"]),
        "cloud": core.draft_profile(db, b)["ai_provider"] in cloud.PROVIDERS,
        "youtube": bool(os.getenv(VIDEO_KEY)),
        "runs": [
            {"source": s, "at": t, "credits": c, "status": st, "added": n}
            for s, t, c, st, n in rows
        ],
    }


def start(db, brand, source, credits=0):
    run = secrets.token_hex(16)
    db.execute(
        "INSERT INTO discovery_runs VALUES(?,?,?,?,?,'Started',0)",
        (brand, run, source, int(time.time()), credits),
    )
    return run


def finish(db, run, n, description):
    db.execute(
        "UPDATE discovery_runs SET status=?,added=? WHERE run=?", (description, n, run)
    )


def remember(b, slug, **data):
    key = secrets.token_urlsafe(24)
    with LOCK:
        for ticket in list(PENDING):
            if PENDING[ticket]["expires"] < time.time():
                del PENDING[ticket]
        while len(PENDING) >= 32:
            del PENDING[next(iter(PENDING))]
        PENDING[key] = {
            "brand": b["id"],
            "slug": slug,
            "expires": time.time() + 300,
            **data,
        }
    return key


def consume(b, key, action):
    with LOCK:
        entry = PENDING.get(key)
        if (
            not entry
            or entry["brand"] != b["id"]
            or entry["action"] != action
            or entry["expires"] <= time.time()
        ):
            raise ValueError("Confirmation expired or unavailable. Preview again.")
        del PENDING[key]
    return entry


def filter_rows(db, b, rows):
    seen = set()
    fresh = []
    for row in rows:
        if row["url"] in seen or ranking.excluded(row["text"], b["exclusions"]):
            continue
        seen.add(row["url"])
        if db.execute(
            "SELECT 1 FROM items WHERE brand=? AND json_extract(data,'$.url')=?",
            (b["id"], row["url"]),
        ).fetchone():
            continue
        fresh.append(row)
    return fresh


def ingest(db, b, rows, slug):
    fresh = filter_rows(db, b, rows)
    for row in fresh:
        core.add(
            db,
            b,
            row,
            row["time"],
            source="Scrapier · "
            + slug
            + (
                " (time estimated from ID)"
                if slug == "twitter-post-search" and row["time"]
                else ""
            ),
            unknown_time=row["time"] is None,
        )
    return len(fresh)


def preview(db, b, slug, d):
    rows, invalid, more = scrapier.parse(slug, d.get("page"))
    fresh = filter_rows(db, b, rows)
    token = remember(b, slug, action="import", rows=fresh) if fresh else None
    return {
        "confirm": token,
        "count": len(fresh),
        "skipped": len(rows) - len(fresh) + invalid,
        "more": more,
        "samples": [i["text"][:150] for i in fresh[:3]],
    }


def query(db, b, slug, d):
    if slug not in scrapier.allowed():
        raise ValueError("Live access disabled for this source")
    term = core.clean(d, "term", True)
    scrapier.parameters(slug, term)
    credits = scrapier.CATALOG[slug][2]
    if usage(db) + credits > scrapier.limit():
        raise ValueError("Daily credit limit reached")
    return {
        "confirm": remember(b, slug, term=term, action="search"),
        "term": term,
        "source": slug,
        "credits": credits,
    }


def execute(brand, entry):
    slug = entry["slug"]
    credits = scrapier.CATALOG[slug][2]
    if slug not in scrapier.allowed():
        raise ValueError("Source disabled")
    if not scrapier.SLOT.acquire(False):
        raise ValueError("Another Scrapier request is running")
    try:
        scrapier.price_check(slug)
        with core.database() as db:
            db.execute("BEGIN IMMEDIATE")
            if usage(db) + credits > scrapier.limit():
                raise ValueError("Daily credit limit reached")
            run = start(db, brand, slug, credits)
        try:
            page = scrapier.fetch(slug, entry["term"])
            rows, invalid, more = scrapier.parse(slug, page)
            with core.database() as db:
                db.execute("BEGIN IMMEDIATE")
                n = ingest(db, core.read(db, brand), rows, slug)
                finish(db, run, n, "Page imported")
            return {"added": n, "skipped": invalid + len(rows) - n, "more": more}
        except LIVE_ERRORS as e:
            logger.warning("Scrapier request failed: %s", type(e).__name__)
            with core.database() as db:
                finish(db, run, 0, "Check provider")
            message = str(e) if isinstance(e, RuntimeError) else "Request unconfirmed"
            raise RuntimeError(
                message + ". Reservation kept. Check provider history before retrying."
            ) from None
    finally:
        scrapier.SLOT.release()


def route(method, brand, d):
    if method == "POST" and d.get("action") == "scan":
        with core.database() as db:
            core.read(db, brand)
        scan_files(brand)
        return {"scanned": True}
    with core.database() as db:
        setup(db)
        db.execute("BEGIN IMMEDIATE" if method == "POST" else "BEGIN")
        b = core.read(db, brand)
        if method == "GET":
            return status(db, b)
        action = core.clean(d, "action", True)
        slug = core.clean(d, "source")
        if action == "watch":
            enabled = d.get("enabled") is True
            if enabled:
                folder(brand).mkdir(parents=True, exist_ok=True)
            db.execute(
                "INSERT OR REPLACE INTO watch_folders VALUES(?,?)", (brand, enabled)
            )
            return status(db, b)
        if action == "drafts":
            count = d.get("per_day")
            if type(count) is not int or not 0 <= count <= 24:
                raise ValueError("Choose 0–24 drafts")
            db.execute("INSERT OR REPLACE INTO draft_rules VALUES(?,?)", (brand, count))
            return status(db, b)
        if action == "preview":
            return preview(db, b, slug, d)
        if action == "quote":
            return query(db, b, slug, d)
        if action not in ("import", "search") or d.get("authorized") is not True:
            raise ValueError("Explicit confirmation required")
        entry = consume(b, core.clean(d, "confirm", True), action)
        if action == "import":
            run = start(db, brand, "File · " + entry["slug"])
            n = ingest(db, b, entry["rows"], entry["slug"])
            finish(db, run, n, "Imported")
            return {"added": n}
    return execute(brand, entry)


def prepare_one(brand):
    """At most one fresh goal match per hourly pass and brand. Never approve."""
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        count = rule(db, brand)
        attempts = db.execute(
            """SELECT COUNT(*) FROM discovery_runs
            WHERE brand=? AND source='Local draft' AND created>=?""",
            (brand, midnight()),
        ).fetchone()[0]
        if attempts >= count:
            return
        b = core.read(db, brand)
        if core.draft_profile(db, b)["ai_provider"] in cloud.PROVIDERS:
            return  # Unattended drafts must stay local. Do not spend a daily attempt.
        ranker = ranking.Ranker(b)
        model = adaptive.model(db, b)
        handled = campaigns.handled(db)
        candidates = []
        for (raw,) in db.execute(
            """SELECT data FROM items WHERE brand=? AND json_extract(data,'$.stage')='New'
                         AND json_extract(data,'$.created')>=?
                         AND NOT EXISTS (SELECT 1 FROM draft_attempts a WHERE a.brand=items.brand
                           AND a.item=items.id AND a.tried>=?)""",
            (brand, int(time.time()) - 172800, midnight()),
        ):
            item = json.loads(raw)
            platform = item["platform"]
            if (
                platform
                not in (
                    "X",
                    "YouTube",
                    "Reddit",
                    "LinkedIn",
                    "Threads",
                    "Facebook",
                    "Instagram",
                    "Bluesky",
                    "Substack",
                )
                or item["draft"]
            ):
                continue
            result = campaigns.enrich(b, item, ranker, model, time.time())
            if (
                result["priority"]
                and not result["manual_only"]
                and campaigns.identity(item) not in handled
                and (item["account"] or len(campaigns.accounts(b, platform)) <= 1)
            ):
                candidates.append((result["score"], item))
        if not candidates:
            return
        item = max(candidates, key=lambda x: x[0])[1]
        db.execute(
            "INSERT OR REPLACE INTO draft_attempts VALUES(?,?,?)",
            (brand, item["id"], int(time.time())),
        )
        run = start(db, brand, "Local draft")
    try:
        core.generate_reply(brand, item["id"], "Helpful", expected=item)
    except LIVE_ERRORS as e:
        logger.warning("Local drafting failed: %s", type(e).__name__)
        with core.database() as db:
            finish(db, run, 0, "Withheld or unavailable")
    else:
        with core.database() as db:
            finish(db, run, 1, "Ready for review")


def prepare():
    with core.database() as db:
        setup(db)
        brands = [
            k for (k,) in db.execute("SELECT brand FROM draft_rules WHERE per_day>0")
        ]
    for brand in brands:
        prepare_one(brand)


def folder(brand):
    if not re.fullmatch("[0-9a-f]{32}", brand):
        raise ValueError("Invalid brand")
    path = core.ROOT / "incoming" / brand
    if path.resolve() != core.ROOT.resolve() / "incoming" / brand:
        raise ValueError("Use a local folder")
    return path


def read_export(brand, slug):
    path = folder(brand) / (slug + ".json")
    if not path.is_file():
        return
    if path.is_symlink() or path.resolve().parent != folder(brand).resolve():
        raise ValueError("Use a regular JSON file")
    with path.open("rb") as f:
        raw = f.read(5_000_001)
    if len(raw) > 5_000_000:
        raise ValueError("Use a smaller page")
    fingerprint = hashlib.sha256(raw).hexdigest()
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        if (
            not watching(db, brand)
            or db.execute(
                "SELECT 1 FROM file_imports WHERE brand=? AND source=? AND fingerprint=?",
                (brand, slug, fingerprint),
            ).fetchone()
        ):
            return
        b = core.read(db, brand)
        rows, invalid, more = scrapier.parse(slug, json.loads(raw))
        run = start(db, brand, "Folder / " + slug)
        n = ingest(db, b, rows, slug)
        db.execute(
            "INSERT OR REPLACE INTO file_imports VALUES(?,?,?)",
            (brand, slug, fingerprint),
        )
        finish(
            db,
            run,
            n,
            "Imported"
            + (" / incomplete page set" if more else "")
            + f" / {len(rows) + invalid - n} skipped",
        )


def scan_files(brand=None):
    with core.database() as db:
        setup(db)
        brands = [
            k
            for (k,) in db.execute("SELECT brand FROM watch_folders WHERE enabled=1")
            if not brand or brand == k
        ]
    for key in brands:
        for slug in scrapier.CATALOG:
            try:
                read_export(key, slug)
            except LIVE_ERRORS:
                with core.database() as db:
                    run = start(db, key, "Folder / " + slug)
                    finish(db, run, 0, "Check JSON file")
