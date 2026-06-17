"""
Lightweight LDAP connection tester used by the admin "Test connection" button.
Does not write anything to the database.
"""
from __future__ import annotations

from typing import Any
import socket

from ldap3 import Server, Connection, ALL


def test_connection(server: str, user: str, password: str, *, base: str | None = None,
                    timeout: int = 6) -> dict[str, Any]:
    """
    Bind to the given LDAP server. If `base` is provided, also try a small
    search to verify we can read that subtree.
    """
    if not server or not user or not password:
        return {"ok": False, "error": "Не заполнены сервер/пользователь/пароль"}

    socket.setdefaulttimeout(timeout)
    try:
        srv = Server(server, get_info=ALL, connect_timeout=timeout)
        conn = Connection(srv, user, password, auto_bind=True, receive_timeout=timeout)
    except Exception as e:
        return {"ok": False, "error": f"Не удалось подключиться: {e}"}

    info: dict[str, Any] = {
        "ok": True,
        "bound_as": user,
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
        finally:
            try:
                conn.unbind()
            except Exception:
                pass
    else:
        try:
            conn.unbind()
        except Exception:
            pass

    return info
