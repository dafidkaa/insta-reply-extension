"""Protect the optional Postiz credential for the current Windows user."""

import ctypes
import json
import os
import tempfile
from ctypes import wintypes
from pathlib import Path

import core


class _Blob(ctypes.Structure):
    _fields_ = [("length", wintypes.DWORD), ("data", ctypes.c_void_p)]


def _dpapi(value, protect):
    if os.name != "nt":
        raise RuntimeError(
            "Remembering credentials requires Windows. Use session only."
        )
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    release = ctypes.WinDLL("kernel32", use_last_error=True).LocalFree
    release.argtypes = [ctypes.c_void_p]
    release.restype = ctypes.c_void_p
    transform = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    transform.argtypes = [
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_Blob),
    ]
    transform.restype = wintypes.BOOL
    buf = ctypes.create_string_buffer(value)
    source = _Blob(len(value), ctypes.addressof(buf))
    output = _Blob()
    try:
        # CRYPTPROTECT_UI_FORBIDDEN. No machine-wide decryption flag.
        if not transform(
            ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)
        ):
            raise RuntimeError(
                "Windows could not protect or open this Postiz connection."
            )
        return ctypes.string_at(output.data, output.length)
    finally:
        ctypes.memset(buf, 0, len(value))
        if output.data:
            ctypes.memset(output.data, 0, output.length)
            release(output.data)


def file():
    return core.ROOT / "postiz.dpapi"


def save(key, drafts):
    dest = file()
    core.ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    if Path(__file__).resolve().parents[1] in dest.resolve().parents:
        raise RuntimeError("Choose a private data directory outside the checkout.")
    ciphertext = _dpapi(json.dumps([key, drafts]).encode(), True)
    with tempfile.NamedTemporaryFile(dir=core.ROOT, delete=False) as tmp:
        path = Path(tmp.name)
        tmp.write(ciphertext)
    try:
        path.replace(dest)
    finally:
        path.unlink(missing_ok=True)


def forget():
    file().unlink(missing_ok=True)


def read():
    with file().open("rb") as f:
        data = json.loads(_dpapi(f.read(32768), False))
    if (
        not isinstance(data, list)
        or len(data) != 2
        or not isinstance(data[0], str)
        or not data[0]
        or type(data[1]) is not bool
    ):
        raise ValueError("Invalid local connection")
    return tuple(data)
