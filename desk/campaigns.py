"""Per-account goals, draft eligibility and discussion identity. No outbound calls."""

import json
import re
from urllib.parse import parse_qsl, urlsplit

import ranking

GOALS = {
    "Sales": "Answer the question first. Mention a relevant offer only if explicitly asked and supported by facts. Never push a sale.",
    "Audience": "Build trust by teaching one practical detail or offering a useful perspective. Do not pitch or invite a direct message.",
    "Support": "Acknowledge the issue and suggest a safe troubleshooting step. Never promise a fix, ask for private information or promote a product.",
}


def settings(b, data):
    default = data.get("goal", "Sales")
    goals = data.get("goals", {})
    if (
        not isinstance(default, str)
        or default not in GOALS
        or not isinstance(goals, dict)
    ):
        raise ValueError("Choose an engagement goal.")
    labels = set(map(str.strip, b["accounts"].splitlines()))
    overrides = {}
    for key, goal in goals.items():
        if not isinstance(goal, str) or goal not in GOALS:
            raise ValueError("Choose a goal for each account.")
        if key and key in labels:
            overrides[key] = goal
    return {"goal": default, "goals": overrides}


def accounts(b, platform):
    import core

    return list(
        dict.fromkeys(
            label
            for row in b["accounts"].splitlines()
            if (label := row.strip()) and core.account_platform(label) == platform
        )
    )


def goal(b, item):
    account = item["account"]
    if not account:
        labels = accounts(b, item["platform"])
        if len(labels) == 1:
            account = labels[0]
    return b.get("goals", {}).get(account, b.get("goal", "Sales"))


def manual(item):
    return re.sub(r"[^a-z]", "", item["platform"].lower()) in (
        "hackernews",
        "hn",
        "newsycombinatorcom",
        "stackoverflow",
    ) or (urlsplit(item["url"]).hostname or "").removeprefix("www.") in (
        "news.ycombinator.com",
        "stackoverflow.com",
    )


def enrich(b, item, ranker, model, now):
    row = item | ranker.score(item, now)
    row.update(model.adjust(row))
    if item.get("original_post"):
        row.update(
            high_intent=False,
            tags=["Original post"],
            reasons=["Planned original post"],
            adjustment=0,
            score=0,
            factors={},
            priority=False,
            manual_only=manual(item),
            goal=goal(b, row),
        )
        return row
    tags = row["tags"]
    target = goal(b, row)
    fresh = not row.get("unknown_time") and 0 <= now - row["created"] <= 2 * ranking.DAY
    relevant = row["factors"]["relevance"] >= 20 or "Target creator" in row["reasons"]
    priority = row["high_intent"]
    if target == "Support":
        priority = relevant and bool(
            {"Problem", "Content question", "Service issue"} & set(tags)
        )
    elif target == "Audience":
        priority = relevant and (
            "Target creator" in row["reasons"] or row["factors"]["value"] > 0
        )
    priority = (
        priority and fresh and not row["blocked"] and row["feedback"] != "Irrelevant"
    )
    return row | {
        "goal": target,
        "priority": bool(priority),
        "manual_only": manual(item),
    }


def identity(item):
    """Match permalinks without conflating distinct videos, comments or replies."""
    if item.get("original_post"):
        return None
    if not item["url"]:
        text = ranking.normalize(item["text"])
        if len(text) >= 80 and item["author"]:
            return ("text", item["platform"], ranking.normalize(item["author"]), text)
        return None
    u = urlsplit(item["url"])
    host = (u.hostname or "").removeprefix("www.").removeprefix("mobile.")
    path = u.path.rstrip("/")
    params = sorted(
        (k, v)
        for k, v in parse_qsl(u.query, keep_blank_values=True)
        if not k.lower().startswith("utm_")
        and k.lower() not in ("fbclid", "gclid", "ref_src")
    )
    if host in ("x.com", "twitter.com") and (
        match := re.fullmatch(r"/[^/]+/status/([0-9]+)(?:/(?:photo|video)/\d+)?", path)
    ):
        return ("x", match[1])
    if host in ("reddit.com", "old.reddit.com") and (
        match := re.fullmatch(
            r"/(?:r/[^/]+/)?comments/([a-z0-9]+)(?:/[^/]+)?(?:/([a-z0-9]+))?",
            path,
            re.IGNORECASE,
        )
    ):
        return ("reddit", match[1].lower(), match[2] or dict(params).get("comment"))
    if host == "stackoverflow.com" and (
        match := re.fullmatch(r"/(?:questions|q)/(\d+)(?:/[^/]+)?", path)
    ):
        return ("stackoverflow", match[1], u.fragment)
    if host in ("youtube.com", "m.youtube.com", "youtu.be"):
        query = dict(params)
        video = (
            query.get("v")
            if path == "/watch"
            else path.lstrip("/")
            if host == "youtu.be"
            else ""
        )
        if video:
            return ("youtube", video, query.get("lc"))
    if not path and not params:
        return None
    return ("url", host, path, tuple(params), u.fragment)


def handled(db):
    result = set()
    for (raw,) in db.execute(
        """SELECT data FROM items WHERE json_extract(data,'$.stage') IN ('Approved','Published')"""
    ):
        if key := identity(json.loads(raw)):
            result.add(key)
    return result
