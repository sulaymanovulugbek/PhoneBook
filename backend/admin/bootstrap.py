"""
First-run bootstrap:
  * if no admin user exists → create ``admin / admin`` and mark a notice;
  * if no AD config saved   → seed with the values previously hardcoded in
    sync_ad.py so the system keeps working out of the box. Passwords are
    encrypted at rest by ``settings_store.set_``.

This runs on import of ``admin.app`` and on the public API startup.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from models import AdminUser, Setting
from . import settings_store as ss
from .auth import has_any_admin, hash_password


# Original values lifted from sync_ad.py. Stored encrypted on first run.
SEED_AD = {
    "ldap.server":   "ldap://dc-01.apexbank.corp",
    "ldap.user":     "APEXBANK\\svc_tel_usr",
    "ldap.password": "9auCenU7qNVu5YBLQz",
    "ldap.bases": [
        {"dn": "OU=Office,DC=ApexBank,DC=corp",
         "label": "Старая структура"},
        {"dn": "OU=Tashkent,OU=Branches,OU=Internal,OU=Users_Accounts,DC=ApexBank,DC=corp",
         "label": "Городские филиалы"},
        {"dn": "OU=Tashkent Region,OU=Branches,OU=Internal,OU=Users_Accounts,DC=ApexBank,DC=corp",
         "label": "Филиалы - Ташкентская область"},
        {"dn": "OU=Region,OU=Branches,OU=Internal,OU=Users_Accounts,DC=ApexBank,DC=corp",
         "label": "Региональные филиалы"},
    ],
    "sync.interval_minutes": 10,
    "sync.enabled": True,
}

DEFAULT_ADMIN_USERNAME = "admin"
DEFAULT_ADMIN_PASSWORD = "admin"


def seed_ad_if_missing(db: Session) -> bool:
    """Seed AD settings only if not configured at all. Returns True if seeded."""
    if ss.is_ad_configured(db):
        return False
    any_seeded = False
    for k, v in SEED_AD.items():
        # Check whether the row physically exists. Truthy-checks here would
        # treat valid False/0/[] as "missing" and overwrite user choices.
        if db.get(Setting, k) is None:
            ss.set_(db, k, v)
            any_seeded = True
    db.commit()
    return any_seeded


def seed_default_admin_if_missing(db: Session) -> bool:
    if has_any_admin(db):
        return False
    # Create directly (bypassing the min-length validator in auth.create_admin)
    # because the default 'admin/admin' is intentional for first-run convenience.
    db.add(AdminUser(
        username=DEFAULT_ADMIN_USERNAME,
        password_hash=hash_password(DEFAULT_ADMIN_PASSWORD),
        created_at=datetime.utcnow(),
        is_active=True,
    ))
    db.commit()
    return True


def run_all(db: Session) -> dict:
    seeded_ad = seed_ad_if_missing(db)
    seeded_admin = seed_default_admin_if_missing(db)
    return {"seeded_ad": seeded_ad, "seeded_admin": seeded_admin}
