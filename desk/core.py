"""Single-owner workspace. Every child lookup includes the brand key."""

import datetime as dt
import json
import os
import sqlite3
import time
import uuid
from collections import Counter, defaultdict
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

import adaptive
import ai
import campaigns
import cloud
import feeds
import learning
import ranking

ROOT = (
    Path(os.environ.get("REPLY_HOME") or os.environ.get("LOCALAPPDATA") or Path.home())
    / "ReplyDeskData"
)
FIELDS = [
    "name",
    "description",
    "website",
    "products",
    "audience",
    "style",
    "examples",
    "knowledge",
    "keywords",
    "competitors",
    "creators",
    "languages",
    "cta",
    "exclusions",
    "accounts",
    "feeds",
    "ai_provider",
    "model",
]
METRICS = [
    "engagement",
    "responses",
    "visits",
    "conversions",
    "revenue",
    "ai_cost",
    "api_cost",
]
PLATFORMS = (
    "X",
    "Instagram",
    "Facebook Pages",
    "Facebook",
    "Threads",
    "Reddit",
    "YouTube Studio",
    "YouTube",
    "LinkedIn",
    "TikTok",
    "Pinterest",
    "Product Hunt",
    "Hacker News",
    "Substack",
    "Bluesky",
    "Stack Overflow",
    "Lemmy",
    "Other",
)
STAGES = ["New", "Draft", "Approved", "Published", "Archived"]
LEADS = ["Unqualified", "Lead", "Contacted", "Won", "Lost"]


@contextmanager
def database():
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(ROOT / "desk.sqlite", timeout=10)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        with db:
            yield db
    finally:
        db.close()


def setup():
    with database() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS brands(id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS items(
            brand TEXT REFERENCES brands(id), id TEXT, data TEXT NOT NULL,
            PRIMARY KEY(brand,id));
        CREATE INDEX IF NOT EXISTS brand_url ON items(brand,json_extract(data,'$.url'));
        CREATE TABLE IF NOT EXISTS history(
            brand TEXT REFERENCES brands(id), item TEXT, at INTEGER, action TEXT, example TEXT);
        CREATE INDEX IF NOT EXISTS events ON history(brand,at);
        """)
        # Older workspaces only allowed Basalt and Ollama in this table.
        db.execute("BEGIN IMMEDIATE")
        previous = db.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='ai_defaults'"
        ).fetchone()
        migrate = previous and "'Codex'" not in previous[0]
        if migrate:
            db.execute("ALTER TABLE ai_defaults RENAME TO old_ai_defaults")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_defaults(
            id INTEGER PRIMARY KEY CHECK(id=1),
            provider TEXT NOT NULL CHECK(provider IN ('Basalt','Ollama','Codex','Claude')),
            model TEXT NOT NULL)""")
        if migrate:
            db.execute(
                "INSERT INTO ai_defaults SELECT id,provider,model FROM old_ai_defaults"
            )
            db.execute("DROP TABLE old_ai_defaults")


def clean(data, key, required=False):
    v = data.get(key, "")
    if not isinstance(v, str) or len(v) > 16000 or (required and not v.strip()):
        raise ValueError(f"Check {key}")
    return v.strip()


tokens = ranking.tokens
matches = ranking.matches


def tracked(b, i):
    try:
        site = urlsplit(b["website"])
        if (
            site.scheme != "https"
            or not site.hostname
            or site.username
            or site.password
        ):
            return ""
        params = [
            (k, v) for k, v in parse_qsl(site.query) if not k.lower().startswith("utm_")
        ]
        params.extend(
            [
                ("utm_source", i["platform"]),
                ("utm_medium", "social"),
                ("utm_campaign", "engagement"),
                ("utm_content", i["id"]),
            ]
        )
        return site._replace(query=urlencode(params)).geturl()
    except ValueError:
        return ""


def score(b, i):
    return {"tracked": tracked(b, i)} | ranking.Ranker(b).score(i, time.time())


