"""Weekly ideas from brand topics and aggregate signals. No source text in briefs."""

import datetime as dt
import json
import time
from collections import Counter

import adaptive
import ai
import campaigns
import core
import learning
import ranking

ANGLES = (
    "Explain one practical step for someone getting started with",
    "Show how to avoid a common mistake with",
    "Give readers a short checklist for evaluating",
)


def _ideas(db, b):
    now = time.time()
    today = dt.date.today()
    topics = dict.fromkeys(
        k
        for k in ranking.tokens(b["keywords"])
        if len(k) <= 100 and not ranking.excluded(k, b["exclusions"])
    )
    signals = Counter()
    busy = set()
    planned = set()
    ranker = ranking.Ranker(b)
    model = adaptive.model(db, b)
    for (raw,) in db.execute("SELECT data FROM items WHERE brand=?", (b["id"],)):
        item = json.loads(raw)
        if item["stage"] == "Archived":
            continue
        if item.get("original_post"):
            busy.add(item["date"])
            if item["date"] >= (today - dt.timedelta(days=7)).isoformat():
                planned.add(ranking.normalize(item["text"]))
            continue
        result = ranker.score(item, now)
        if (
            result["blocked"]
            or model.feedback.get(item["id"]) == "Irrelevant"
            or result["topic"] not in topics
            or item["created"] < now - 30 * ranking.DAY
        ):
            continue
        if "Content question" in result["tags"] or "Problem" in result["tags"]:
            signals[result["topic"]] += 1
    if not topics:
        return []
    ordered = sorted(
        topics, key=lambda t: -signals[t] - model.weights.get(("topic", t), (0, 0))[0]
    )
    free = [
        day
        for offset in range(7)
        if (day := (today + dt.timedelta(days=offset)).isoformat()) not in busy
    ]
    ideas = []
    for rotation in range(len(ANGLES)):
        for n, topic in enumerate(ordered):
            if len(ideas) >= min(3, len(free)):
                return ideas
            brief = f"{ANGLES[(n + rotation) % len(ANGLES)]} {topic}."
            if ranking.normalize(brief) in planned or ranking.excluded(
                brief, b["exclusions"]
            ):
                continue
            planned.add(ranking.normalize(brief))
            ideas.append(
                {
                    "topic": topic,
                    "brief": brief,
                    "date": free[len(ideas)],
                    "questions": signals[topic],
                }
            )
    return ideas


def route(method, brand, data):
    with core.database() as db:
        db.execute("BEGIN")
        b = core.read(db, brand)
        if method == "GET":
            return {"ideas": _ideas(db, b)}
        if method != "POST" or data.get("action") != "draft":
            raise ValueError("Choose an idea to draft.")
        day = dt.date.fromisoformat(core.clean(data, "date", True))
        if not 0 <= (day - dt.date.today()).days < 7:
            raise ValueError("Choose a date in the next seven days.")
        item = {
            "original_post": True,
            "platform": core.clean(data, "platform", True),
            "account": core.clean(data, "account"),
            "text": core.clean(data, "brief", True),
            "url": "",
        }
        if item["platform"] not in core.PLATFORMS or campaigns.manual(item):
            raise ValueError("Choose a supported platform for an original post.")
        core.check_account(b, item)
        if not item["account"] and len(campaigns.accounts(b, item["platform"])) > 1:
            raise ValueError("Choose an account for this post.")
        if len(item["text"]) > 500 or ranking.excluded(item["text"], b["exclusions"]):
            raise ValueError(
                "Use a brief of up to 500 characters within this brand’s exclusions."
            )
        model = adaptive.model(db, b)
        samples = model.examples(learning.references(db, b))
        topic = next(iter(ranking.matches(item["text"], b["keywords"])), "General")
        item.update(
            goal=campaigns.goal(b, item),
            topic=topic,
            guidance=model.guidance(),
            learning=learning.summary(samples),
        )
        edits = learning.select(samples, item)

        def available(conn):
            if conn.execute(
                """SELECT 1 FROM items WHERE brand=?
                AND json_extract(data,'$.original_post')=1 AND json_extract(data,'$.date')=?
                AND json_extract(data,'$.stage')!='Archived'""",
                (brand, day.isoformat()),
            ).fetchone():
                raise ValueError(
                    "There is already a post on this day. Choose another date."
                )

        available(db)
        profile = core.draft_profile(db, b)
    choices = ai.generate(
        profile, item, edits, "Original post", cloud_consent=data.get("cloud_consent")
    )
    if any(ranking.excluded(text, b["exclusions"]) for text in choices):
        raise ValueError("Drafts withheld due to a brand exclusion.")
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        if core.read(db, brand) != b or core.draft_profile(db, b) != profile:
            raise ValueError("Brand changed. Refresh first.")
        model.check_controls(db)
        available(db)
        row = core.add(db, b, item, source="Content plan")
        stored = core.read(db, brand, row["id"])
        stored.update(
            original_post=True,
            date=day.isoformat(),
            alternatives=choices,
            draft=choices[0],
            stage="Draft",
        )
        core.event(db, stored, "Draft")
        return core.store(db, b, stored)
