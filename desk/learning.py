"""Style references derived from active approvals, without persistent learned state."""

import json
import re
from statistics import median

import ranking

_CONTACT = re.compile(r"@|https?://|www\.|\d[\d ()+.-]{6,}\d", re.IGNORECASE)


def references(db, brand):
    """Fetch one recent approved form per item, excluding invalidated samples."""
    rows = db.execute(
        """
        SELECT i.data, h.example
        FROM history h
        JOIN items i ON i.brand=h.brand AND i.id=h.item
        WHERE h.brand=? AND h.action='Approved' AND h.example<>''
          AND COALESCE(json_extract(i.data,'$.original_post'),0)=0
        ORDER BY h.rowid DESC LIMIT 60
        """,
        (brand["id"],),
    )
    samples = {}
    for data, example in rows:
        item = json.loads(data)
        key = ranking.normalize(example)
        if (
            item["stage"] not in ("Approved", "Published")
            or item["draft"] != example
            or not key
            or _CONTACT.search(example)
            or ranking.excluded(item["text"], brand["exclusions"])
            or ranking.excluded(example, brand["exclusions"])
        ):
            continue
        # For identical wording, retain the strongest evidence of direct authorship.
        if key not in samples or _authorship(item) > _authorship(samples[key]):
            samples[key] = item
    return list(samples.values())


def edited(item):
    return bool(item["alternatives"]) and item["draft"] not in item["alternatives"]


def _authorship(item):
    if edited(item):
        return 2
    return 0 if item["alternatives"] else 1


def summary(samples):
    drafts = [s["draft"] for s in samples]
    return {
        "examples": len(samples),
        "edited": sum(edited(s) for s in samples),
        "median_words": round(median(len(d.split()) for d in drafts))
        if drafts
        else None,
        "question_percent": round(
            100 * sum(d.endswith(("?", "？", "؟")) for d in drafts) / len(drafts)
        )
        if drafts
        else None,
    }


def select(samples, current):
    """Prefer owner edits and handwritten replies in matching contexts."""

    def relevance(sample):
        return (
            edited(sample) or not sample["alternatives"],
            sample["platform"].casefold() == current["platform"].casefold(),
            bool(current["account"]) and sample["account"] == current["account"],
            current["topic"] != "General"
            and bool(ranking.matches(sample["text"], current["topic"])),
        )

    # Stable sort preserves newest-first approvals as a tiebreaker.
    top = sorted(samples, key=relevance, reverse=True)[:3]
    return [s["draft"] for s in top]