def read(db, brand, item=None):
    row = (
        db.execute("SELECT data FROM brands WHERE id=?", (brand,))
        if item is None
        else db.execute("SELECT data FROM items WHERE brand=? AND id=?", (brand, item))
    ).fetchone()
    if not row:
        raise ValueError("Record unavailable")
    return json.loads(row[0])


def brands(db):
    return [
        {"id": k, "name": json.loads(s)["name"]}
        for k, s in db.execute("SELECT id,data FROM brands")
    ]


def draft_profile(db, brand):
    """Resolve the default only for brands without their own saved model."""
    if brand.get("model"):
        # Older profiles with an explicit model were always Ollama.
        return brand | {"ai_provider": brand.get("ai_provider") or "Ollama"}
    provider, model = db.execute(
        "SELECT provider,model FROM ai_defaults WHERE id=1"
    ).fetchone() or ("Ollama", ai.DEFAULT_MODEL)
    return brand | {"ai_provider": provider, "model": model}


def save_brand(db, body, key=None, *, checked_model=False):
    old = read(db, key) if key else {}
    b = {f: clean(old | body, f, f == "name") for f in FIELDS}
    if b["ai_provider"] and b["ai_provider"] not in ai.PROVIDERS:
        raise ValueError("Choose a supported AI provider.")
    if not b["model"]:
        b["ai_provider"] = ""
    if (
        b["ai_provider"] in cloud.PROVIDERS
        and not checked_model
        and any(b[f] != old.get(f) for f in ("ai_provider", "model"))
    ):
        raise ValueError("Use the drafting model picker to choose a cloud model.")
    b.update(campaigns.settings(b, old | body))
    feeds.sources(b["feeds"])
    b.update(
        id=key or uuid.uuid4().hex, recurring=(old | body).get("recurring") is True
    )
    db.execute(
        "INSERT INTO brands VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        (b["id"], json.dumps(b)),
    )
    return b


def account_platform(account):
    # Longest first so "Facebook Pages" and "YouTube Studio" stay distinct.
    return next(
        (p for p in PLATFORMS if account.casefold().startswith(p.casefold() + " ")), ""
    )


def check_account(brand, item):
    account = item["account"]
    if not account:
        return
    if account not in map(str.strip, brand["accounts"].splitlines()):
        raise ValueError("Choose an account from this brand")
    platform = account_platform(account)
    if platform and platform.casefold() != item["platform"].casefold():
        raise ValueError("Choose an account for this platform")


def change_account(db, brand, data, linked):
    labels = list(
        dict.fromkeys(x.strip() for x in brand["accounts"].splitlines() if x.strip())
    )
    if data.get("action") == "add":
        platform = clean(data, "platform", True)
        name = clean(data, "name", True)
        label = platform + " " + name
        if (
            platform not in PLATFORMS
            or account_platform(label) != platform
            or len(name) > 250
            or not name.isprintable()
            or "://" in name
        ):
            raise ValueError("Use a profile name or handle on a single line.")
        if label.casefold() in {x.casefold() for x in labels}:
            raise ValueError("This account is already on the brand.")
        labels.append(label)
    elif data.get("action") == "remove":
        label = clean(data, "account", True)
        if label in linked:
            raise ValueError("Unlink the Postiz channel first.")
        if label not in labels:
            raise ValueError("Account changed. Refresh first.")
        labels.remove(label)
    else:
        raise ValueError("Choose add or remove.")
    result = save_brand(db, {"accounts": "\n".join(labels)}, brand["id"])
    return {"accounts": result["accounts"]}


def event(db, i, action, example=""):
    db.execute(
        "INSERT INTO history VALUES(?,?,?,?,?)",
        (i["brand"], i["id"], int(time.time()), action, example),
    )


def store(db, b, i):
    i["revision"] = i.get("revision", 0) + 1
    db.execute(
        "INSERT INTO items VALUES(?,?,?) ON CONFLICT(brand,id) DO UPDATE SET data=excluded.data",
        (b["id"], i["id"], json.dumps(i)),
    )
    return i | score(b, i)


