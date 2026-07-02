"""
Lightweight LDAP connection tester used by the admin "Test connection" button.
Does not write anything to the database.

TLS: an ``ldaps://`` server uses SSL directly; for ``ldap://`` you can request
StartTLS to upgrade the channel so the bind password is never sent in the
clear. Certificate validation is relaxed (internal CAs / appliance certs are
common); the goal here is transport encryption of the credentials.
"""
from __future__ import annotations

import ssl
from typing import Any

from ldap3 import Server, Connection, ALL, Tls


def build_server(server: str, timeout: int) -> Server:
    use_ssl = server.strip().lower().startswith("ldaps://")
    tls = Tls(validate=ssl.CERT_NONE) if use_ssl else None
    return Server(server, get_info=ALL, connect_timeout=timeout, tls=tls)


def build_connection(server: str, user: str, password: str, *,
                     start_tls: bool = False, timeout: int = 6) -> Connection:
    """Open + bind an LDAP connection. Raises on failure. No global side effects
    (does not touch socket.setdefaulttimeout)."""
    srv = build_server(server, timeout)
    conn = Connection(srv, user, password, receive_timeout=timeout)
    conn.open()
    if start_tls and not server.strip().lower().startswith("ldaps://"):
        conn.start_tls()
    if not conn.bind():
        raise RuntimeError(f"LDAP bind failed: {conn.result}")
    return conn


def test_connection(server: str, user: str, password: str, *, base: str | None = None,
                    start_tls: bool = False, timeout: int = 6) -> dict[str, Any]:
    """
    Bind to the given LDAP server. If `base` is provided, also try a small
    search to verify we can read that subtree.
    """
    if not server or not user or not password:
        return {"ok": False, "error": "Не заполнены сервер/пользователь/пароль"}

    try:
        conn = build_connection(server, user, password, start_tls=start_tls, timeout=timeout)
    except Exception as e:
        return {"ok": False, "error": f"Не удалось подключиться: {e}"}

    srv = conn.server
    info: dict[str, Any] = {
        "ok": True,
        "bound_as": user,
        "tls": bool(getattr(conn, "tls_started", False) or server.strip().lower().startswith("ldaps://")),
        "server_info": {
            "vendor": getattr(srv.info, "vendor_name", None),
            "version": getattr(srv.info, "vendor_version", None),
            "naming_contexts": list(getattr(srv.info, "naming_contexts", []) or [])[:8],
        },
    }

    if base:
        try:
            ok = conn.search(
                search_base=base,
                search_filter="(objectClass=user)",
                attributes=["sAMAccountName"],
                size_limit=3,
            )
            info["base"] = base
            info["base_search_ok"] = bool(ok)
            info["sample_count"] = len(conn.entries)
        except Exception as e:
            info["base"] = base
            info["base_search_ok"] = False
            info["base_error"] = str(e)

    try:
        conn.unbind()
    except Exception:
        pass
    return info
