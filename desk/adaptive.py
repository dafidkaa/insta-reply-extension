"""Recompute bounded ranking signals and writing preferences for one brand."""

import json
import time
from collections import Counter, defaultdict

import learning
import ranking

MINIMUM = 3
MAX_ITEMS = 240
WINDOW = 90 * ranking.DAY
HALF_LIFE = 30 * ranking.DAY
LIMITS = {"topic": 7, "platform": 3}
STYLE = {
    "Too generic": "Give a concrete next step specific to this question, using only supported facts.",
    "Too promotional": "Keep the advice neutral. Omit promotions and calls to action.",
    "Wrong voice": "Match the tone of approved examples. Use plain language if none fit.",
    "Too long": "Use at most two short sentences without a preamble.",
}
REASONS = ("Useful", "Irrelevant", *STYLE)
PREFIX = "Feedback / "
EXPLANATION = "Learned from reviews "


def _settings(db, brand):
    # Keep snapshots read-only on older workspaces. Only a control change
    # needs a settings table. Feedback is an existing, scoped history event.
    if db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='adaptive_settings'"
    ).fetchone():
        row = db.execute(
            "SELECT paused,cutoff,prior FROM adaptive_settings WHERE brand=?", (brand,)
        ).fetchone()
        if row:
            return row
    return 0, 0, None


def _control(db, brand, action):
    paused, cutoff, prior = _settings(db, brand)
    if action in ("pause", "resume"):
        paused = int(action == "pause")
    elif action == "reset":
        # An event boundary also works when several reviews share a timestamp.
        newest = db.execute(
            "SELECT MAX(rowid) FROM history WHERE brand=? AND (action='Approved' OR action LIKE ?)",
            (brand, PREFIX + "%"),
        ).fetchone()[0]
        if newest and newest > cutoff:
            cutoff, prior = newest, cutoff
    elif action == "restore" and prior is not None:
        cutoff, prior = prior, None
    else:
        raise ValueError("Check the learning action or refresh this brand.")
    db.execute("""CREATE TABLE IF NOT EXISTS adaptive_settings(
        brand TEXT PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
        paused INTEGER NOT NULL, cutoff INTEGER NOT NULL, prior INTEGER
    )""")
    db.execute(
        """INSERT INTO adaptive_settings VALUES(?,?,?,?)
           ON CONFLICT(brand) DO UPDATE SET paused=excluded.paused,
               cutoff=excluded.cutoff, prior=excluded.prior""",
        (brand, paused, cutoff, prior),
    )


def record(db, b, item, reason):
    """Record an explicit, allowlisted assessment inside the caller's transaction."""
    import core

    if reason not in (*REASONS, ""):
        raise ValueError("Choose a feedback reason, or clear the current one.")
    if isinstance(item, dict):
        if item["brand"] != b["id"]:
            raise ValueError("Record unavailable")
        item = item["id"]
    if not isinstance(item, str) or not item:
        raise ValueError("Check item")
    current = core.read(db, b["id"], item)
    if current.get("original_post"):
        raise ValueError("Rate a conversation instead of a planned post.")
    previous = db.execute(
        """SELECT action FROM history WHERE brand=? AND item=? AND rowid>?
           AND action LIKE ? ORDER BY rowid DESC LIMIT 1""",
        (b["id"], item, _settings(db, b["id"])[1], PREFIX + "%"),
    ).fetchone()
    label = PREFIX + (reason or "Cleared")
    if (previous and previous[0] == label) or (not previous and not reason):
        return
    core.event(db, current, label)


def _outcome(item):
    """Count a result once, irrespective of volume or revenue."""
    if item["stage"] != "Published":
        return 0
    totals = item | item.get("imported", {})
    if totals["conversions"] > 0 or item["lead"] == "Won":
        return 1
    if totals["responses"] > 0:
        return 0.8
    return 0


def _features(item):
    import core

    if item.get("topic") and item["topic"] != "General":
        yield "topic", item["topic"]
    if item.get("platform") in core.PLATFORMS and item["platform"] != "Other":
        yield "platform", item["platform"]


