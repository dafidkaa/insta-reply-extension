"""Single-owner workspace. Every child lookup includes the brand key."""

import datetime as dt
import json
import math
import os
import re
import sqlite3
import time
import uuid
from collections import Counter, defaultdict
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit

import feeds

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
        CREATE TABLE IF NOT EXISTS history(
            brand TEXT REFERENCES brands(id), item TEXT, at INTEGER, action TEXT, example TEXT);
        CREATE INDEX IF NOT EXISTS events ON history(brand,at);
        """)


def clean(data, key, required=False):
    v = data.get(key, "")
    if not isinstance(v, str) or len(v) > 16000 or (required and not v.strip()):
        raise ValueError(f"Check {key}")
    return v.strip()


def tokens(value):
    return [s.strip().casefold() for s in re.split("[,\n]", value) if s.strip()]


def matches(text, terms):
    return [s for s in tokens(terms) if s in text.casefold()]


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
    t = i["text"].casefold()
    hits = matches(t, b["keywords"])
    rival = matches(t, b["competitors"])
    tags = []
    if re.search(r"recommend|looking for|alternative|suggest", t):
        tags.append("Recommendation")
    if re.search(r"\b(buy|price|pricing|budget|pay|worth|purchase)\b", t):
        tags.append("Buying intent")
    if rival and re.search(r"expensive|broken|hate|slow|cancel|frustrat|issue", t):
        tags.append("Competitor complaint")
    if re.search(r"struggl|problem|stuck|help|fail|error", t):
        tags.append("Problem")
    if "?" in t or "how to" in t:
        tags.append("Content question")
    terms = lambda k: set(re.findall(r"\w{4,}", b[k].casefold())) & set(t.split())
    if terms("knowledge") or terms("products"):
        tags.append("Expertise")
    age = max(0, time.time() - i["created"]) / 3600
    parts = {
        "relevance": 30 if hits or rival else 0,
        "intent": 25
        if set(tags) & {"Buying intent", "Competitor complaint"}
        else 18
        if "Recommendation" in tags
        else 0,
        "freshness": round(15 / (1 + age / 24)),
        "visibility": min(10, int(math.log2(i["reach"] + 1))),
        "audience": 10
        if terms("audience") or matches(i["author"], b["creators"])
        else 0,
        "value": 10 if "Expertise" in tags else 5 if tags else 0,
    }
    return {
        "tracked": tracked(b, i),
        "score": sum(parts.values()),
        "factors": parts,
        "tags": tags or ["Discussion"],
        "topic": next(iter(hits or rival), "General"),
        "blocked": bool(matches(t, b["exclusions"])),
    }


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


def save_brand(db, body, key=None):
    old = read(db, key) if key else {}
    b = {f: clean(old | body, f, f == "name") for f in FIELDS}
    feeds.sources(b["feeds"])
    b.update(
        id=key or uuid.uuid4().hex, recurring=(old | body).get("recurring") is True
    )
    db.execute(
        "INSERT INTO brands VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        (b["id"], json.dumps(b)),
    )
    return b


def event(db, i, action, example=""):
    db.execute(
        "INSERT INTO history VALUES(?,?,?,?,?)",
        (i["brand"], i["id"], int(time.time()), action, example),
    )


def store(db, b, i):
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


def add(db, b, d, created=None):
    i = {
        k: clean(d, k, k in ("platform", "text"))
        for k in ("platform", "author", "text", "url", "account")
    }
    if i["account"] and i["account"] not in map(str.strip, b["accounts"].splitlines()):
        raise ValueError("Choose an account from this brand")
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
    before = i.copy()
    for k in ("draft", "stage", "lead", "date", "notes", "account"):
        if k in d:
            i[k] = clean(d, k)
    if (
        i["account"]
        and i["account"] != before["account"]
        and i["account"] not in map(str.strip, b["accounts"].splitlines())
    ):
        raise ValueError("Choose an account from this brand")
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
        and score(b, i)["blocked"]
        and before["stage"] != "Published"
    ):
        raise ValueError("Excluded by brand rules")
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


def generate_reply(brand, key, mode):
    import ai

    with database() as db:
        b, i = read(db, brand), read(db, brand, key)
        if (
            re.sub(r"[^a-z]", "", i["platform"].lower())
            in ("hackernews", "hn", "newsycombinatorcom")
            or urlsplit(i["url"]).hostname == "news.ycombinator.com"
        ):
            raise ValueError("Hacker News requires human writing")
        if score(b, i)["blocked"] or i["stage"] not in ("New", "Draft"):
            raise ValueError("Check brand exclusions and draft status")
        edits = [
            r[0]
            for r in db.execute(
                "SELECT example FROM history WHERE brand=? AND example<>'' ORDER BY rowid DESC LIMIT 5",
                (brand,),
            )
        ]
    choices = ai.generate(b, i | score(b, i), edits, mode)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if read(db, brand) != b or read(db, brand, key) != i:
            raise ValueError("Record changed. Refresh first.")
        i.update(alternatives=choices, draft=choices[0], stage="Draft")
        event(db, i, "Draft")
        return store(db, b, i)


def snapshot(db, b):
    rows = [
        json.loads(r[0])
        for r in db.execute("SELECT data FROM items WHERE brand=?", (b["id"],))
    ]
    items = sorted((i | score(b, i) for i in rows), key=lambda x: -x["score"])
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
        totals = {k: round(sum(i[k] for i in group), 4) for k in METRICS}
        cost = totals["ai_cost"] + totals["api_cost"]
        leads = sum(i["lead"] != "Unqualified" for i in group)
        return totals | {
            "opportunities": len(group),
            "leads": leads,
            "drafted": len((stages["Draft"] & ids) | (stages["Approved"] & ids)),
            "approved": len(stages["Approved"] & ids),
            "published": len(stages["Published"] & ids),
            "cost": round(cost, 4),
            "cpl": round(cost / leads, 2) if leads else None,
            "roi": round(100 * (totals["revenue"] - cost) / cost, 1) if cost else None,
        }

    groups = {}
    for key in ("platform", "topic"):
        buckets = defaultdict(list)
        for i in items:
            buckets[i[key]].append(i)
        groups[key] = {v: stats(group) for v, group in buckets.items()}
    recent = {
        h["item"]
        for h in history
        if h["action"] == "Added" and h["at"] >= time.time() - 86400
    }
    daily = [i for i in items if i["id"] in recent and not i["blocked"]]
    return {
        "brand": b,
        "items": items,
        "history": history[:100],
        "analytics": stats(items),
        "groups": groups,
        "daily": {
            "count": len(daily),
            "top": [i["id"] for i in daily[:5]],
            "topics": Counter(i["topic"] for i in daily),
        },
    }
