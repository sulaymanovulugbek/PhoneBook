"""
Typed get/set on the Setting key-value table.

Conventions:
  - Values are stored as JSON text.
  - Sensitive keys end with ``.password`` or are listed in SENSITIVE_KEYS.
    Their JSON-encoded value is then Fernet-encrypted before insertion;
    is_encrypted=True is set.
  - Reads always return the decrypted plain value.
"""
from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Iterable

from sqlalchemy.orm import Session

from models import Setting
from .crypto import encrypt, decrypt


SENSITIVE_KEYS = {
    "ldap.password",
    "fortivoice.password",
}

DEFAULTS: dict[str, Any] = {
    "ldap.server": "",
    "ldap.user": "",
    "ldap.password": "",
    "ldap.bases": [],          # list of {dn, label}
    "ldap.start_tls": False,   # issue StartTLS after connecting (ldap:// only)
    "sync.interval_minutes": 10,
    "sync.enabled": False,
    # ---- FortiVoice phone system (read-only enrichment) ----
    "fortivoice.host": "",         # https://fortivoice.example.corp
    "fortivoice.user": "",         # admin with REST API access mode
    "fortivoice.password": "",
    "fortivoice.verify_ssl": False,  # appliance usually has a self-signed cert
    "fortivoice.enabled": False,
    "fortivoice.match_by_name": True,   # allow name-based match when numbers don't line up
    "fortivoice.overwrite_ad_phone": True,  # FortiVoice extension wins over AD phone
}


def _is_sensitive(key: str) -> bool:
    return key in SENSITIVE_KEYS or key.endswith(".password")


def get(db: Session, key: str, default: Any = None) -> Any:
    row: Setting | None = db.get(Setting, key)
    if row is None:
        if default is not None:
            return default
        return DEFAULTS.get(key)
    raw = row.value or ""
    if row.is_encrypted:
        raw = decrypt(raw)
        if not raw:
            return DEFAULTS.get(key, default)
    try:
        return json.loads(raw)
    except Exception:
        return raw  # legacy / non-JSON


def set_(db: Session, key: str, value: Any) -> Setting:
    encoded = json.dumps(value, ensure_ascii=False)
    is_enc = _is_sensitive(key)
    stored = encrypt(encoded) if is_enc else encoded
    row: Setting | None = db.get(Setting, key)
    if row is None:
        row = Setting(key=key, value=stored, is_encrypted=is_enc, updated_at=datetime.utcnow())
        db.add(row)
    else:
        row.value = stored
        row.is_encrypted = is_enc
        row.updated_at = datetime.utcnow()
    return row


def update_many(db: Session, pairs: Iterable[tuple[str, Any]]) -> None:
    for k, v in pairs:
        set_(db, k, v)
    db.commit()


def all_keys(db: Session) -> list[str]:
    return [r.key for r in db.query(Setting).all()]


def get_ad_config(db: Session) -> dict[str, Any]:
    """Return the AD/LDAP block as a dict (with `password` always present)."""
    return {
        "server":   get(db, "ldap.server")   or "",
        "user":     get(db, "ldap.user")     or "",
        "password": get(db, "ldap.password") or "",
        "bases":    get(db, "ldap.bases")    or [],
        "start_tls": bool(get(db, "ldap.start_tls")),
        "enabled":  bool(get(db, "sync.enabled")),
        "interval_minutes": int(get(db, "sync.interval_minutes") or 10),
    }


def is_ad_configured(db: Session) -> bool:
    cfg = get_ad_config(db)
    return bool(cfg["server"] and cfg["user"] and cfg["password"] and cfg["bases"])


def get_fortivoice_config(db: Session) -> dict[str, Any]:
    return {
        "host":     (get(db, "fortivoice.host") or "").strip(),
        "user":     get(db, "fortivoice.user") or "",
        "password": get(db, "fortivoice.password") or "",
        "verify_ssl": bool(get(db, "fortivoice.verify_ssl")),
        "enabled":  bool(get(db, "fortivoice.enabled")),
        "match_by_name": bool(get(db, "fortivoice.match_by_name")),
        "overwrite_ad_phone": bool(get(db, "fortivoice.overwrite_ad_phone")),
    }


def is_fortivoice_configured(db: Session) -> bool:
    cfg = get_fortivoice_config(db)
    return bool(cfg["host"] and cfg["user"] and cfg["password"])
