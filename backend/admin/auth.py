"""
Admin authentication: bcrypt password hashing + server-side session tokens.

We deliberately avoid JWT to keep state in one place (SQLite) — revocation
and rotation become trivial: ``DELETE FROM admin_sessions WHERE …``.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta

import bcrypt
from sqlalchemy.orm import Session

from models import AdminUser, AdminSession


SESSION_TTL_HOURS = 12
SESSION_COOKIE = "ab_admin_session"


def _hash_token(token: str) -> str:
    """Session tokens are stored hashed so a DB leak can't be replayed."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# -------- password --------

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    if not password or not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


# -------- bootstrap --------

def has_any_admin(db: Session) -> bool:
    return db.query(AdminUser).count() > 0


def create_admin(db: Session, username: str, password: str) -> AdminUser:
    if not username or not password:
        raise ValueError("username and password are required")
    if len(password) < 8:
        raise ValueError("password must be at least 8 characters")
    user = AdminUser(
        username=username.strip().lower(),
        password_hash=hash_password(password),
        created_at=datetime.utcnow(),
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# -------- login / sessions --------

def authenticate(db: Session, username: str, password: str) -> AdminUser | None:
    if not username or not password:
        return None
    u = db.query(AdminUser).filter(AdminUser.username == username.strip().lower()).first()
    if not u or not u.is_active:
        return None
    if not verify_password(password, u.password_hash):
        return None
    u.last_login_at = datetime.utcnow()
    db.add(u)
    db.commit()
    return u


def issue_session(db: Session, user: AdminUser, *, ip: str | None = None,
                  user_agent: str | None = None,
                  ttl_hours: int = SESSION_TTL_HOURS) -> str:
    """Create a session and return the RAW token (store only its hash).

    The caller sets the raw token as an HTTP-only cookie; it is never persisted
    in plaintext, so read access to employees.db does not yield usable sessions.
    """
    raw_token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    sess = AdminSession(
        token=_hash_token(raw_token),
        user_id=user.id,
        created_at=now,
        expires_at=now + timedelta(hours=ttl_hours),
        last_seen_at=now,
        ip=ip,
        user_agent=user_agent,
    )
    db.add(sess)
    db.commit()
    return raw_token


def resolve_session(db: Session, token: str) -> tuple[AdminSession, AdminUser] | None:
    if not token:
        return None
    sess: AdminSession | None = db.get(AdminSession, _hash_token(token))
    if not sess:
        return None
    if sess.expires_at <= datetime.utcnow():
        db.delete(sess)
        db.commit()
        return None
    user = db.get(AdminUser, sess.user_id)
    if not user or not user.is_active:
        db.delete(sess)
        db.commit()
        return None
    sess.last_seen_at = datetime.utcnow()
    db.add(sess)
    db.commit()
    return sess, user


def revoke_session(db: Session, token: str) -> None:
    if not token:
        return
    sess = db.get(AdminSession, _hash_token(token))
    if sess:
        db.delete(sess)
        db.commit()


def revoke_all_for_user(db: Session, user_id: int) -> int:
    n = db.query(AdminSession).filter(AdminSession.user_id == user_id).delete()
    db.commit()
    return n
