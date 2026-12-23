"""Deterministic, explainable triage. No stored profiles, history, or model calls."""

import math
import re
import unicodedata
from collections import defaultdict

DAY = 86400
# Cue lists are deliberately small. These express intent, not language detection.
_RECOMMEND = re.compile(
    r"\b(recommend(?:ation|ations|ed|s)?|looking for|suggest(?:ions?)?|alternativ[ae]s?|"
    r"busco|recomiend\w*|sugerencias|recommand\w*|je cherche|empfehl\w*|suche|"
    r"aanrad\w*|op zoek|consigli\w*|cerco|procuro|recomend\w*)\b"
)
_BUY = re.compile(
    r"\b(buy(?:ing)?|price|pricing|budget|pay(?:ing)?|worth|purchas(?:e|ing)|how much|"
    r"comprar|precio|presupuesto|cuanto cuesta|acheter|prix|combien|"
    r"kaufen|preis|wie viel|kosten|kopen|prijs|hoeveel|comprare|prezzo|quanto costa|preco|orcamento)\b"
)
_NEGATIVE = re.compile(
    r"\b(not (?:looking|interested|buying|going to buy)|(?:do not|don['’]t|never) (?:buy|need|want)|"
    r"no (?:quiero comprar|busco)|pas besoin|kein interesse|buy now|limited time offer|i recommend|we recommend)\b"
)
_COMPLAINT = re.compile(
    r"\b(expensive|broken|hate|slow|cancel\w*|frustrat\w*|issues?|unreliable|"
    r"car[oa]|lent[oa]|no funciona|cher|lent|ne marche pas|teuer|langsam|kaputt|duur|traag|costoso)\b"
)
_PROBLEM = re.compile(
    r"\b(struggl\w*|problem\w*|stuck|help|fail\w*|errors?|ayuda|erreur|aide|"
    r"fehler|hilfe|hulp|fout|aiuto|errore|ajuda|erro)\b"
)
_STOP = frozenset(
    [
        "that",
        "have",
        "with",
        "from",
        "this",
        "they",
        "your",
        "help",
        "would",
        "like",
        "there",
        "about",
        "where",
        "which",
        "what",
        "when",
        "does",
        "some",
        "anyone",
        "looking",
        "recommend",
        "need",
        "really",
        "want",
        "their",
        "been",
        "will",
        "para",
        "como",
        "avec",
        "dans",
        "pour",
        "vous",
        "quelle",
        "eine",
        "oder",
        "auch",
        "voor",
        "deze",
        "mijn",
        "sono",
        "questo",
    ]
)
_SPACELESS = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]")
_INVISIBLE = str.maketrans("", "", "\u200b\u200c\u200d\ufeff\u00ad")


def normalize(value):
    """Fold accents, width, invisible characters and repeated whitespace."""
    folded = unicodedata.normalize("NFKD", value.casefold().translate(_INVISIBLE))
    # Preserve vowel signs and other marks outside the Latin combining block.
    return " ".join(re.sub(r"[\u0300-\u036f]", "", folded).split())


def tokens(value):
    return [s.strip().casefold() for s in re.split("[,\n]", value) if s.strip()]


def _contains(text, phrase):
    # Literal comparisons only. Do not cache user-supplied terms in compiled regexes.
    if not phrase:
        return False
    if _SPACELESS.search(phrase):
        return phrase in text
    start = text.find(phrase)
    while start >= 0:
        end = start + len(phrase)
        if (not start or not text[start - 1].isalnum()) and (
            end == len(text) or not text[end].isalnum()
        ):
            return True
        start = text.find(phrase, start + 1)
    return False


def matches(text, terms):
    text = normalize(text)
    return [term for term in tokens(terms) if _contains(text, normalize(term))]


def excluded(text, terms):
    """Preserve conservative substring exclusions including inflections."""
    text = normalize(text)
    return any(s in text for raw in tokens(terms) if (s := normalize(raw)))


def _words(text):
    return set(re.findall(r"[^\W_]{4,}", text)) - _STOP