class Model:
    """One reusable set of scores per brand and read transaction. No global cache."""

    def __init__(self, db, b):
        self.brand = b["id"]
        paused, cutoff, prior = _settings(db, self.brand)
        self.settings = (paused, cutoff, prior)
        self.paused = bool(paused)
        self.can_restore = prior is not None
        self.samples = self.approvals = self.outcomes = 0
        self.counts = Counter(dict.fromkeys(REASONS, 0))
        self.weights = {}
        now = int(time.time())
        events = db.execute(
            """SELECT item,action,at,rowid FROM history WHERE brand=? AND rowid>?
               AND NOT EXISTS (SELECT 1 FROM items i WHERE i.brand=history.brand
                 AND i.id=history.item AND json_extract(i.data,'$.original_post')=1)
               AND (action='Approved' OR action LIKE ?) ORDER BY rowid DESC""",
            (self.brand, cutoff, PREFIX + "%"),
        )
        ratings, approvals, recent = {}, {}, set()
        for key, action, at, seq in events:
            if action == "Approved":
                approvals.setdefault(key, (seq, at))
            else:
                ratings.setdefault(key, (seq, at, action.removeprefix(PREFIX)))
            if len(recent) < MAX_ITEMS and 0 <= now - at <= WINDOW:
                recent.add(key)
        self.feedback = {k: v[2] for k, v in ratings.items() if v[2] in REASONS}
        # Corrected and reapproved replies can become examples again. A poor
        # writing assessment never counts as a rejection of the topic.
        self.approved = {
            k
            for k, (seq, _) in approvals.items()
            if self.feedback.get(k) != "Irrelevant"
            and (self.feedback.get(k) not in STYLE or ratings[k][0] < seq)
        }
        if not recent:
            return
        ranker = ranking.Ranker(b)
        votes = defaultdict(list)
        placeholders = ",".join("?" for _ in recent)
        rows = db.execute(
            f"SELECT data FROM items WHERE brand=? AND id IN ({placeholders})",
            (self.brand, *recent),
        )
        for (raw,) in rows:
            item = json.loads(raw)
            info = ranker.score(item, now)
            if info["blocked"] or ranking.excluded(item["draft"], b["exclusions"]):
                continue
            key = item["id"]
            _, rated_at, reason = ratings.get(key, (0, 0, ""))
            _, approved_at = approvals.get(key, (0, 0))
            if reason not in REASONS or not 0 <= now - rated_at <= WINDOW:
                reason = ""
            if reason:
                self.counts[reason] += 1
            approved = (
                key in approvals
                and item["stage"] in ("Approved", "Published")
                and 0 <= now - approved_at <= WINDOW
            )
            # One relevance vote per conversation. Direct relevance judgments
            # override inferred ones. Imported totals supersede manual metrics.
            if approved:
                self.approvals += 1
                result = _outcome(item)
                self.outcomes += int(bool(result))
            if reason in ("Useful", "Irrelevant"):
                signal, at = (1 if reason == "Useful" else -1), rated_at
            elif approved:
                signal = result or (0.65 if learning.edited(item) else 0.45)
                at = approved_at
            else:
                continue
            self.samples += 1
            decay = 0.5 ** ((now - at) / HALF_LIFE)
            for key_pair in _features(item | info):
                votes[key_pair].append((signal, decay))
        if self.paused:
            return
        for feature, values in votes.items():
            if len(values) < MINIMUM:
                continue
            evidence = sum(signal * age for signal, age in values)
            effective = sum(age for _, age in values)
            # Three neutral prior observations shrink small or aging samples.
            points = round(LIMITS[feature[0]] * evidence / (MINIMUM + effective))
            if points:
                self.weights[feature] = (points, len(values))

    def check_controls(self, db):
        if self.settings != _settings(db, self.brand):
            raise ValueError(
                "Learning settings changed while drafting. Refresh and try again."
            )

    def examples(self, samples):
        if self.paused:
            return []
        return [
            s
            for s in samples
            if s.get("brand") == self.brand and s["id"] in self.approved
        ]

    def guidance(self):
        if self.paused:
            return ""
        # Only static, vetted sentences can enter the prompt from this module.
        reviewed = self.counts["Useful"] + sum(self.counts[x] for x in STYLE)
        choices = [
            label
            for label in STYLE
            if self.counts[label] >= MINIMUM and self.counts[label] >= 0.2 * reviewed
        ]
        choices.sort(key=lambda label: -self.counts[label])
        return " ".join(STYLE[label] for label in choices[:2])

    def adjust(self, scored):
        if scored.get("brand", self.brand) != self.brand:
            raise ValueError("Record unavailable")
        base = scored["score"] - scored.get("adjustment", 0)
        reasons = [
            r for r in scored.get("reasons", []) if not r.startswith(EXPLANATION)
        ]
        factors = dict(scored.get("factors", {}))
        factors.pop("learned", None)
        matches = {k: self.weights[k] for k in _features(scored) if k in self.weights}
        shift = sum(value[0] for value in matches.values())
        score = 0 if scored["blocked"] else max(0, min(100, base + shift))
        delta = 0 if scored["blocked"] else score - base
        if delta:
            factors["learned"] = delta
            evidence = ", ".join(
                f"{kind} {points:+d} from {n}"
                for (kind, _), (points, n) in matches.items()
            )
            reasons.append(f"{EXPLANATION}{delta:+d} ({evidence})")
        return {
            "score": score,
            "adjustment": delta,
            "factors": factors,
            "reasons": reasons,
            "feedback": self.feedback.get(scored.get("id"), ""),
        }

    def summary(self):
        return {
            "paused": self.paused,
            "can_restore": self.can_restore,
            "samples": self.samples,
            "approvals": self.approvals,
            "outcomes": self.outcomes,
            "minimum": MINIMUM,
            "limit": sum(LIMITS.values()),
            "counts": dict(self.counts),
            "weights": [
                {"kind": kind, "name": label, "points": value, "samples": n}
                for (kind, label), (value, n) in sorted(
                    self.weights.items(), key=lambda pair: (-abs(pair[1][0]), pair[0])
                )
            ],
            "guidance": self.guidance(),
            "reasons": list(REASONS),
        }


def model(db, b):
    return Model(db, b)


def route(method, brand_id, d):
    import core

    if method not in ("GET", "POST"):
        raise ValueError("Unsupported learning action")
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE" if method == "POST" else "BEGIN")
        b = core.read(db, brand_id)
        if method == "POST":
            action = core.clean(d, "action", True)
            if action == "feedback":
                item = core.read(db, brand_id, core.clean(d, "item", True))
                if type(d.get("revision")) is not int:
                    raise ValueError("Refresh before reviewing this conversation.")
                core.check_revision(item, d["revision"])
                record(db, b, item, d.get("reason"))
            else:
                _control(db, brand_id, action)
        return model(db, b).summary()
