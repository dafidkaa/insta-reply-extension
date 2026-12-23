"""Opt-in public search through a loopback SearXNG instance. No page fetches."""

import json
import os
import re
import secrets
import time
from datetime import datetime
from html import unescape
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from urllib.parse import parse_qs, urlencode, urlsplit

import core
import discovery
import ranking

DAILY_LIMIT = 24
MAX_WATCHES = 10
HOURS = (1, 6, 12, 24)
AUTHOR = "Bluesky author"
# One explicit engine per request. Never fall back to general search.
SOURCES = {
    "Stack Overflow": ("stackoverflow", ""),
    "Lemmy": ("lemmy posts", ""),
    "YouTube": ("youtube", ""),
    AUTHOR: ("Bluesky public API", ""),
    "Reddit": ("duckduckgo", "reddit.com"),
    "X": ("duckduckgo", "x.com"),
    "LinkedIn": ("duckduckgo", "linkedin.com"),
    "Bluesky": ("duckduckgo", "bsky.app"),
    "Threads": ("duckduckgo", "threads.com"),
}
LEMMY = {
    "lemmy.ml",
    "lemmy.world",
    "lemmy.ca",
    "sh.itjust.works",
    "beehaw.org",
    "lemmy.blahaj.zone",
    "discuss.tchncs.de",
    "programming.dev",
    "feddit.org",
    "lemmy.zip",
    "lemmy.dbzer0.com",
    "lemmy.sdf.org",
}


# Only known hosts and post paths. Discard query parameters and fragments.
LINKS = {
    "Stack Overflow": (
        {"stackoverflow.com", "www.stackoverflow.com"},
        r"/(?:q|questions)/([1-9]\d{0,14})(?:/[\w-]+)?/?",
        "stackoverflow.com/q/{post}",
    ),
    "Lemmy": (LEMMY, r"/post/([1-9]\d{0,18})/?", "{host}/post/{post}"),
    "X": (
        {"x.com", "www.x.com", "twitter.com"},
        r"/\w{1,15}/status/([0-9]{1,22})/?",
        "x.com/i/status/{post}",
    ),
    "Reddit": (
        {"reddit.com", "old.reddit.com", "www.reddit.com"},
        r"/(?:r/\w+/)?comments/([a-z0-9]{3,15})(?:/[\w-]+)?/?",
        "www.reddit.com/comments/{post}/",
    ),
    "LinkedIn": (
        {"www.linkedin.com", "linkedin.com"},
        r"/(posts/[\w-]+-(?:activity|ugcPost|share)-\d+[-\w]*|feed/update/urn:li:(?:activity|ugcPost|share):\d+)/?",
        "www.linkedin.com/{post}",
    ),
    "Bluesky": (
        {"bsky.app"},
        r"/(profile/[\w-]+(?:\.[\w-]+)+/post/[a-z0-9]{13})/?",
        "bsky.app/{post}",
    ),
    "Threads": (
        {"threads.com", "www.threads.com"},
        r"/(@[\w.]+/post/[\w-]+)/?",
        "www.threads.com/{post}",
    ),
}


class SourceError(Exception):
    """Only fixed, user-facing messages. Do not copy upstream responses."""


def _local(path, fields=None):
    try:
        port = int(os.getenv("REPLY_SEARXNG_PORT", "8082"))
        if not 1 <= port <= 65535:
            raise ValueError
    except ValueError:
        raise SourceError("Check REPLY_SEARXNG_PORT.") from None
    conn = HTTPConnection("127.0.0.1", port, timeout=12)
    try:
        if fields is None:
            conn.request("GET", path)
        else:
            conn.request(
                "POST",
                path,
                urlencode(fields),
                {"Content-Type": "application/x-www-form-urlencoded"},
            )
        res = conn.getresponse()
        if res.status == 403:
            raise SourceError(
                "SearXNG refused access. Check that JSON search is enabled."
            )
        if res.status != 200:
            raise SourceError(f"SearXNG returned HTTP {res.status}.")
        data = res.read(2_000_001)
        if len(data) > 2_000_000:
            raise SourceError("SearXNG response was too large.")
        page = json.loads(data)
        if not isinstance(page, dict):
            raise SourceError("Invalid SearXNG response. Enable JSON search.")
        return page
    except (ValueError, RecursionError):
        raise SourceError("Invalid SearXNG response. Enable JSON search.") from None
    except (OSError, HTTPException):
        raise SourceError(
            f"Check that SearXNG is running on 127.0.0.1 port {port}."
        ) from None
    finally:
        conn.close()


