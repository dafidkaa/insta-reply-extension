"""Fixed Scrapier REST queries and import of previously obtained public results."""

import json
import os
import re
import time
from datetime import datetime
from http.client import HTTPException, HTTPSConnection
from threading import BoundedSemaphore
from urllib.parse import urlsplit

# Platform, collection key, credits per single page, fixed request options.
CATALOG = {
    "twitter-post-search": ("X", "results", 10, {"search_type": "latest"}),
    "reddit-post-search": (
        "Reddit",
        "posts",
        10,
        {"sort_by": "new", "time_filter": "week", "include_body": "false"},
    ),
    "linkedin-post-search": (
        "LinkedIn",
        "posts",
        10,
        {"sort_by": "latest", "date_posted": "past-week", "include_comments": "false"},
    ),
    "youtube-comments-scraper": ("YouTube", "comments", 10, {"sort_by": "newest"}),
    "youtube-search-full": (
        "YouTube",
        "items",
        20,
        {
            "sort_by": "upload_date",
            "upload_date": "week",
            "max_results_shorts": 0,
            "max_results_streams": 0,
            "download_subtitles": "false",
            "fetch_metadata": "false",
            "fetch_channel_stats": "false",
            "fetch_shorts_stats": "false",
        },
    ),
}
VIDEO = re.compile(r"[A-Za-z0-9_-]{11}")
SLOT = BoundedSemaphore(1)


def allowed():
    # A key alone must never enable any requests.
    enabled = set(os.getenv("REPLY_SCRAPIER_SOURCES", "").split(","))
    return (
        sorted(enabled & CATALOG.keys())
        if limit() and os.environ.get("REPLY_SCRAPIER_KEY")
        else []
    )


def limit():
    raw = os.getenv("REPLY_SCRAPIER_DAILY", "")
    return int(raw) if re.fullmatch(r"[1-9][0-9]{0,5}", raw) else 0


def parameters(slug, term):
    if (
        slug not in CATALOG
        or not isinstance(term, str)
        or not 1 <= len(term.strip()) <= 180
    ):
        raise ValueError("Choose a supported source and one public topic")
    term = term.strip()
    if slug == "youtube-comments-scraper":
        if not VIDEO.fullmatch(term):
            raise ValueError("Enter one 11-character public video ID")
        return {"urls": term, **CATALOG[slug][3]}
    if re.search(r"[@:\r\n\x00]", term):
        raise ValueError("Use one topic, without handles, operators or links")
    return {"queries": term, **CATALOG[slug][3]}


def field(raw, key):
    s = raw.get(key)
    return s.strip() if isinstance(s, str) else ""


def row(slug, r, video=""):
    """Keep only public text, a permalink, published time and visibility signal."""
    if not isinstance(r, dict):
        return None
    date = ""
    reach = 0
    if slug == "twitter-post-search":
        key = field(r, "id")
        if not re.fullmatch(r"[0-9]{1,22}", key):
            return None
        text = field(r, "text")
        link = "https://x.com/i/status/" + key
    elif slug == "reddit-post-search":
        if r.get("nsfw") or r.get("archived") or r.get("spoiler"):
            return None
        text = field(r, "title")
        date = field(r, "created_time")
        key = field(r, "post_id")
        if not re.fullmatch(r"[a-z0-9]{3,15}", key):
            return None
        link = "https://www.reddit.com/comments/" + key + "/"
        reach = r.get("score")
    elif slug == "linkedin-post-search":
        text = field(r, "description")
        date = field(r, "datePublished")
        parts = urlsplit(field(r, "url"))
        if (
            parts.scheme != "https"
            or parts.netloc not in ("linkedin.com", "www.linkedin.com")
            or not re.fullmatch(
                r"/(?:posts|feed/update)/[a-zA-Z0-9_.:%-]+/?", parts.path
            )
        ):
            return None
        link = "https://www.linkedin.com" + parts.path.rstrip("/")
        reach = r.get("likeCount")
    elif slug == "youtube-comments-scraper":
        video = field(r, "video_id") or video
        key = field(r, "cid") or field(r, "comment_id")
        if not VIDEO.fullmatch(video) or not re.fullmatch(
            r"[a-zA-Z0-9_.-]{1,160}", key
        ):
            return None
        text = field(r, "comment")
        link = f"https://www.youtube.com/watch?v={video}&lc={key}"
        reach = r.get("like_count", r.get("vote_count"))
    else:
        video = field(r, "id") or field(r, "video_id")
        if not VIDEO.fullmatch(video):
            return None
        text = field(r, "title")
        date = field(r, "date") or field(r, "published_at")
        link = "https://www.youtube.com/watch?v=" + video
        reach = r.get("viewCount", r.get("view_count"))
    if not text or len(text) > 16000 or "\x00" in text:
        return None
    when = None
    if slug == "twitter-post-search" and len(key) in (18, 19):
        # The public X Snowflake format embeds milliseconds above 22 low bits.
        decoded = ((int(key) >> 22) + 1288834974657) // 1000
        if decoded <= time.time():
            when = decoded
    if date:
        try:
            stamp = int(datetime.fromisoformat(date).timestamp())
            if 0 < stamp <= time.time():
                when = stamp
        except (ValueError, OverflowError, OSError):
            pass
    return {
        "platform": CATALOG[slug][0],
        "text": text,
        "url": link,
        "time": when,
        "reach": reach if type(reach) is int and 0 <= reach <= 10**12 else 0,
    }