class Ranker:
    """Precompute the brand's lexical features once per request."""

    def __init__(self, brand):
        self.terms = {
            k: [(term, normalize(term)) for term in tokens(brand[k])]
            for k in ("keywords", "competitors", "creators", "exclusions")
        }
        self.facts = _words(normalize(brand["knowledge"] + " " + brand["products"]))
        self.audience = _words(normalize(brand["audience"]))

    def score(self, item, now):
        t = normalize(item["text"])
        keyword = next(
            (name for name, term in self.terms["keywords"] if _contains(t, term)), ""
        )
        rival = next(
            (name for name, term in self.terms["competitors"] if _contains(t, term)), ""
        )
        blocked = any(term and term in t for _, term in self.terms["exclusions"])
        author = normalize(item["author"]).lstrip("@")
        creator = bool(author) and any(
            author == handle.lstrip("@") for _, handle in self.terms["creators"]
        )
        words = _words(t)
        expertise = len(words & self.facts)
        audience = bool(words & self.audience)
        negated = bool(_NEGATIVE.search(t))
        question = "?" in t or "؟" in t or "how to" in t
        problem = bool(_PROBLEM.search(t))
        complaint = bool(rival and (_COMPLAINT.search(t) or problem))
        buying = not negated and bool(_BUY.search(t))
        recommendation = not negated and bool(_RECOMMEND.search(t))

        tags = [
            tag
            for tag, present in (
                ("Recommendation", recommendation),
                ("Buying intent", buying),
                ("Competitor complaint", complaint),
                ("Service issue", not rival and _COMPLAINT.search(t)),
                (
                    "Switching",
                    not negated
                    and re.search(
                        r"\b(?:switch(?:ing)? (?:from|to)|replace|moving (?:from|off)|migrat(?:e|ing) from)\b",
                        t,
                    ),
                ),
                (
                    "Comparison",
                    not negated
                    and re.search(r"\b(?:vs|versus|compare|better than)\b", t),
                ),
                ("Problem", problem),
                ("Content question", question),
                ("Expertise", expertise),
            )
            if present
        ]
        age = max(0, now - item["created"]) / 3600
        relevant = bool(keyword or rival or expertise >= 2)
        intent = 0
        cue = ""
        if buying or complaint:
            intent, cue = 25, "Buying signal" if buying else "Competitor complaint"
        elif recommendation:
            intent, cue = 18, "Recommendation request"
        elif question and rival and ("Comparison" in tags or "Switching" in tags):
            intent, cue = 18, "Evaluating a competitor"
        elif problem:
            intent, cue = 8, "Problem reported"
        parts = {
            "relevance": 30 if keyword or rival else min(20, 10 * expertise),
            "intent": intent if relevant else min(8, intent),
            "freshness": 0 if item.get("unknown_time") else round(15 / (1 + age / 24)),
            "visibility": min(10, int(math.log2(item["reach"] + 1))),
            "audience": 10 if audience or creator else 0,
            "value": 10
            if expertise
            else 5
            if question or problem or recommendation
            else 0,
        }
        reasons = []
        if keyword:
            reasons.append("Matched a tracked keyword")
        if rival:
            reasons.append("Mentions a competitor")
        if intent:
            reasons.append(cue)
        if creator or audience:
            reasons.append("Target creator" if creator else "Audience overlap")
        if expertise:
            reasons.append("Relevant product or FAQ terms")
        if item.get("unknown_time"):
            reasons.append("Publish time unavailable")
        elif age > 48:
            reasons.append("Older than 48 hours")
        if blocked:
            reasons = ["Matched a brand exclusion"]
            parts = dict.fromkeys(parts, 0)
        return {
            "score": sum(parts.values()),
            "factors": parts,
            "tags": tags or ["Discussion"],
            "topic": keyword or rival or "General",
            "blocked": blocked,
            "reasons": reasons,
            "high_intent": relevant
            and not blocked
            and not item.get("unknown_time")
            and not negated
            and intent >= 18
            and age <= 48
            and item["created"] <= now,
        }


def trends(items, now):
    """Compare two complete rolling windows within this snapshot only."""
    buckets = defaultdict(lambda: (set(), set()))
    for i in items:
        age = now - i["created"]
        if (
            i.get("unknown_time")
            or i["blocked"]
            or i["topic"] == "General"
            or not 0 <= age < DAY * 2
        ):
            continue
        buckets[i["topic"]][int(age // DAY)].add(normalize(i["text"]))
    rising = [
        {"topic": topic, "current": len(cur), "previous": len(prev)}
        for topic, (cur, prev) in buckets.items()
        if len(cur) >= max(3, len(prev) * 2)
    ]
    rising.sort(key=lambda t: (-t["current"], t["topic"]))
    topics = {t["topic"] for t in rising}
    for i in items:
        if (
            not i.get("unknown_time")
            and not i["blocked"]
            and i["topic"] in topics
            and 0 <= now - i["created"] < DAY
        ):
            i["tags"].append("Trending")
            i["reasons"].append("Topic rising in this brand’s inbox")
    return rising