def _engines():
    entries = _local("/config").get("engines")
    if not isinstance(entries, list):
        raise SourceError("SearXNG did not report its configured engines.")
    return {
        entry["name"]
        for entry in entries
        if isinstance(entry, dict)
        and entry.get("enabled") is True
        and isinstance(entry.get("name"), str)
    }


def permalink(platform, url):
    """Return canonical HTTPS links compatible with existing inbox sources."""
    if (
        not isinstance(url, str)
        or len(url) > 2048
        or re.search(r"[\s\\\x00-\x1f]", url)
    ):
        return None
    try:
        u = urlsplit(url)
    except ValueError:
        return None
    if u.scheme != "https":
        return None
    host = u.netloc.lower()
    if (
        platform == "YouTube"
        and host in ("www.youtube.com", "youtube.com", "m.youtube.com")
        and u.path == "/watch"
    ):
        params = parse_qs(u.query, keep_blank_values=True)
        videos = params.get("v", [])
        if (
            "lc" not in params
            and len(videos) == 1
            and re.fullmatch(r"[a-zA-Z0-9_-]{11}", videos[0])
        ):
            return "https://www.youtube.com/watch?v=" + videos[0]
    if platform not in LINKS:
        return None
    hosts, pattern, template = LINKS[platform]
    if host in hosts and (match := re.fullmatch(pattern, u.path, re.ASCII)):
        return "https://" + template.format(host=host, post=match[1])
    return None


def _published(date):
    if isinstance(date, str):
        try:
            t = datetime.fromisoformat(date)
            if t.tzinfo and 0 < (stamp := int(t.timestamp())) <= time.time():
                return stamp
        except (ValueError, OverflowError, OSError):
            pass
    return None


def _snippet(s):
    if not isinstance(s, str):
        return ""
    return " ".join(unescape(re.sub(r"<[^>]*>", " ", s[:3000])).split())[:1000]


def _handle(value):
    value = value.removeprefix("@").lower()
    if len(value) > 100 or not re.fullmatch(
        r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", value
    ):
        raise ValueError("Enter a public Bluesky handle such as creator.bsky.social.")
    return value


def _author_feed(query):
    """Fetch one public author page. No cookies, authentication, redirects or user-selected host."""
    handle = _handle(query)
    options = urlencode({"actor": handle, "filter": "posts_no_replies", "limit": 25})
    conn = HTTPSConnection("public.api.bsky.app", timeout=12)
    try:
        conn.request("GET", "/xrpc/app.bsky.feed.getAuthorFeed?" + options)
        res = conn.getresponse()
        if res.status != 200:
            raise SourceError(
                f"Bluesky returned HTTP {res.status}. Check the public handle and try later."
            )
        raw = res.read(2_000_001)
        if len(raw) > 2_000_000:
            raise SourceError("Bluesky feed was too large.")
        feed = json.loads(raw)["feed"]
        if not isinstance(feed, list):
            raise TypeError
    except (ValueError, KeyError, TypeError, RecursionError):
        raise SourceError("Invalid public feed from Bluesky.") from None
    except (OSError, HTTPException):
        raise SourceError("Bluesky public feed is unavailable.") from None
    finally:
        conn.close()
    rows = []
    for entry in feed[:25]:
        if not isinstance(entry, dict) or entry.get("reason") or entry.get("reply"):
            continue
        post = entry.get("post")
        if not isinstance(post, dict) or post.get("labels"):
            continue
        author, record = post.get("author"), post.get("record")
        if (
            not isinstance(author, dict)
            or not isinstance(record, dict)
            or author.get("labels")
            or record.get("reply")
        ):
            continue
        if (
            author.get("handle") != handle
            or record.get("$type") != "app.bsky.feed.post"
        ):
            continue
        match = re.fullmatch(
            r"at://(did:(?:plc|web):[a-zA-Z0-9.:%_-]{1,253})/app\.bsky\.feed\.post/([a-z0-9]{13})",
            str(post.get("uri")),
        )
        if not match or match[1] != author.get("did"):
            continue
        text = record.get("text")
        url = permalink("Bluesky", f"https://bsky.app/profile/{handle}/post/{match[2]}")
        if url and isinstance(text, str) and text.strip():
            rows.append(
                {
                    "url": url,
                    "platform": "Bluesky",
                    "text": text.strip()[:3000],
                    "author": "@" + handle,
                    "time": _published(record.get("createdAt")),
                }
            )
    return rows