def parse(slug, raw):
    if slug not in CATALOG or not isinstance(raw, dict) or raw.get("success") is False:
        raise ValueError("Choose a valid Scrapier response")
    if (
        raw.get("result_format") == "fragments"
        or raw.get("truncated")
        or raw.get("omitted_rows")
    ):
        raise ValueError("Incomplete export. Supply one complete JSON page.")
    data = raw.get("data", raw)
    if isinstance(raw.get("results"), dict):
        data = raw["results"]
    items = data.get(CATALOG[slug][1]) if isinstance(data, dict) else None
    if not isinstance(items, list) or len(items) > 500:
        raise ValueError("Expected one matching page of up to 500 records")
    rows = []
    for entry in items:
        try:
            normalized = row(slug, entry, field(data, "video_id"))
        except (ValueError, UnicodeError):
            continue
        if normalized:
            rows.append(normalized)
    return (
        rows,
        len(items) - len(rows),
        bool(data.get("next_cursor") or raw.get("next_cursor") or raw.get("has_more")),
    )


def price_check(slug):
    conn = HTTPSConnection("api.scrapier.io", timeout=15)
    try:
        conn.request("GET", "/api/v2/endpoints")
        r = conn.getresponse()
        if r.status == 200:
            catalog = json.loads(r.read(8_000_000))
            prices = [
                a.get("cost_credit")
                for group in catalog["endpoints"]
                for a in group["apis"]
                if a.get("endpoint") == "/" + slug + "/"
            ]
            if prices == [CATALOG[slug][2]]:
                return
    except (HTTPException, OSError, KeyError, AttributeError, TypeError, ValueError):
        pass
    finally:
        conn.close()
    raise RuntimeError("Could not verify the advertised price. No search sent.")


def fetch(slug, term):
    if slug not in allowed():
        raise ValueError("Source disabled")
    params = parameters(slug, term)
    key = os.environ["REPLY_SCRAPIER_KEY"]
    # One page only. Retry explicit throttle/capacity rejections, never a lost response.
    for attempt in range(3):
        conn = HTTPSConnection("api.scrapier.io", timeout=210)
        try:
            conn.request(
                "POST",
                "/api/v2/" + slug + "/",
                json.dumps(params).encode(),
                {"Content-Type": "application/json", "X-API-Key": key},
            )
            response = conn.getresponse()
            status = response.status
            raw = response.read(5_000_001)
            if status == 200:
                if len(raw) > 5_000_000:
                    raise RuntimeError(
                        "Response too large. Check the provider before retrying."
                    )
                data = json.loads(raw)
                if data.get("success") is True:
                    return data
                raise RuntimeError("Provider did not confirm success")
            if status in (429, 503, 500, 502, 504) and attempt < 2:
                retry = response.getheader("Retry-After")
                delay = int(retry) if retry and retry.isdigit() else 2 ** (attempt + 1)
                if delay <= 30 and (not retry or retry.isdigit()):
                    time.sleep(delay)
                    continue
            raise RuntimeError(
                f"Scrapier returned HTTP {status}. Check the provider before retrying."
            )
        finally:
            conn.close()
    raise RuntimeError("Source unavailable")
