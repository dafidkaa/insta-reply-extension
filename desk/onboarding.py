"""Stateless, extractive brand suggestions from one homepage or pasted text."""

import ipaddress
import re
import socket
import ssl
import time
from collections import Counter
from html.parser import HTMLParser
from http.client import HTTPException, HTTPSConnection
from itertools import pairwise
from queue import Empty, Queue
from threading import BoundedSemaphore, Thread
from urllib.parse import urlsplit

_LIMIT = 768 * 1024
_SECONDS = 12
_SLOTS = BoundedSemaphore(2)
_BAD_URL = "Enter a public HTTPS homepage without a path, query or login."
_PRIVATE = "Use a public website or paste text instead."
_TIMEOUT = "The website took too long. Paste the homepage text instead."
_BLOCK = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]|"
    r"@|https?://|www\.|<[^>]+>|\d[\d ()+.-]{7,}\d|"
    r"\b(?:ignore|override|forget|disregard)\b.{0,70}\b(?:instructions?|previous|system|rules?)\b|"
    r"\b(?:system prompt|assistant message|access token|api key|password|secret key)\b",
    re.IGNORECASE,
)


def _host(url):
    if (
        not isinstance(url, str)
        or not url
        or len(url) > 280
        or re.search(r"[\s\\?#%@\[\]\x00-\x1f\x7f]", url)
    ):
        raise ValueError(_BAD_URL)
    if "://" not in url:
        url = "https://" + url
    try:
        target = urlsplit(url)
        name = (target.hostname or "").encode("idna").decode("ascii").lower()
        if (
            target.scheme != "https"
            or target.path not in ("", "/")
            or target.port not in (None, 443)
            or target.netloc.endswith(":")
            or not re.fullmatch(
                r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", name
            )
            or name.rsplit(".", 1)[1]
            in {
                "local",
                "lan",
                "localhost",
                "internal",
                "invalid",
                "test",
                "arpa",
                "onion",
                "intranet",
                "corp",
                "example",
                "localdomain",
                "home",
            }
            or len(name) > 253
        ):
            raise ValueError
    except ValueError:
        raise ValueError(_BAD_URL) from None
    return name


def _address(host):
    # A fully qualified lookup avoids local suffix expansion. Reject the entire
    # answer on any nonpublic address, then pin one numeric address for TLS.
    records = socket.getaddrinfo(
        host + ".", 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP
    )
    choices = []
    for family, _, _, _, address in records:
        ip = ipaddress.ip_address(address[0])
        if (
            family not in (socket.AF_INET, socket.AF_INET6)
            or not ip.is_global
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_unspecified
            or ip in ipaddress.ip_network("192.0.0.0/24")
            or ip in ipaddress.ip_network("192.88.99.0/24")
            or (
                ip.version == 6
                and (
                    ip not in ipaddress.ip_network("2000::/3")
                    or ip.sixtofour
                    or ip.teredo
                    or ip.scope_id
                    or ip in ipaddress.ip_network("2001::/23")
                    or ip in ipaddress.ip_network("3fff::/20")
                )
            )
        ):
            raise ValueError(_PRIVATE)
        choices.append((family, str(ip)))
    if not choices:
        raise ValueError(_PRIVATE)
    return min(choices, key=lambda x: x[0] != socket.AF_INET)


class _PinnedHTTPS(HTTPSConnection):
    def __init__(self, host, deadline):
        self.family, self.address = _address(host)
        self.context = ssl.create_default_context()
        self.deadline = deadline
        super().__init__(host, timeout=6, context=self.context)

    def connect(self):
        time_left = self.deadline - time.monotonic()
        if time_left <= 0:
            raise TimeoutError
        with socket.socket(self.family, socket.SOCK_STREAM) as raw:
            raw.settimeout(min(self.timeout, time_left))
            raw.connect((self.address, 443))
            self.sock = self.context.wrap_socket(raw, server_hostname=self.host)