def search(platform, query):
    if platform == AUTHOR:
        return _author_feed(query)
    engine, domain = SOURCES[platform]
    if engine not in _engines():
        raise SourceError(f"Enable the {engine} engine in SearXNG.")
    page = _local(
        "/search",
        {
            "engines": engine,
            "q": f"site:{domain} {query}" if domain else query,
            "format": "json",
            "pageno": 1,
            "safesearch": 1,
        },
    )
    failures = page.get("unresponsive_engines")
    if isinstance(failures, list) and [engine, "CAPTCHA"] in failures:
        raise SourceError(
            f"{engine} requested a CAPTCHA. Try a different source or wait for the next check."
        )
    if failures or page.get("error"):
        raise SourceError(
            f"{engine} could not complete the search. Check its status in SearXNG."
        )
    results = page.get("results")
    if not isinstance(results, list) or (
        results
        and not any(
            isinstance(r, dict) and r.get("engine") == engine for r in results[:40]
        )
    ):
        raise SourceError("Invalid search results. Check SearXNG.")
    rows = []
    for r in results[:40]:
        if not isinstance(r, dict) or r.get("engine") != engine or r.get("nsfw"):
            continue
        url = permalink(platform, r.get("url"))
        if not url:
            continue
        text = "\n".join(
            filter(None, (_snippet(r.get("title")), _snippet(r.get("content"))))
        )
        if text and all(ranking.matches(text, term) for term in query.split()):
            rows.append(
                {
                    "url": url,
                    "platform": platform,
                    "text": text,
                    "time": _published(r.get("publishedDate")),
                }
            )
    return rows


def setup(db):
    discovery.setup(db)
    db.execute("""CREATE TABLE IF NOT EXISTS listening(
        brand TEXT REFERENCES brands(id), id TEXT PRIMARY KEY, platform TEXT, query TEXT,
        normalized TEXT, hours INTEGER, enabled INTEGER DEFAULT 1, next_check INTEGER,
        last_check INTEGER DEFAULT 0, last_success INTEGER DEFAULT 0, errors INTEGER DEFAULT 0,
        added INTEGER DEFAULT 0, message TEXT DEFAULT '', run TEXT,
        UNIQUE(brand, platform, normalized))""")


def _watches(db, brand):
    cur = db.execute(
        """SELECT id,platform,query,hours,enabled,next_check,last_check,last_success,
                      errors,added,message,run FROM listening WHERE brand=? ORDER BY rowid DESC""",
        (brand,),
    )
    keys = [key[0] for key in cur.description]
    return [dict(zip(keys, row)) for row in cur]


def _used(db, brand):
    return db.execute(
        """SELECT count(*) FROM discovery_runs
          WHERE brand=? AND created>=? AND (source LIKE 'SearXNG %' OR source='Bluesky author')""",
        (brand, discovery.midnight()),
    ).fetchone()[0]


