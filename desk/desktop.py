"""Private desktop launch. The long-lived workspace key stays out of URLs."""

import hmac
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import webbrowser
from http.client import HTTPConnection, HTTPException
from pathlib import Path

import core

_LOCK = threading.Lock()
_USED = {}
_SESSIONS = {}


def _sign(key, message):
    return hmac.digest(
        key.encode(), ("ReplyDesk desktop v1 " + message).encode(), "sha256"
    ).hex()


def launch_url(origin, key):
    if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]+", origin) or len(key) < 40:
        raise ValueError("Check local workspace credentials")
    message = f"{int(time.time())}.{secrets.token_hex(16)}"
    return f"{origin}/#unlock={message}.{_sign(key, message)}"


def redeem(ticket, key):
    with _LOCK:
        now = time.time()
        for store in (_USED, _SESSIONS):
            for value, until in list(store.items()):
                if until <= now:
                    del store[value]
        if not re.fullmatch(r"[0-9]{10}\.[0-9a-f]{32}\.[0-9a-f]{64}", ticket):
            raise PermissionError
        message, signature = ticket.rsplit(".", 1)
        issued = int(message.split(".")[0])
        if (
            not issued <= now < issued + 60
            or message in _USED
            or not hmac.compare_digest(_sign(key, message), signature)
        ):
            raise PermissionError
        _USED[message] = issued + 60
        session = secrets.token_urlsafe(32)
        _SESSIONS[session] = now + 12 * 3600
        return {"session": session}


def active(token):
    with _LOCK:
        return _SESSIONS.get(token, 0) > time.time()


def lock(token):
    with _LOCK:
        _SESSIONS.pop(token, None)
    return {}


def _ready(port):
    conn = HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        conn.request("GET", "/")
        response = conn.getresponse()
        if response.status != 200 or b"<title>ReplyDesk</title>" not in response.read(
            4096
        ):
            raise RuntimeError("Another service is using the ReplyDesk port.")
        return True
    except (OSError, HTTPException):
        return False
    finally:
        conn.close()


def open_workspace():
    port = int(os.environ.get("REPLY_PORT", "8765"))
    if not _ready(port):
        env = os.environ.copy()
        env.setdefault("REPLYDESK_GPU", "auto")
        subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve().with_name("server.py"))],
            env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        for _ in range(60):
            time.sleep(0.15)
            if _ready(port):
                break
        else:
            raise RuntimeError(
                "ReplyDesk could not start. Check the port and local log."
            )
    key = (core.ROOT / "access.txt").read_text().strip()
    if not webbrowser.open(launch_url(f"http://127.0.0.1:{port}", key)):
        raise RuntimeError(
            "Open ReplyDesk in your browser and enter the workspace key."
        )


if __name__ == "__main__":
    try:
        open_workspace()
    except (RuntimeError, ValueError, OSError) as exc:
        if os.name == "nt":
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, str(exc), "ReplyDesk", 16)
        else:
            raise