def number(d, k):
    n = d.get(k, 0)
    if type(n) not in (int, float) or not 0 <= n <= 1e12:
        raise ValueError("Invalid metric")
    return n


def add(db, b, d, created=None, *, source="Manual", unknown_time=False):
    i = {
        k: clean(d, k, k in ("platform", "text"))
        for k in ("platform", "author", "text", "url", "account")
    }
    check_account(b, i)
    if i["url"] and (
        urlsplit(i["url"]).scheme != "https" or not urlsplit(i["url"]).hostname
    ):
        raise ValueError("Use an HTTPS source link")
    if (
        i["url"]
        and db.execute(
            "SELECT 1 FROM items WHERE brand=? AND json_extract(data,'$.url')=?",
            (b["id"], i["url"]),
        ).fetchone()
    ):
        raise ValueError("Already in inbox")
    i.update(
        id=uuid.uuid4().hex,
        brand=b["id"],
        created=created or int(time.time()),
        source=source,
        unknown_time=unknown_time,
        reach=number(d, "reach"),
        stage="New",
        lead="Unqualified",
        draft="",
        alternatives=[],
        date="",
        notes="",
        **dict.fromkeys(METRICS, 0),
    )
    event(db, i, "Added")
    return store(db, b, i)


def edit(db, b, key, d):
    i = read(db, b["id"], key)
    check_revision(i, d.get("revision"))
    before = i.copy()
    for k in ("draft", "stage", "lead", "date", "notes", "account"):
        if k in d:
            i[k] = clean(d, k)
    if i["account"] != before["account"] or (
        i["stage"] == "Approved" and before["stage"] != "Approved"
    ):
        check_account(b, i)
    if i["date"]:
        dt.date.fromisoformat(i["date"])
    if i["stage"] not in STAGES or i["lead"] not in LEADS:
        raise ValueError("Unknown stage")
    if before["stage"] == "Published" and (i["draft"], i["stage"]) != (
        before["draft"],
        "Published",
    ):
        raise ValueError("Published copy is locked")
    if i["stage"] == "Published" and (
        before["stage"] not in ("Approved", "Published")
        or i["draft"] != before["draft"]
    ):
        raise ValueError("Approve this exact reply first")
    if i["stage"] in ("Draft", "Approved", "Published") and not i["draft"]:
        raise ValueError("Write a reply first")
    if (
        i["stage"] in ("Approved", "Published")
        and (score(b, i)["blocked"] or ranking.excluded(i["draft"], b["exclusions"]))
        and before["stage"] != "Published"
    ):
        raise ValueError("Excluded by brand rules")
    if i["stage"] == "Approved" and before["stage"] != "Approved":
        if not i["account"] and len(campaigns.accounts(b, i["platform"])) > 1:
            raise ValueError("Choose an account before approval.")
        if campaigns.identity(i) in campaigns.handled(db):
            raise ValueError(
                "This discussion already has an approved or published reply in this workspace."
            )
        i["approved_goal"] = campaigns.goal(b, i)
    if i["stage"] not in ("Approved", "Published"):
        i.pop("approved_goal", None)
    for k in METRICS:
        if k in d:
            i[k] = number(d, k)
    changed = i["draft"] != before["draft"] or i["stage"] != before["stage"]
    event(
        db,
        i,
        i["stage"] if changed else "Updated",
        i["draft"] if changed and i["stage"] == "Approved" else "",
    )
    return store(db, b, i)


def check_revision(i, revision):
    if revision is not None and revision != i.get("revision", 0):
        raise ValueError("This conversation changed. Copy unsaved edits, then refresh.")