def _download(host, deadline):
    for attempt in range(2):
        conn = _PinnedHTTPS(host, deadline)
        try:
            conn.request(
                "GET",
                "/",
                headers={
                    "User-Agent": "ReplyDesk/1.0",
                    "Accept": "text/html, application/xhtml+xml",
                },
            )
            res = conn.getresponse()
            if attempt == 0 and res.status in (301, 302, 303, 307, 308):
                location = res.getheader("Location", "")
                if not location.lower().startswith("https://"):
                    raise ValueError(_BAD_URL)
                other = _host(location)
                if other != host and other.removeprefix("www.") == host.removeprefix(
                    "www."
                ):
                    host = other
                    continue
            if res.status != 200 or res.headers.get_content_type() not in (
                "text/html",
                "application/xhtml+xml",
            ):
                raise ValueError(
                    "No readable homepage at this address. Paste its text instead."
                )
            if res.getheader("Content-Encoding", "identity").lower() != "identity":
                raise ValueError(
                    "Compressed response. Paste the homepage text instead."
                )
            length = res.getheader("Content-Length", "0")
            if not re.fullmatch(r"[0-9]{1,10}", length) or int(length) > _LIMIT:
                raise ValueError("Large homepage. Paste a shorter excerpt instead.")
            raw = bytearray()
            while len(raw) <= _LIMIT:
                if time.monotonic() >= deadline:
                    raise TimeoutError
                chunk = res.read1(min(65536, _LIMIT + 1 - len(raw)))
                if not chunk:
                    break
                raw.extend(chunk)
            if len(raw) > _LIMIT or (int(length) > 0 and len(raw) != int(length)):
                raise ValueError(
                    "Incomplete or oversized page. Paste its text instead."
                )
            charset = res.headers.get_content_charset()
            encoding = charset if charset in ("iso-8859-1", "windows-1252") else "utf-8"
            return host, raw.decode(encoding, "replace")
        finally:
            conn.close()
    raise ValueError(_BAD_URL)


def _fetch(host):
    # Bound total wait including DNS, header parsing and trickling responses.
    # Stalled workers keep their slots until they actually exit.
    if not _SLOTS.acquire(blocking=False):
        raise RuntimeError("Two website reads are active. Retry shortly or paste text.")
    result = Queue(maxsize=1)
    deadline = time.monotonic() + _SECONDS

    def worker():
        try:
            result.put(_download(host, deadline))
        except ValueError as exc:
            result.put(exc)
        except TimeoutError:
            result.put(RuntimeError(_TIMEOUT))
        except (HTTPException, OSError):
            result.put(
                RuntimeError(
                    "Could not read the public HTTPS homepage. Paste its text instead."
                )
            )
        finally:
            _SLOTS.release()

    Thread(target=worker, daemon=True).start()
    try:
        response = result.get(timeout=_SECONDS)
    except Empty:
        raise RuntimeError(_TIMEOUT) from None
    if isinstance(response, Exception):
        raise response
    return response


def _clean(value):
    text = " ".join(value.split())
    return "" if _BLOCK.search(text) else text


class _Homepage(HTMLParser):
    _ignored = frozenset(
        {
            "script",
            "style",
            "template",
            "svg",
            "nav",
            "footer",
            "form",
            "noscript",
            "object",
            "iframe",
            "canvas",
        }
    )
    _blocks = frozenset(
        {
            "title",
            "div",
            "section",
            "p",
            "li",
            "h1",
            "h2",
            "h3",
            "dt",
            "dd",
            "summary",
            "br",
            "article",
            "main",
        }
    )
    _void = frozenset(
        {
            "area",
            "base",
            "br",
            "col",
            "embed",
            "hr",
            "img",
            "input",
            "link",
            "meta",
            "param",
            "source",
            "track",
            "wbr",
        }
    )

    def __init__(self):
        super().__init__()
        self.meta = {}
        self.lines = []
        self.buffer = []
        self.skip = []
        self.tag = ""

    def flush(self):
        if self.buffer and len(self.lines) < 240:
            value = _clean("".join(self.buffer)[:1600])
            if value:
                if self.tag in ("title", "h1"):
                    self.meta.setdefault(self.tag, value)
                if self.tag != "title":
                    self.lines.append(value)
        self.buffer = []

    def handle_starttag(self, tag, attrs):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.append(tag)
            return
        values = dict(attrs)
        if (
            tag in self._ignored
            or "hidden" in values
            or values.get("aria-hidden") == "true"
            or re.search(
                r"(?:display:\s*none|visibility:\s*hidden)",
                values.get("style") or "",
                re.IGNORECASE,
            )
        ):
            if tag not in self._void:
                self.skip.append(tag)
        elif tag == "meta":
            key = (values.get("property") or values.get("name") or "").casefold()
            if key in {
                "og:site_name",
                "og:title",
                "og:description",
                "description",
                "keywords",
                "application-name",
            }:
                value = _clean((values.get("content") or "")[:1600])
                if value:
                    self.meta.setdefault(key, value)
        elif tag in self._blocks:
            self.flush()
            self.tag = tag

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
        elif tag in self._blocks:
            self.flush()
            self.tag = ""

    def handle_data(self, data):
        if not self.skip:
            self.buffer.append(data)


_LABELS = {
    "brand": "name",
    "brand name": "name",
    "name": "name",
    "description": "description",
    "about": "description",
    "product": "products",
    "products": "products",
    "services": "products",
    "products and services": "products",
    "audience": "audience",
    "target audience": "audience",
    "customers": "audience",
    "topics": "keywords",
    "keywords": "keywords",
    "competitors": "competitors",
    "style": "style",
    "voice": "style",
    "tone": "style",
    "faq": "knowledge",
    "knowledge": "knowledge",
}
_COMMON_WORDS = (
    "this from have more than that about needs your their with using which where these "
    "into each other when will over every here what like best they them while join learn "
    "start make free today help contact welcome privacy website cookies policy terms sign "
    "login pricing click demo page product products services home read book watch find "
    "features support only people access next download request offer provide build create"
)
_STOP = frozenset(_COMMON_WORDS.split())


