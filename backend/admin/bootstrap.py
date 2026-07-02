"""
First-run bootstrap.

Security note
-------------
This module intentionally contains **no hardcoded credentials**. Earlier
revisions seeded a real AD service-account password and an ``admin/admin``
login here; both were removed because this file ships in source control.

Behaviour now:
  * No admin user  -> the app reports ``needs_setup`` and the UI shows the
    first-run setup screen (POST /admin/api/setup). Nothing is auto-created
    unless ADMIN_BOOTSTRAP_USERNAME / ADMIN_BOOTSTRAP_PASSWORD are supplied
    as environment variables (for unattended provisioning).
  * No AD config    -> left empty; configure it in the admin panel. Optionally
    seed non-secret structure from AD_SEED_* env vars.

All secrets that do get stored go through ``settings_store.set_`` and are
Fernet-encrypted at rest.
"""
from __future__ import annotations

import json
import os
from datetime import datetime

from sqlalchemy.orm import Session

from models import AdminUser, Setting
from . import settings_store as ss
from .auth import has_any_admin, hash_password


def _env(name: str) -> str:
    return (os.getenv(name) or "").strip()


def seed_ad_if_missing(db: Session) -> bool:
    """Seed AD settings from AD_SEED_* env vars, only if nothing is configured
    and the env vars are present. Returns True if anything was written.

    Recognised env vars (all optional):
      AD_SEED_SERVER    e.g. ldaps://dc-01.example.corp
      AD_SEED_USER      e.g. EXAMPLE\\svc_account
      AD_SEED_PASSWORD  service-account password (stored encrypted)
      AD_SEED_BASES     JSON array of {"dn": ..., "label": ...}
      AD_SEED_INTERVAL  sync interval in minutes (default 10)
    """
    if ss.is_ad_configured(db):
        return False

    server = _env("AD_SEED_SERVER")
    user = _env("AD_SEED_USER")
    password = _env("AD_SEED_PASSWORD")
    bases_raw = _env("AD_SEED_BASES")
    if not (server or user or bases_raw):
        return False  # nothing to seed — configure via the admin panel

    bases = []
    if bases_raw:
        try:
            parsed = json.loads(bases_raw)
            if isinstance(parsed, list):
                bases = [
                    {"dn": str(b.get("dn", "")).strip(), "label": str(b.get("label", "")).strip()}
                    for b in parsed if isinstance(b, dict) and b.get("dn")
                ]
        except Exception:
            bases = []

    pairs = []
    if server and db.get(Setting, "ldap.server") is None:
        pairs.append(("ldap.server", server))
    if user and db.get(Setting, "ldap.user") is None:
        pairs.append(("ldap.user", user))
    if password and db.get(Setting, "ldap.password") is None:
        pairs.append(("ldap.password", password))
    if bases and db.get(Setting, "ldap.bases") is None:
        pairs.append(("ldap.bases", bases))
    interval = _env("AD_SEED_INTERVAL")
    if interval and db.get(Setting, "sync.interval_minutes") is None:
        try:
            pairs.append(("sync.interval_minutes", max(1, min(1440, int(interval)))))
        except ValueError:
            pass
    if db.get(Setting, "sync.enabled") is None:
        pairs.append(("sync.enabled", bool(password)))  # only auto-enable if we have a password

    if not pairs:
        return False
    ss.update_many(db, pairs)
    return True


def seed_default_admin_if_missing(db: Session) -> bool:
    """Create an initial admin ONLY from env vars. Never a static default.

    ADMIN_BOOTSTRAP_USERNAME / ADMIN_BOOTSTRAP_PASSWORD (password >= 8 chars).
    Returns True if an admin was created.
    """
    if has_any_admin(db):
        return False
    username = _env("ADMIN_BOOTSTRAP_USERNAME")
    password = os.getenv("ADMIN_BOOTSTRAP_PASSWORD") or ""
    if not username or len(password) < 8:
        return False  # no env provisioning -> first-run /setup screen handles it
    db.add(AdminUser(
        username=username.strip().lower(),
        password_hash=hash_password(password),
        created_at=datetime.utcnow(),
        is_active=True,
    ))
    db.commit()
    return True


def run_all(db: Session) -> dict:
    seeded_ad = seed_ad_if_missing(db)
    seeded_admin = seed_default_admin_if_missing(db)
    return {"seeded_ad": seeded_ad, "seeded_admin": seeded_admin}