def generate_reply(brand, key, mode, expected=None, revision=None, cloud_consent=None):
    with database() as db:
        db.execute("BEGIN")
        b, i = read(db, brand), read(db, brand, key)
        check_revision(i, revision)
        if expected is not None and i != expected:
            raise ValueError("Conversation changed")
        if campaigns.manual(i):
            raise ValueError("Hacker News and Stack Overflow require human writing")
        model = adaptive.model(db, b)
        scored = campaigns.enrich(b, i, ranking.Ranker(b), model, time.time())
        if scored["blocked"] or i["stage"] not in ("New", "Draft"):
            raise ValueError("Check brand exclusions and draft status")
        samples = model.examples(learning.references(db, b))
        scored["guidance"] = model.guidance()
        edits = learning.select(samples, scored)
        scored["learning"] = learning.summary(samples)
        profile = draft_profile(db, b)
    choices = ai.generate(profile, scored, edits, mode, cloud_consent=cloud_consent)
    if any(ranking.excluded(text, b["exclusions"]) for text in choices):
        raise ValueError("Drafts withheld due to a brand exclusion.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if (
            read(db, brand) != b
            or read(db, brand, key) != i
            or draft_profile(db, b) != profile
        ):
            raise ValueError("Record changed. Refresh first.")
        model.check_controls(db)
        i.update(alternatives=choices, draft=choices[0], stage="Draft")
        event(db, i, "Draft")
        return store(db, b, i)


def snapshot(db, b):
    rows = [
        json.loads(r[0])
        for r in db.execute("SELECT data FROM items WHERE brand=?", (b["id"],))
    ]
    ranker = ranking.Ranker(b)
    model = adaptive.model(db, b)
    now = time.time()
    items = sorted(
        (
            campaigns.enrich(b, i, ranker, model, now) | {"tracked": tracked(b, i)}
            for i in rows
        ),
        key=lambda x: (
            x["blocked"],
            not x["priority"],
            -x["score"],
            not x["high_intent"],
            -x["created"],
        ),
    )
    conversations = [i for i in items if not i.get("original_post")]
    trends = ranking.trends(conversations, now)
    history = [
        {"item": k, "at": t, "action": a}
        for k, t, a in db.execute(
            "SELECT item,at,action FROM history WHERE brand=? ORDER BY rowid DESC",
            (b["id"],),
        )
    ]
    stages = defaultdict(set)
    for h in history:
        stages[h["action"]].add(h["item"])

    def stats(group):
        ids = {i["id"] for i in group}
        totals = {
            k: round(sum(i.get("imported", {}).get(k, i[k]) for i in group), 4)
            for k in METRICS
        }
        cost = totals["ai_cost"] + totals["api_cost"]
        leads = sum(i["lead"] != "Unqualified" for i in group)
        return totals | {
            "opportunities": sum(not i.get("original_post") for i in group),
            "original_posts": sum(bool(i.get("original_post")) for i in group),
            "leads": leads,
            "drafted": len((stages["Draft"] & ids) | (stages["Approved"] & ids)),
            "approved": len(stages["Approved"] & ids),
            "published": len(stages["Published"] & ids),
            "cost": round(cost, 4),
            "cpl": round(cost / leads, 2) if leads else None,
            "roi": round(100 * (totals["revenue"] - cost) / cost, 1) if cost else None,
        }

    groups = {}
    for key in ("platform", "topic", "account", "goal"):
        buckets = defaultdict(list)
        for i in items:
            buckets[i.get("approved_goal", i[key]) if key == "goal" else i[key]].append(
                i
            )
        groups[key] = {v: stats(group) for v, group in buckets.items()}
    recent = {
        h["item"]
        for h in history
        if h["action"] == "Added" and h["at"] >= now - ranking.DAY
    }
    daily = [i for i in conversations if i["id"] in recent and not i["blocked"]]
    open_daily = [i for i in daily if i["stage"] == "New"]
    return {
        "learning": learning.summary(model.examples(learning.references(db, b))),
        "adaptation": model.summary(),
        "brand": b,
        "items": items,
        "history": history[:100],
        "analytics": stats(items),
        "groups": groups,
        "daily": {
            "count": len(daily),
            "top": [i["id"] for i in open_daily[:5]],
            "high_intent": sum(
                i["high_intent"] for i in conversations if i["stage"] == "New"
            ),
            "trends": trends,
            "topics": Counter(i["topic"] for i in daily),
        },
    }
