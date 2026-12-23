"""Opt-in public headline feeds. No arbitrary URLs, redirects or credentials."""

import json
import os
import re
from datetime import datetime
from email.utils import parsedate_to_datetime
from http.client import HTTPSConnection
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET


def sources(raw):
    result = []
    for line in dict.fromkeys(raw.splitlines()):
        line = line.strip()
        if not line:
            continue
        if re.fullmatch(r"youtube:UC[\w-]{22}", line, re.ASCII):
            result.append(
                (
                    "YouTube",
                    "www.youtube.com",
                    "/feeds/videos.xml?channel_id=" + line[8:],
                )
            )
        elif re.fullmatch(r"youtube-comments:[A-Za-z0-9_-]{11}", line):
            result.append(
                ("YouTube comments", "youtube.googleapis.com", line.split(":")[1])
            )
        elif re.fullmatch(r"substack:[a-z0-9][a-z0-9-]{0,61}", line):
            result.append(("Substack", line[9:] + ".substack.com", "/feed"))
        else:
            raise ValueError(
                "Use youtube:CHANNEL_ID, youtube-comments:VIDEO_ID or substack:publication per line"
            )
    if len(result) > 20:
        raise ValueError("Use at most 20 feeds per hourly scan")
    return result


def parse(platform, host, raw):
    if (
        len(raw) > 3000000
        or b"<!DOCTYPE" in raw.upper()
        or b"<!ENTITY" in raw.upper()
        or b"\0" in raw
    ):
        raise ValueError("Unsupported XML")
    root = ET.fromstring(raw)
    yt = platform == "YouTube"
    for entry in root.findall("{*}entry" if yt else "./channel/item")[:25]:
        try:
            if yt:
                video = entry.findtext("{*}videoId", "")
                if not re.fullmatch(r"[\w-]{11}", video, re.ASCII):
                    continue
                link = "https://www.youtube.com/watch?v=" + video
                when = datetime.fromisoformat(entry.findtext("{*}published", ""))
                author = entry.findtext("{*}author/{*}name", "")
            else:
                link = entry.findtext("link", "")
                if urlsplit(link).hostname != host or not link.startswith("https://"):
                    continue
                when = parsedate_to_datetime(entry.findtext("pubDate", ""))
                author = host
            yield {
                "platform": platform,
                "title": entry.findtext("{*}title", ""),
                "by": author,
                "url": link,
                "time": int(when.timestamp()),
            }
        except (ValueError, TypeError, OverflowError):
            continue


def comments(video):
    key = os.environ.get("REPLY_YOUTUBE_KEY")
    if (
        not key
        or video not in os.getenv("REPLY_YOUTUBE_VIDEOS", "").split(",")
        or not re.fullmatch("[a-zA-Z0-9_-]{11}", video)
    ):
        raise ValueError("This video is not enabled for public comment checks")
    conn = HTTPSConnection("youtube.googleapis.com", timeout=15)
    try:
        conn.request(
            "GET",
            "/youtube/v3/commentThreads?part=snippet&textFormat=plainText&maxResults=50&order=time&videoId="
            + video
            + "&fields=items(snippet(topLevelComment(id,snippet(textDisplay,publishedAt,likeCount))))",
            headers={"X-Goog-Api-Key": key},
        )
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"YouTube returned HTTP {response.status}")
        page = json.loads(response.read(2_000_000))
    finally:
        conn.close()
    results = []
    for entry in page.get("items", []):
        try:
            comment = entry["snippet"]["topLevelComment"]
            body = comment["snippet"]
            cid = comment["id"]
            if not re.fullmatch(r"[a-zA-Z0-9_.-]{1,160}", cid):
                continue
            results.append(
                {
                    "platform": "YouTube",
                    "source": "YouTube Data API",
                    "title": body["textDisplay"],
                    "time": int(
                        datetime.fromisoformat(body["publishedAt"]).timestamp()
                    ),
                    "url": f"https://www.youtube.com/watch?v={video}&lc={cid}",
                    "score": body.get("likeCount", 0),
                }
            )
        except (KeyError, ValueError, TypeError, OverflowError, OSError):
            continue
    return results


def read(source):
    platform, host, path = source
    if platform == "YouTube comments":
        return comments(path)
    conn = HTTPSConnection(host, timeout=10)
    try:
        conn.request("GET", path, headers={"User-Agent": "ReplyDesk/1.0 RSS reader"})
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Feed returned HTTP {response.status}")
        return list(parse(platform, host, response.read(3000001)))
    finally:
        conn.close()
