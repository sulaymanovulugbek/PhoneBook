"""
In-process login throttling / lockout.

The admin app runs as a single uvicorn worker (see deploy/systemd), so a simple
in-memory sliding-window counter is sufficient and needs no extra storage.
Keyed by (username, client-ip): after MAX_FAILS failures inside WINDOW seconds
the key is locked for LOCKOUT seconds. A successful login clears the key.
"""
from __future__ import annotations

import threading
import time

MAX_FAILS = 5
WINDOW = 15 * 60      # count failures within 15 minutes
LOCKOUT = 15 * 60     # lock for 15 minutes once tripped

_lock = threading.Lock()
# key -> {"fails": [timestamps], "locked_until": float}
_state: dict[str, dict] = {}


def _key(username: str, ip: str | None) -> str:
    return f"{(username or '').strip().lower()}|{ip or '?'}"


def check(username: str, ip: str | None) -> float:
    """Return seconds remaining on a lockout, or 0.0 if the caller may proceed."""
    now = time.time()
    with _lock:
        st = _state.get(_key(username, ip))
        if not st:
            return 0.0
        locked_until = st.get("locked_until", 0.0)
        if locked_until > now:
            return locked_until - now
        return 0.0


def record_failure(username: str, ip: str | None) -> None:
    now = time.time()
    k = _key(username, ip)
    with _lock:
        st = _state.setdefault(k, {"fails": [], "locked_until": 0.0})
        st["fails"] = [t for t in st["fails"] if now - t < WINDOW]
        st["fails"].append(now)
        if len(st["fails"]) >= MAX_FAILS:
            st["locked_until"] = now + LOCKOUT
            st["fails"] = []


def record_success(username: str, ip: str | None) -> None:
    with _lock:
        _state.pop(_key(username, ip), None)
