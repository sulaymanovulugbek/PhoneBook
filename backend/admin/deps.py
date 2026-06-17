"""
FastAPI dependencies for the admin app.
"""
from __future__ import annotations

from fastapi import Cookie, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from .auth import resolve_session, SESSION_COOKIE
from .db import get_db


def current_admin(
    request: Request,
    db: Session = Depends(get_db),
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE),
):
    # Cookie takes priority; Bearer header is supported for curl/scripts.
    token = session_cookie
    if not token:
        authz = request.headers.get("authorization", "")
        if authz.lower().startswith("bearer "):
            token = authz.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No session")
    pair = resolve_session(db, token)
    if not pair:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
    sess, user = pair
    return user