def health(db, brand):
    """Read-only summary for Today and MCP. No public terms, URLs or network calls."""
    setup(db)
    rows = _watches(db, brand)
    active = [w for w in rows if w["enabled"]]
    used = _used(db, brand)
    due = min((w["next_check"] for w in active), default=0)
    if active and used >= DAILY_LIMIT:
        due = max(due, discovery.midnight() + 86400)
    return {
        "active": len(active),
        "total": len(rows),
        "errors": sum(bool(w["errors"]) for w in active),
        "last_check": max((w["last_check"] for w in rows), default=0),
        "last_success": max((w["last_success"] for w in rows), default=0),
        "added": sum(w["added"] for w in rows),
        "used": used,
        "limit": DAILY_LIMIT,
        "next_check": due,
    }


def _add(db, brand, d):
    platform = core.clean(d, "platform", True)
    query = core.clean(d, "query", True)
    hours = d.get("hours", 6)
    if d.get("authorized") is not True:
        raise ValueError(
            "Confirm that this topic may be shared with the search provider."
        )
    if platform not in SOURCES or type(hours) is not int or hours not in HOURS:
        raise ValueError("Choose a source and frequency.")
    if platform == AUTHOR:
        query = _handle(query)
    elif not re.fullmatch(r"[^\W_][\w .'+-]{1,99}", query):
        raise ValueError(
            "Use 2 to 100 characters. Start with a letter or digit and omit search commands."
        )
    norm = ranking.normalize(query)
    existing = _watches(db, brand)
    if len(existing) >= MAX_WATCHES:
        raise ValueError(f"Keep up to {MAX_WATCHES} searches per brand.")
    if any(
        w["platform"] == platform and ranking.normalize(w["query"]) == norm
        for w in existing
    ):
        raise ValueError("This search is already saved.")
    db.execute(
        """INSERT INTO listening (brand,id,platform,query,normalized,hours,next_check)
                  VALUES(?,?,?,?,?,?,?)""",
        (brand, secrets.token_hex(16), platform, query, norm, hours, int(time.time())),
    )


def _find(db, brand, key):
    for w in _watches(db, brand):
        if w["id"] == key:
            return w
    raise ValueError("Search unavailable.")


def _import(db, b, platform, rows, source):
    fresh = discovery.filter_rows(db, b, rows)
    if not fresh:
        return 0
    # Manually pasted URLs and older imports can use full paths or tracking links.
    existing = db.execute(
        """SELECT json_extract(data,'$.url') FROM items WHERE brand=?
           AND json_extract(data,'$.platform')=?""",
        (b["id"], platform),
    )
    seen = {permalink(platform, url) for (url,) in existing}
    fresh = [row for row in fresh if row["url"] not in seen][:10]
    for row in fresh:
        core.add(
            db, b, row, row["time"], source=source, unknown_time=row["time"] is None
        )
    return len(fresh)


