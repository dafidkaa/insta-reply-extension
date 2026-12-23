"""Read public Ask HN headlines without sending any brand data."""

import datetime
import json
import logging
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException, HTTPSConnection
from threading import Lock
from xml.etree.ElementTree import ParseError

import core
import discovery
import feeds
import listening
import ranking

logger = logging.getLogger(__name__)
SOURCE_ERRORS = (
    OSError,
    HTTPException,
    ParseError,
    RuntimeError,
    ValueError,
    TypeError,
    KeyError,
)
status = {"worker": "Starting"}
lock = Lock()


def fetch(path):
    conn = HTTPSConnection("hacker-news.firebaseio.com", timeout=8)
    try:
        conn.request("GET", "/v0/" + path + ".json")
        res = conn.getresponse()
        if res.status != 200:
            raise RuntimeError("Hacker News unavailable")
        return json.loads(res.read(500000))
    finally:
        conn.close()


def headlines():
    ids = fetch("askstories")[:25]
    with ThreadPoolExecutor(4) as pool:
        return list(pool.map(lambda x: fetch("item/" + str(int(x))), ids))


def ingest(db, b, stories):
    count = 0
    for s in stories:
        if (
            not s
            or not core.matches(
                s.get("title", ""), b["keywords"] + "," + b["competitors"]
            )
            or ranking.excluded(s.get("title", ""), b["exclusions"])
        ):
            continue
        try:
            core.add(
                db,
                b,
                {
                    "platform": s.get("platform", "Hacker News"),
                    "text": s["title"],
                    "author": s.get("by", ""),
                    "url": s.get("url")
                    or "https://news.ycombinator.com/item?id=" + str(int(s["id"])),
                    "reach": s.get("score", 0),
                },
                s["time"],
                source=s.get("source", "Public feed"),
            )
            count += 1
        except ValueError as e:
            if str(e) != "Already in inbox":
                raise
    return count


def discover(key=None):
    if not lock.acquire(False):
        raise ValueError("Discovery busy")
    try:
        with core.database() as db:
            ids = (
                [key]
                if key
                else [
                    b["id"]
                    for b in core.brands(db)
                    if core.read(db, b["id"])["recurring"]
                ]
            )
            if not ids:
                return 0
            if key and not core.tokens(
                core.read(db, key)["keywords"] + "," + core.read(db, key)["competitors"]
            ):
                raise ValueError("Add brand keywords before discovery")
            profiles = [core.read(db, k) for k in ids]
        count = 0
        errors = []
        try:
            stories = headlines()
        except SOURCE_ERRORS as e:
            errors.append("Ask HN")
            logger.warning("Ask HN: %s", type(e).__name__)
            stories = []
        for b in profiles:
            prior = len(errors)
            additional = []
            for source in feeds.sources(b["feeds"]):
                try:
                    additional.extend(feeds.read(source))
                except SOURCE_ERRORS as e:
                    errors.append(source[0])
                    logger.warning("Feed failed: %s", type(e).__name__)
            with core.database() as db:
                db.execute("BEGIN IMMEDIATE")
                if core.read(db, b["id"]) == b:
                    discovery.setup(db)
                    run = discovery.start(db, b["id"], "Public feeds")
                    n = ingest(db, b, stories + additional)
                    failed = (["Ask HN"] if "Ask HN" in errors else []) + errors[prior:]
                    discovery.finish(
                        db,
                        run,
                        n,
                        "Failed: " + ", ".join(sorted(set(failed)))
                        if failed
                        else "Scanned",
                    )
                    count += n
        if errors:
            raise RuntimeError(
                f"Imported {count}. Failed sources: " + ", ".join(sorted(set(errors)))
            )
        return count
    finally:
        lock.release()


def backup():
    folder = core.ROOT / "backups"
    folder.mkdir(exist_ok=True)
    target = folder / f"{datetime.date.today()}.sqlite"
    if not target.exists():
        temp = target.with_suffix(".tmp")
        dest = sqlite3.connect(temp)
        try:
            with core.database() as db:
                db.backup(dest)
        finally:
            dest.close()
        temp.replace(target)
        for file in sorted(folder.glob("????-??-??.sqlite"))[:-14]:
            file.unlink()
    status["backup"] = target.stem


def listen_worker():
    while True:
        try:
            listening.tick()
            status["listening"] = "Running"
        except Exception as exc:  # noqa: BLE001 - a bad source must not stop scheduled checks
            logger.warning("Listening failed: %s", type(exc).__name__)
            status["listening"] = "Retry in two minutes"
        time.sleep(120)


def worker():
    while True:
        errors = []
        for fn in (backup, discovery.scan_files, discover, discovery.prepare):
            try:
                fn()
            except Exception as exc:  # noqa: BLE001 - keep the hourly thread alive
                logger.warning("%s failed: %s", fn.__name__, type(exc).__name__)
                errors.append(fn.__name__)
        status.update(
            worker="Retry in one hour · " + ", ".join(errors) if errors else "Running",
            checked=int(time.time()),
        )
        time.sleep(3600)
