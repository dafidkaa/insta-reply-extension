"""Local-only setup for the fixed ReplyDesk stdio command. No client-supplied paths."""

import json
import os
import secrets
import shutil
import stat
import subprocess
import tempfile
import threading
import tomllib
from pathlib import Path

import core

SCRIPT = Path(__file__).resolve().with_name("mcp_server.py")
GUARD = threading.Lock()
TOOLS = sorted(
    (
        "list_brands",
        "list_ai_models",
        "set_ai_model",
        "reset_ai_model",
        "test_ai_model",
        "save_brand",
        "add_opportunity",
        "generate_draft",
        "search_opportunities",
        "analytics",
        "daily_queue",
        "learning_insights",
        "listening_health",
        "weekly_plan",
    )
)
CONFLICT = "An existing ReplyDesk entry differs or is disabled. Compare the setup instructions in Codex. No settings changed."
INVALID = (
    "Cannot safely update the Codex configuration. Use the manual setup instructions."
)


def _target():
    folder = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser()
    if not folder.is_absolute():
        raise ValueError(INVALID)
    return folder / "config.toml"


def _spec():
    binary = shutil.which("uv.exe" if os.name == "nt" else "uv")
    if not binary or not SCRIPT.is_file():
        return None
    return {
        "command": Path(binary).absolute().as_posix(),
        "args": ["run", "--offline", "--script", SCRIPT.as_posix()],
        "env": {
            "REPLY_HOME": core.ROOT.absolute().parent.as_posix(),
            "REPLY_PORT": str(int(os.getenv("REPLY_PORT", "8765"))),
        },
    }


def _toml(spec):
    quote = lambda v: json.dumps(v, ensure_ascii=False)
    env = ", ".join(f"{key} = {quote(value)}" for key, value in spec["env"].items())
    return (
        "[mcp_servers.replydesk]\n"
        f"command = {quote(spec['command'])}\n"
        f"args = {quote(spec['args'])}\n"
        f"env = {{ {env} }}\n"
        "startup_timeout_sec = 30\n"
        "tool_timeout_sec = 220\n"
    )


def _read(path):
    for entry in (path.parent, path):
        if entry.is_symlink() or getattr(entry, "is_junction", lambda: False)():
            raise ValueError(INVALID)
    if not path.exists():
        return None
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError(INVALID)
    return path.read_bytes()


def _inspect(original, spec):
    old = original or b""
    config = tomllib.loads(old.decode("utf-8-sig"))
    servers = config.get("mcp_servers", {})
    if not isinstance(servers, dict):
        raise TypeError(INVALID)
    if "replydesk" in servers:
        existing = servers["replydesk"]
        matches = (
            isinstance(existing, dict)
            and existing.get("enabled", True) is True
            and all(existing.get(k) == v for k, v in spec.items())
        )
        return matches, None
    updated = old + (b"\n\n" if old else b"") + _toml(spec).encode()
    # Inline tables and unusual TOML layouts may prevent a safe append.
    tomllib.loads(updated.decode("utf-8-sig"))
    return False, updated


def info():
    spec = _spec()
    data = {
        "available": bool(spec),
        "configured": False,
        "can_install": False,
        "reason": "",
        "toml": "",
        "json": "",
    }
    if not spec:
        data["reason"] = "Install uv and restart ReplyDesk to use local MCP."
        return data
    data["toml"] = _toml(spec)
    data["json"] = json.dumps(
        {"mcpServers": {"replydesk": spec}}, ensure_ascii=False, indent=2
    )
    try:
        configured, update = _inspect(_read(_target()), spec)
        data["configured"] = configured
        data["can_install"] = update is not None
        if not configured and update is None:
            data["reason"] = CONFLICT
    except (OSError, TypeError, ValueError):
        data["reason"] = INVALID
    return data


def probe():
    """Confirm discovery AND authentication with the actual pinned stdio server."""
    spec = _spec()
    if not spec:
        raise RuntimeError("Install uv and restart ReplyDesk to test MCP.")
    # Keep unrelated credentials and service settings out of the test process.
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "PATH",
            "PATHEXT",
            "HOME",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "TEMP",
            "TMP",
            "SYSTEMROOT",
            "WINDIR",
            "SYSTEMDRIVE",
            "PROGRAMFILES",
            "UV_CACHE_DIR",
            "UV_PYTHON_INSTALL_DIR",
            "XDG_CACHE_HOME",
            "XDG_DATA_HOME",
        }
    }
    env.update(spec["env"])
    try:
        result = subprocess.run(
            [spec["command"], *spec["args"], "--check"],
            shell=False,
            check=False,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            env=env,
            timeout=35,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if result.returncode == 0 and json.loads(result.stdout) == TOOLS:
            return {"ok": True, "tools": TOOLS}
    except subprocess.TimeoutExpired:
        raise RuntimeError(
            "MCP startup timed out. Check the dashboard and retry."
        ) from None
    except (TypeError, ValueError, OSError):
        pass
    raise RuntimeError(
        "MCP test failed. Check the service and cached uv dependencies in docs/MCP.md."
    )


def _replace(path, previous, updated):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as scratch:
        temp = Path(scratch) / "config.toml"
        with open(temp, "xb", opener=_private_file) as handle:
            handle.write(updated)
            handle.flush()
            os.fsync(handle.fileno())
        if _read(path) != previous:
            raise ValueError(INVALID)
        if previous is None:
            # Atomic create without overwriting a competing writer.
            os.link(temp, path)
            return
        backup = path.with_name(
            "config.toml.replydesk-" + secrets.token_hex(8) + ".bak"
        )
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            # Preserve Windows ACLs and replace with a backup in one OS call.
            replace = ctypes.WinDLL("kernel32", use_last_error=True).ReplaceFileW
            replace.argtypes = [wintypes.LPCWSTR] * 3 + [
                wintypes.DWORD,
                ctypes.c_void_p,
                ctypes.c_void_p,
            ]
            replace.restype = wintypes.BOOL
            if not replace(str(path), str(temp), str(backup), 0, None, None):
                raise ctypes.WinError(ctypes.get_last_error())
        else:
            with open(backup, "xb", opener=_private_file) as out:
                out.write(previous)
            temp.chmod(stat.S_IMODE(path.stat().st_mode) & 0o600)
            os.replace(temp, path)


def _private_file(path, flags):
    return os.open(path, flags, 0o600)


def install():
    """Only call after a confirmed owner action on the desktop listener."""
    with GUARD:
        before = info()
        if before["configured"]:
            return before | {"installed": False}
        if not before["can_install"]:
            raise RuntimeError(before["reason"])
        try:
            path = _target()
            previous = _read(path)
            _, updated = _inspect(previous, _spec())
            if updated is None:
                raise RuntimeError(CONFLICT)
            probe()
            _replace(path, previous, updated)
        except (TypeError, ValueError, OSError):
            raise RuntimeError(INVALID) from None
        after = info()
        if not after["configured"]:
            raise RuntimeError(
                "Verify the ReplyDesk entry in Codex settings before retrying."
            )
        return after | {"installed": True}
