"""ReplyDesk REST and static server. Run with python desk/server.py."""

import argparse
import hmac
import ipaddress
import json
import logging
import os
import re
import secrets
import ssl
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from pathlib import Path

import adaptive
import ai
import bridge
import client_setup
import core
import desktop
import discovery
import jobs
import listening
import onboarding
import outcomes
import planner
import postiz
import today

logger = logging.getLogger(__name__)


def frontend_url():
    # Browser links only. The Postiz client always calls the loopback API.
    try:
        value = os.getenv("REPLY_POSTIZ_FRONTEND") or (
            core.ROOT / "postiz-url.txt"
        ).read_text(encoding="utf-8-sig")
        value = value.strip().rstrip("/")
        if re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?", value):
            return value
    except (OSError, UnicodeError):
        pass
    return "http://127.0.0.1:4007"


def api(method, path, d):
    get = method == "GET"
    if get and path == "/api/today":
        return today.queue()
    health = re.fullmatch(r"/api/brands/([a-f0-9]{32})/listening/health", path)
    if get and health:
        with core.database() as db:
            core.read(db, health[1])
            return listening.health(db, health[1])
    if not get and path == "/api/onboarding":
        return onboarding.suggest(d)
    feature = re.fullmatch(
        r"/api/brands/([a-f0-9]{32})/(learning|listening|review|plan)", path
    )
    if feature:
        module = {
            "learning": adaptive,
            "listening": listening,
            "review": today,
            "plan": planner,
        }[feature[2]]
        return module.route(method, feature[1], d)
    if get and path == "/api/mcp":
        return client_setup.info()
    if not get and path == "/api/mcp/probe":
        return client_setup.probe()
    if not get and path == "/api/mcp/install":
        if d.get("confirm") != "connect-codex":
            raise ValueError("Confirm the Codex configuration change first.")
        return client_setup.install()
    inventory = re.fullmatch(r"/api/ai/models/(Basalt|Ollama)", path)
    if get and inventory:
        return {"models": ai.models(inventory[1])}
    if not get and path == "/api/ai/default":
        provider = core.clean(d, "ai_provider", True)
        model = core.clean(d, "model", True)
        if model not in ai.models(provider):
            raise ValueError("Choose a model available on this PC.")
        with core.database() as db:
            db.execute(
                "INSERT OR REPLACE INTO ai_defaults(id, provider, model) VALUES(1,?,?)",
                (provider, model),
            )
        return {"defaultProvider": provider, "defaultModel": model}
    if not get and path == "/api/ai/test":
        with core.database() as db:
            default = core.draft_profile(db, {})
        provider = core.clean(d, "ai_provider") or default["ai_provider"]
        model = core.clean(d, "model")
        if provider not in ("Basalt", "Ollama") or (
            provider != default["ai_provider"] and not model
        ):
            raise ValueError("Choose a provider and a local model.")
        model = model or default["model"]
        start = time.monotonic()
        replies = ai.generate(
            {
                "name": "Sample print studio",
                "ai_provider": provider,
                "model": model,
                "knowledge": "Customers can request one printed proof on the chosen paper before approving a run.",
            },
            {
                "text": "How can I check the colors of a poster before printing a whole batch?",
                "platform": "Other",
            },
            [],
            "Helpful",
        )
        return {
            "ai_provider": provider,
            "model": model,
            "sample": replies[0],
            "seconds": round(time.monotonic() - start, 1),
        }
    accounts = re.fullmatch(r"/api/brands/([a-f0-9]{32})/accounts", path)
    if accounts and not get:
        with core.database() as db:
            db.execute("BEGIN IMMEDIATE")
            brand = core.read(db, accounts[1])
            return core.change_account(
                db, brand, d, postiz.linked_accounts(db, accounts[1])
            )
    sources = re.fullmatch(r"/api/brands/([a-f0-9]{32})/discovery", path)
    if sources:
        return discovery.route(method, sources[1], d)
    if path.endswith("/outcomes"):
        return outcomes.route(method, path, d)
    if path.startswith("/api/postiz/"):
        return postiz.api(method, path, d)
    pairing = re.fullmatch(r"/api/brands/([a-f0-9]{32})/extension", path)
    if pairing:
        return bridge.manage(
            pairing[1], "status" if get else core.clean(d, "action", True)
        )
    if get and path == "/api/status":
        with core.database() as db:
            default = core.draft_profile(db, {})
        try:
            models = ai.models(default["ai_provider"])
        except RuntimeError:
            models = []
        connection = postiz.info()
        return jobs.status | {
            "defaultProvider": default["ai_provider"],
            "defaultModel": default["model"],
            "platforms": core.PLATFORMS,
            "capture": list(bridge.SITES),
            "models": models,
            "postizDrafts": connection["drafts"],
            "postiz": connection["connected"],
            "gpu_mode": ai.gpu_mode(),
            "gpu": os.getenv("REPLYDESK_GPU") == "1",
        }
    if get and path == "/api/postiz":
        return postiz.integrations()
    m = re.fullmatch(
        r"/api/brands(?:/([a-f0-9]{32})(?:/(discover|items)(?:/([a-f0-9]{32})(/generate)?)?)?)?",
        path,
    )
    if not m:
        raise ValueError("Unknown route")
    brand, action, item, generate = m.groups()
    if not get and generate and action == "items":
        return core.generate_reply(
            brand, item, core.clean(d, "mode") or "Helpful", revision=d.get("revision")
        )
    if not get and action == "discover" and not item:
        return {"added": jobs.discover(brand)}
    with core.database() as db:
        db.execute("BEGIN" if get else "BEGIN IMMEDIATE")
        if not brand:
            return core.brands(db) if get else core.save_brand(db, d)
        b = core.read(db, brand)
        if not action:
            return core.snapshot(db, b) if get else core.save_brand(db, d, brand)
        if action == "items" and not generate:
            if get:
                return (
                    core.read(db, brand, item)
                    if item
                    else core.snapshot(db, b)["items"]
                )
            return core.edit(db, b, item, d) if item else core.add(db, b, d)
    raise ValueError("Unknown action")


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def send(self, status, data, mime="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        origin = self.server.origin
        extension_request = self.path.startswith("/bridge/")
        caller = self.headers.get("Origin", "")
        if self.headers.get("Host") != origin.split("//")[1]:
            return self.send(403, {})
        if extension_request:
            if (
                self.command != "POST"
                or self.client_address[0] != "127.0.0.1"
                or not origin.startswith("http://127.0.0.1:")
                or not bridge.accepts(caller)
            ):
                return self.send(403, {"error": "Use the local ReplyDesk extension"})
        elif self.headers.get("Origin", origin) != origin or self.headers.get(
            "Sec-Fetch-Site", "none"
        ) not in ("none", "same-origin"):
            return self.send(403, {})
        files = {
            "/": "text/html",
            "/guide": "text/html",
            "/guide.js": "text/javascript",
            "/guide.css": "text/css",
            "/guide.md": "text/plain",
            "/app.js": "text/javascript",
            "/review.js": "text/javascript",
            "/discovery.js": "text/javascript",
            "/outcomes.js": "text/javascript",
            "/postiz.js": "text/javascript",
            "/connections.js": "text/javascript",
            "/connections.css": "text/css",
            **{
                "/" + name + ext: mime
                for name in ("today", "listening", "onboarding")
                for ext, mime in ((".css", "text/css"), (".js", "text/javascript"))
            },
            "/style.css": "text/css",
        }
        if self.command == "GET" and self.path in files:
            directory = Path(__file__).resolve().parent
            if self.path == "/guide.md":
                file = (
                    directory.parent
                    / "skills"
                    / "replydesk"
                    / "references"
                    / "guide.md"
                )
            else:
                page = (
                    "guide.html"
                    if self.path == "/guide"
                    else self.path[1:] or "index.html"
                )
                file = directory / "web" / page
            try:
                body = file.read_bytes()
            except FileNotFoundError:
                return self.send(404, {"error": "Missing application file."})
            return self.send(200, body, files[self.path])
        local = self.client_address[0] == "127.0.0.1" and origin.startswith(
            "http://127.0.0.1:"
        )
        owner_only = self.path.startswith(
            ("/api/mcp", "/api/desktop/", "/api/ai/default")
        ) or (self.path == "/api/postiz/setup" and self.command == "POST")
        if owner_only and not local:
            return self.send(
                403, {"error": "Open ReplyDesk on the host PC for this step."}
            )
        auth = self.headers.get("Authorization", "")
        bearer = auth[7:] if auth.startswith("Bearer ") else ""
        unlock = self.path == "/api/desktop/session" and self.command == "POST"
        if not (
            extension_request
            or unlock
            or hmac.compare_digest(bearer.encode(), TOKEN.encode())
            or local
            and desktop.active(bearer)
        ):
            return self.send(401, {"error": "Unlock ReplyDesk again on this device."})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 <= n <= 1000000 or (
                self.command == "POST"
                and self.headers.get_content_type() != "application/json"
            ):
                raise ValueError("Expected JSON up to 1 MB")
            data = json.loads(self.rfile.read(n)) if n else {}
            if not isinstance(data, dict):
                return self.send(400, {"error": "Expected object"})
            if unlock:
                result = desktop.redeem(bearer, TOKEN)
            elif self.path == "/api/desktop/lock" and self.command == "POST":
                result = desktop.lock(bearer)
            elif self.path == "/api/desktop/links" and self.command == "GET":
                root = Path(__file__).resolve().parents[1]
                extension = root / "dist" / "ReplyDesk-extension"
                result = {
                    "postiz": frontend_url(),
                    "extension": str(
                        extension if (extension / "manifest.json").is_file() else root
                    ),
                }
            elif extension_request:
                result = bridge.dispatch(
                    self.path, caller, self.headers.get("Authorization", ""), data
                )
            else:
                result = api(self.command, self.path, data)
        except PermissionError as e:
            if extension_request:
                return self.send(403, {"error": str(e)})
            return self.send(403, {"error": "Access denied"})
        except (ValueError, RuntimeError) as e:
            return self.send(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001 - sanitize unexpected failures at the HTTP boundary
            logger.warning("Request failed: %s", type(e).__name__)
            return self.send(
                503, {"error": "Operation unavailable. Check local service logs."}
            )
        self.send(200, result)

    do_GET = do_POST = handle_request


def listen(host, port, tls=False):
    http = ThreadingHTTPServer((host, port), Handler)
    if tls:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(core.ROOT / "cert.pem", core.ROOT / "key.pem")
        http.socket = ctx.wrap_socket(http.socket, server_side=True)
    http.origin = ("https" if tls else "http") + f"://{host}:{http.server_port}"
    return http


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--lan")
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    core.setup()
    logging.basicConfig(
        level=logging.INFO,
        handlers=[
            RotatingFileHandler(core.ROOT / "app.log", maxBytes=500000, backupCount=3)
        ],
    )
    keyfile = core.ROOT / "access.txt"
    if not keyfile.exists():
        with keyfile.open("x") as f:
            f.write(secrets.token_urlsafe(32))
    TOKEN = keyfile.read_text().strip()
    if len(TOKEN) < 40 or not TOKEN.isascii():
        raise SystemExit("Check access.txt")
    server = listen("127.0.0.1", int(os.environ.get("REPLY_PORT", "8765")))
    if args.lan:
        addr = ipaddress.IPv4Address(args.lan)
        if not any(
            addr in ipaddress.ip_network(n)
            for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        ):
            raise ValueError("Private IPv4 required")
        lan = listen(args.lan, 8766, True)
        threading.Thread(target=lan.serve_forever, daemon=True).start()
    threading.Thread(target=jobs.worker, daemon=True).start()
    threading.Thread(target=jobs.listen_worker, daemon=True).start()
    logger.info("Started local dashboard")
    if args.open:
        webbrowser.open(desktop.launch_url(server.origin, TOKEN))
    server.serve_forever()