def _run(brand, key, manual):
    # Reserve both a daily slot and a lease before any provider I/O.
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        setup(db)
        w = _find(db, brand, key)
        now = int(time.time())
        if not w["enabled"]:
            raise ValueError("Resume the search first.")
        if now < w["next_check"]:
            if not manual or w["run"]:
                raise ValueError("A check is already scheduled or running.")
            if w["errors"]:
                raise ValueError(
                    "This provider needs time to recover. Wait for the scheduled retry."
                )
            if now - w["last_check"] < 60:
                raise ValueError("Wait a minute between checks.")
        if _used(db, brand) >= DAILY_LIMIT:
            raise ValueError("Daily search limit reached. It resets at midnight UTC.")
        if w["run"]:
            discovery.finish(db, w["run"], 0, "Interrupted")
        source = AUTHOR if w["platform"] == AUTHOR else "SearXNG · " + w["platform"]
        run = discovery.start(db, brand, source)
        db.execute(
            "UPDATE listening SET run=?,last_check=?,next_check=? WHERE brand=? AND id=?",
            (run, now, now + 120, brand, key),
        )
    try:
        rows = search(w["platform"], w["query"])
        error = ""
    except SourceError as e:
        rows, error = [], str(e)
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        # Pausing or removing a search while the request is in flight revokes its lease.
        if not db.execute(
            "SELECT 1 FROM listening WHERE brand=? AND id=? AND run=? AND enabled=1",
            (brand, key, run),
        ).fetchone():
            return "Search cancelled."
        b = core.read(db, brand)
        added = _import(
            db, b, "Bluesky" if w["platform"] == AUTHOR else w["platform"], rows, source
        )
        now = int(time.time())
        errors = w["errors"] + 1 if error else 0
        # A failed run must never check more often than the approved schedule.
        delay = min(7 * 86400, w["hours"] * 3600 * 2 ** min(8, errors))
        message = error or (
            f"Added {added} to the inbox." if added else "No new matching posts."
        )
        db.execute(
            """UPDATE listening SET next_check=?,last_success=?,errors=?,added=added+?,
                      message=?,run=NULL WHERE brand=? AND id=?""",
            (
                now + delay,
                w["last_success"] if error else now,
                errors,
                added,
                message,
                brand,
                key,
            ),
        )
        discovery.finish(db, run, added, message)
        return message


def route(method, brand, d):
    action = core.clean(d, "action", True) if method == "POST" else ""
    if method not in ("GET", "POST"):
        raise ValueError("Unsupported method.")
    message = ""
    with core.database() as db:
        if action:
            db.execute("BEGIN IMMEDIATE")
        core.read(db, brand)
        setup(db)
        if action == "add":
            _add(db, brand, d)
            message = "Search saved. The next worker check will run it."
        elif action in ("pause", "resume", "remove"):
            key = core.clean(d, "id", True)
            w = _find(db, brand, key)
            if w["run"] and action == "resume":
                raise ValueError("This search is already active.")
            if w["run"]:
                discovery.finish(db, w["run"], 0, "Cancelled")
            if action == "remove":
                db.execute("DELETE FROM listening WHERE brand=? AND id=?", (brand, key))
            else:
                db.execute(
                    "UPDATE listening SET enabled=?,run=NULL WHERE brand=? AND id=?",
                    (int(action == "resume"), brand, key),
                )
        elif action not in ("", "run", "test"):
            raise ValueError("Unknown listening action.")
    if action == "run":
        message = _run(brand, core.clean(d, "id", True), True)
    if action == "test":
        try:
            engines = _engines()
            enabled = sorted(
                {cfg[0] for key, cfg in SOURCES.items() if key != AUTHOR} & engines
            )
            message = (
                "Connected. Enabled engines include " + ", ".join(enabled) + "."
                if enabled
                else "Connected. Enable a supported engine."
            )
        except SourceError as e:
            message = str(e)
    with core.database() as db:
        watches = _watches(db, brand)
        for w in watches:
            w["running"] = bool(w.pop("run")) and time.time() < w["next_check"]
        return {
            "sources": SOURCES,
            "hours": HOURS,
            "watches": watches,
            "health": health(db, brand),
            "message": message,
        }


def tick():
    with core.database() as db:
        setup(db)
        due = db.execute(
            """SELECT brand,id FROM listening WHERE enabled=1 AND next_check<=?
          AND brand NOT IN (SELECT brand FROM discovery_runs WHERE created>=?
          AND (source LIKE 'SearXNG %' OR source='Bluesky author') GROUP BY brand HAVING count(*)>=?)
          ORDER BY next_check LIMIT 3""",
            (int(time.time()), discovery.midnight(), DAILY_LIMIT),
        ).fetchall()
    for brand, key in due:
        try:
            _run(brand, key, False)
        except ValueError:
            # A concurrent action can pause, remove, or claim a pending search.
            continue
