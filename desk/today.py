"""Workspace review. Only this owner view combines brands. No network calls."""

import json
import time
from collections import Counter, defaultdict

import adaptive
import campaigns
import core
import listening
import ranking

FIELDS = (
    "id",
    "brand",
    "platform",
    "text",
    "author",
    "account",
    "draft",
    "alternatives",
    "stage",
    "lead",
    "topic",
    "url",
    "created",
    "source",
    "unknown_time",
    "reasons",
    "score",
    "adjustment",
    "feedback",
    "tags",
    "goal",
    "high_intent",
    "priority",
    "manual_only",
    "original_post",
    "date",
)


def queue(brand_id=None):
    with core.database() as db:
        db.execute("BEGIN")
        now = time.time()
        brands = core.brands(db)
        if brand_id:
            core.read(db, brand_id)
            brands = [b for b in brands if b["id"] == brand_id]
        handled = campaigns.handled(db)
        active = errors = hidden = 0
        matches = []
        for brand in brands:
            key = brand["id"]
            b = core.read(db, key)
            health = listening.health(db, key)
            active += health["active"]
            errors += health["errors"]
            brand["health"] = health
            brand["account_count"] = len(
                {x.strip() for x in b["accounts"].splitlines() if x.strip()}
            )
            model = adaptive.model(db, b)
            ranker = ranking.Ranker(b)
            for (raw,) in db.execute(
                """SELECT data FROM items WHERE brand=?
                AND json_extract(data,'$.stage') IN ('Draft','New')""",
                (key,),
            ):
                row = campaigns.enrich(b, json.loads(raw), ranker, model, now)
                if row["blocked"]:
                    continue
                if campaigns.identity(row) in handled:
                    hidden += 1
                    continue
                options = campaigns.accounts(b, row["platform"])
                if (
                    row["account"]
                    and row["account"] in b["accounts"].splitlines()
                    and row["account"] not in options
                ):
                    options.append(row["account"])
                matches.append(
                    {k: row.get(k) for k in FIELDS}
                    | {
                        "revision": row.get("revision", 0),
                        "brand_name": b["name"],
                        "accounts": options,
                        "default_goal": b.get("goal", "Sales"),
                        "goals": {
                            a: b["goals"][a] for a in options if a in b.get("goals", {})
                        },
                    }
                )
    # Present the best fit once, giving existing drafts priority for the same URL.
    matches.sort(
        key=lambda i: (
            i["stage"] != "Draft",
            not i["priority"],
            -i["score"],
            -i["created"],
            i["id"],
        )
    )
    seen = {}
    buckets = defaultdict(list)
    for i in matches:
        identity = campaigns.identity(i)
        if identity:
            if identity in seen:
                hidden += 1
                first = seen[identity]
                if i["brand"] != first["brand"]:
                    first.setdefault("other_matches", {}).setdefault(i["brand"], i)
                continue
            seen[identity] = i
        buckets[i["brand"]].append(i)

    # Interleave brands within each tier so one prolific source cannot bury the others.
    def tier(i):
        return 0 if i["stage"] == "Draft" else 1 if i["priority"] else 2

    ordered = []
    for group in buckets.values():
        counters = Counter()
        for row in group:
            level = tier(row)
            ordered.append(
                (
                    (
                        level,
                        counters[level],
                        -int(row["priority"]),
                        -row["score"],
                        -row["created"],
                    ),
                    row,
                )
            )
            counters[level] += 1
    items = [row for _, row in sorted(ordered, key=lambda pair: pair[0])]
    return {
        "items": items,
        "brands": brands,
        "duplicates": hidden,
        "listening": {"active": active, "errors": errors},
        "at": int(now),
    }


def route(method, brand, data):
    if method == "GET":
        return queue(brand)
    if method != "POST" or type(data.get("revision")) is not int:
        raise ValueError("Refresh before reviewing this conversation.")
    action = core.clean(data, "action", True)
    key = core.clean(data, "item", True)
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE")
        b, item = core.read(db, brand), core.read(db, brand, key)
        core.check_revision(item, data["revision"])
        update = {"revision": data["revision"]}
        if action == "undo":
            last = db.execute(
                "SELECT action,example FROM history WHERE brand=? AND item=? ORDER BY rowid DESC LIMIT 1",
                (brand, key),
            ).fetchone()
            if (
                item["stage"] != "Archived"
                or not last
                or last[0] not in ("Skipped", "Dismissed")
            ):
                raise ValueError("This skip can no longer be undone.")
            if last[0] == "Dismissed":
                adaptive.record(db, b, item, last[1] or "")
            update["stage"] = "Draft" if item["draft"] else "New"
        elif item["stage"] not in ("New", "Draft") or core.score(b, item)["blocked"]:
            raise ValueError("This conversation is no longer available for review.")
        elif action in ("skip", "irrelevant"):
            update["stage"] = "Archived"
            if action == "irrelevant":
                previous = adaptive.model(db, b).feedback.get(key, "")
                adaptive.record(db, b, item, "Irrelevant")
        elif (
            action == "lead"
            and item["lead"] == "Unqualified"
            and not item.get("original_post")
        ):
            update["lead"] = "Lead"
        elif action in ("approve", "save"):
            account = (
                core.clean(data, "account") if "account" in data else item["account"]
            )
            if not account and len(campaigns.accounts(b, item["platform"])) > 1:
                raise ValueError("Choose the account for this conversation.")
            if "draft" in data:
                update["draft"] = core.clean(data, "draft")
            has_text = update.get("draft", item["draft"])
            update.update(
                account=account,
                stage="Approved"
                if action == "approve"
                else "Draft"
                if has_text
                else "New",
            )
        else:
            raise ValueError("Choose a valid review action.")
        result = core.edit(db, b, key, update)
        if action in ("skip", "irrelevant"):
            core.event(
                db,
                result,
                "Skipped" if action == "skip" else "Dismissed",
                previous if action == "irrelevant" else "",
            )
        return {k: result[k] for k in ("id", "brand", "revision", "stage", "lead")}
