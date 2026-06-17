"""
Master-key handling and Fernet encryption.

The master key is stored OUTSIDE the SQLite database, in a file
``backend/.admin_key`` with chmod 600. It is generated on first import
if missing. The key never leaves the host. Sensitive settings are
encrypted with Fernet (AES-128-CBC + HMAC-SHA256).

The key path can be overridden with the env var ADMIN_KEY_FILE.
"""
from __future__ import annotations

import os
import stat
from pathlib import Path
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken


def _default_key_path() -> Path:
    here = Path(__file__).resolve().parent.parent  # backend/
    return Path(os.getenv("ADMIN_KEY_FILE", here / ".admin_key"))


def _ensure_key_file(path: Path) -> bytes:
    if path.exists():
        return path.read_bytes().strip()

    key = Fernet.generate_key()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(key)
    try:
        os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)  # 0600
    except Exception:
        # On some FS (e.g. Windows shares) chmod is a no-op — log but don't crash.
        pass
    return key


@lru_cache(maxsize=1)
def _fernet() -> Fernet:
    return Fernet(_ensure_key_file(_default_key_path()))


def encrypt(plain: str) -> str:
    if plain is None:
        return ""
    return _fernet().encrypt(plain.encode("utf-8")).decode("ascii")


def decrypt(token: str) -> str:
    if not token:
        return ""
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except InvalidToken:
        # Either the key has changed or the value was never encrypted properly.
        # Return empty rather than raising — caller treats as "not set".
        return ""


def key_path() -> str:
    return str(_default_key_path())