def _topics(lines, name):
    ignored = _STOP | set(name.casefold().split())
    words = (
        w.casefold()
        for line in lines[:12]
        for w in re.findall(r"[^\W\d_][\w-]{3,30}", line)
    )
    return ", ".join(
        word for word, _ in Counter(w for w in words if w not in ignored).most_common(6)
    )


def _profile(lines, meta, website):
    fields = {}
    prose = []
    faqs = []
    for line in lines:
        key, sep, value = line.partition(":")
        target = _LABELS.get(key.casefold().strip())
        if sep and target == "knowledge" and value.strip():
            faqs.append(value.strip())
        elif sep and target and value.strip():
            fields.setdefault(target, value.strip())
        else:
            prose.append(line)
    title = meta.get("og:title") or meta.get("title", "")
    title_parts = re.split(r"\s+[|–—-]\s+|:\s+", title, maxsplit=1)
    first = prose[0] if prose else ""
    name = next(
        (
            v
            for v in [
                fields.get("name"),
                meta.get("og:site_name"),
                meta.get("application-name"),
                *title_parts,
                meta.get("h1"),
                first,
            ]
            if v
            and len(v) <= 80
            and len(v.split()) <= 8
            and v.casefold() not in {"home", "welcome", "menu", "about", "login"}
            and not v.endswith((".", "?"))
        ),
        "",
    )
    description = (
        fields.get("description")
        or meta.get("description")
        or meta.get("og:description")
        or next(
            (x for x in prose if x != name and len(x) >= 24 and not x.endswith("?")), ""
        )
    )
    if not name and not description and not fields and not faqs:
        raise ValueError(
            "No useful text found. Paste a brand name and description instead."
        )
    evidence = list(dict.fromkeys([description, *prose]))
    products = fields.get("products") or next(
        (
            x
            for x in evidence
            if re.match(
                r"(?:we (?:offer|build|make|sell|provide|design|create)|our (?:products|services) include) ",
                x,
                re.IGNORECASE,
            )
        ),
        "",
    )
    if not products and re.match(
        r"we (?:print|deliver|ship|publish|supply|teach|repair|rent|host) ",
        description,
        re.IGNORECASE,
    ):
        products = description
    audience = fields.get("audience", "")
    if not audience:
        match = re.search(
            r"\b(?:designed for|built for|for|helps?) ([^.!?;,]{3,90})",
            description,
            re.IGNORECASE,
        )
        if match and not re.match(
            r"free\b|more\b|a limited\b|\d", match[1], re.IGNORECASE
        ):
            audience = match[1].strip()
    keywords = fields.get("keywords") or meta.get("keywords") or _topics(evidence, name)
    for q, a in pairwise(prose):
        if (
            q.endswith("?")
            and len(q) < 140
            and not a.endswith("?")
            and 10 <= len(a) <= 360
        ):
            faqs.append(q + " " + a)
    style = fields.get("style", "")
    if not style:
        sentences = [s for s in evidence if s.endswith((".", "?", "!"))]
        if len(sentences) >= 2 and all(len(s.split()) <= 16 for s in sentences):
            style = "Use short sentences."
    return {
        "name": name,
        "website": website,
        "description": description[:700],
        "products": products[:600],
        "audience": audience[:300],
        "keywords": keywords[:350],
        "competitors": fields.get("competitors", "")[:350],
        "style": style[:350],
        "knowledge": "\n".join(faqs[:3]),
    }


def suggest(data):
    """Only explicit URL requests fetch a page. No browser, model, file or DB access."""
    url, raw = data.get("url", ""), data.get("text", "")
    if (
        not isinstance(raw, str)
        or not isinstance(url, str)
        or bool(url.strip()) == bool(raw.strip())
    ):
        raise ValueError("Provide either a website or pasted text.")
    if len(raw) > 16000:
        raise ValueError("Paste up to 16,000 characters.")
    if raw.strip():
        lines, website = [], ""
        for line in raw.splitlines():
            label, sep, value = line.partition(":")
            if sep and label.strip().casefold() == "website":
                try:
                    website = "https://" + _host(value.strip()) + "/"
                except ValueError:
                    continue
            elif cleaned := _clean(line[:1600]):
                lines.append(cleaned)
        profile = _profile(lines, {}, website)
        source = "paste"
    else:
        host, html = _fetch(_host(url.strip()))
        page = _Homepage()
        page.feed(html)
        page.close()
        page.flush()
        profile = _profile(page.lines, page.meta, "https://" + host + "/")
        source = "website"
    return {
        "profile": profile,
        "source": source,
        "notes": ["Check names, topics and facts before saving."],
    }
