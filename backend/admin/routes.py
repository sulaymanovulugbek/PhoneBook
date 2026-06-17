"""
HTTP endpoints exposed by the admin app.
All endpoints are JSON. UI consumes them from /admin/static/admin.html.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc
from sqlalchemy.orm import Session

from models import AdminUser, Employee, EmployeePresence, SyncLog
from . import branding as brand
from . import settings_store as ss
from .auth import (
    SESSION_COOKIE, SESSION_TTL_HOURS,
    authenticate, hash_password, has_any_admin, create_admin,
    issue_session, revoke_session, revoke_all_for_user,
)
from .db import get_db
from .deps import current_admin
from .ldap_test import test_connection


router = APIRouter()


# ============================================================
# Schemas
# ============================================================

class LoginIn(BaseModel):
    username: str
    password: str


class SetupIn(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=8, max_length=200)


class ADBase(BaseModel):
    dn: str
    label: str


class ADConfigIn(BaseModel):
    server: str
    user: str
    password: str | None = None  # only update if provided
    bases: list[ADBase] = []
    enabled: bool = True
    interval_minutes: int = Field(ge=1, le=1440, default=10)


class TestIn(BaseModel):
    server: str
    user: str
    password: str | None = None  # if None — use stored
    base: str | None = None


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=200)


class UserCreateIn(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=8, max_length=200)


# ============================================================
# Status / setup / auth
# ============================================================

@router.get("/status")
def status_endpoint(db: Session = Depends(get_db)):
    return {
        "needs_setup": not has_any_admin(db),
        "configured":  ss.is_ad_configured(db),
    }


@router.post("/setup")
def setup(body: SetupIn, db: Session = Depends(get_db)):
    if has_any_admin(db):
        raise HTTPException(status.HTTP_409_CONFLICT, "Admin already exists")
    user = create_admin(db, body.username, body.password)
    return {"ok": True, "id": user.id, "username": user.username}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    user = authenticate(db, body.username, body.password)
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Неверные имя пользователя или пароль")
    sess = issue_session(
        db, user,
        ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    response.set_cookie(
        SESSION_COOKIE, sess.token,
        httponly=True, samesite="lax", secure=False,
        max_age=SESSION_TTL_HOURS * 3600, path="/",
    )
    return {
        "ok": True,
        "user": {"id": user.id, "username": user.username},
        "token": sess.token,
    }


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        revoke_session(db, token)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: AdminUser = Depends(current_admin)):
    return {
        "id": user.id,
        "username": user.username,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
    }


@router.post("/me/password")
def change_password(body: PasswordChangeIn, db: Session = Depends(get_db),
                    user: AdminUser = Depends(current_admin)):
    if not authenticate(db, user.username, body.current_password):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Текущий пароль неверный")
    user.password_hash = hash_password(body.new_password)
    db.add(user)
    db.commit()
    revoked = revoke_all_for_user(db, user.id)
    return {"ok": True, "revoked_sessions": revoked}


# ============================================================
# AD config
# ============================================================

@router.get("/ad")
def get_ad(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    cfg = ss.get_ad_config(db)
    # Never send the password back.
    return {
        "server":   cfg["server"],
        "user":     cfg["user"],
        "password_set": bool(cfg["password"]),
        "bases":    cfg["bases"],
        "enabled":  cfg["enabled"],
        "interval_minutes": cfg["interval_minutes"],
    }


@router.put("/ad")
def put_ad(body: ADConfigIn, db: Session = Depends(get_db),
           _u: AdminUser = Depends(current_admin)):
    pairs: list[tuple[str, Any]] = [
        ("ldap.server", body.server.strip()),
        ("ldap.user",   body.user.strip()),
        ("ldap.bases",  [b.model_dump() for b in body.bases]),
        ("sync.enabled", bool(body.enabled)),
        ("sync.interval_minutes", int(body.interval_minutes)),
    ]
    if body.password is not None and body.password != "":
        pairs.append(("ldap.password", body.password))
    ss.update_many(db, pairs)
    return {"ok": True}


@router.post("/ad/test")
def ad_test(body: TestIn, db: Session = Depends(get_db),
            _u: AdminUser = Depends(current_admin)):
    pwd = body.password
    if pwd is None or pwd == "":
        pwd = ss.get(db, "ldap.password") or ""
    return test_connection(body.server.strip(), body.user.strip(), pwd, base=body.base)


# ============================================================
# Sync
# ============================================================

@router.post("/sync/run")
def sync_run(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    # Import lazily so this module can load even before sync_ad is importable.
    from sync_ad import sync_ad
    try:
        result = sync_ad()
        return {"ok": True, "result": result}
    except Exception as e:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(e))


@router.get("/sync/log")
def sync_log(limit: int = 50, db: Session = Depends(get_db),
             _u: AdminUser = Depends(current_admin)):
    limit = max(1, min(200, int(limit)))
    rows = (
        db.query(SyncLog)
        .order_by(desc(SyncLog.started_at))
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "finished_at": r.finished_at.isoformat() if r.finished_at else None,
            "status": r.status,
            "employees_synced": r.employees_synced,
            "error_text": r.error_text,
        }
        for r in rows
    ]


# ============================================================
# Stats / dashboard
# ============================================================

def _find_duplicates(db: Session) -> list[dict]:
    """
    Find active+present employees whose normalized name (or email) appears
    in more than one department. These are the "same person across two
    departments" alerts that the admin needs to triage.
    """
    rows = (
        db.query(Employee)
        .join(EmployeePresence, EmployeePresence.employee_id == Employee.id)
        .filter(EmployeePresence.is_present.is_(True))
        .filter(Employee.is_enabled.is_(True))
        .all()
    )

    by_name: dict[str, list[Employee]] = defaultdict(list)
    by_email: dict[str, list[Employee]] = defaultdict(list)
    for e in rows:
        n = (e.name or "").strip().lower()
        if n:
            by_name[n].append(e)
        em = (e.email or "").strip().lower()
        if em:
            by_email[em].append(e)

    seen_pairs: set[tuple[int, ...]] = set()
    out: list[dict] = []

    def flush(group_key: str, items: list[Employee], match_on: str):
        depts = {(e.department or "").strip() for e in items}
        if len(depts) < 2:
            return  # same person same department — not a cross-dept duplicate
        ids = tuple(sorted(e.id for e in items))
        if ids in seen_pairs:
            return
        seen_pairs.add(ids)
        out.append({
            "match_on": match_on,
            "key": group_key,
            "count": len(items),
            "departments": sorted(d for d in depts if d),
            "entries": [
                {
                    "id": e.id,
                    "samaccountname": e.samaccountname,
                    "name": e.name,
                    "email": e.email,
                    "department": e.department,
                    "phone": e.phone,
                    "ou_path": e.ou_path,
                } for e in items
            ],
        })

    for k, items in by_name.items():
        if len(items) >= 2:
            flush(k, items, "name")
    for k, items in by_email.items():
        if len(items) >= 2:
            flush(k, items, "email")

    # Newest / most-impactful first: more departments → more entries
    out.sort(key=lambda x: (len(x["departments"]), x["count"]), reverse=True)
    return out


# ============================================================
# Branding (title / logo / favicon)
# ============================================================

class BrandingTitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)


@router.get("/branding")
def get_branding(_u: AdminUser = Depends(current_admin)):
    logo = brand.current_file("logo")
    fav  = brand.current_file("favicon")
    return {
        "title": brand.get_title(),
        "logo": {
            "present": bool(logo),
            "filename": logo.name if logo else None,
            "url": "/api/branding/logo" if logo else None,
        },
        "favicon": {
            "present": bool(fav),
            "filename": fav.name if fav else None,
            "url": "/api/branding/favicon" if fav else None,
        },
        "max_size_mb": brand.MAX_SIZE // (1024 * 1024),
        "allowed": {
            "logo":    sorted(e.lstrip(".") for e in brand.ALLOWED_EXT["logo"]),
            "favicon": sorted(e.lstrip(".") for e in brand.ALLOWED_EXT["favicon"]),
        },
    }


@router.put("/branding/title")
def put_branding_title(body: BrandingTitleIn, _u: AdminUser = Depends(current_admin)):
    brand.set_title(body.title)
    return {"ok": True, "title": brand.get_title()}


@router.post("/branding/upload")
async def upload_branding(
    slot: str = Form(...),
    file: UploadFile = File(...),
    _u: AdminUser = Depends(current_admin),
):
    if slot not in {"logo", "favicon"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "slot должен быть logo или favicon")
    blob = await file.read()
    try:
        path = brand.replace_file(slot, file.filename or "", blob)
    except ValueError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e))
    return {"ok": True, "slot": slot, "saved_as": path.name, "size": len(blob)}


@router.delete("/branding/{slot}")
def delete_branding(slot: str, _u: AdminUser = Depends(current_admin)):
    if slot not in {"logo", "favicon"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "slot должен быть logo или favicon")
    removed = brand.delete_file(slot)
    return {"ok": True, "removed": removed}


# ============================================================
# Duplicates
# ============================================================

@router.get("/duplicates")
def duplicates(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    items = _find_duplicates(db)
    return {"count": len(items), "items": items}


@router.get("/stats")
def stats(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    total = db.query(Employee).count()
    active_present = (
        db.query(EmployeePresence)
        .filter(EmployeePresence.is_present.is_(True))
        .count()
    )
    last = (
        db.query(SyncLog)
        .order_by(desc(SyncLog.started_at))
        .first()
    )
    last_d = None
    if last:
        last_d = {
            "started_at": last.started_at.isoformat() if last.started_at else None,
            "finished_at": last.finished_at.isoformat() if last.finished_at else None,
            "status": last.status,
            "employees_synced": last.employees_synced,
            "error_text": last.error_text,
        }
    dups = _find_duplicates(db)
    return {
        "employees_total":   total,
        "employees_present": active_present,
        "last_sync":         last_d,
        "ad_configured":     ss.is_ad_configured(db),
        "duplicates_count":  len(dups),
    }


# ============================================================
# Users
# ============================================================

@router.get("/users")
def list_users(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    rows = db.query(AdminUser).order_by(AdminUser.id.asc()).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat() if u.created_at else None,
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
        }
        for u in rows
    ]


@router.post("/users")
def create_user(body: UserCreateIn, db: Session = Depends(get_db),
                _u: AdminUser = Depends(current_admin)):
    exists = db.query(AdminUser).filter(AdminUser.username == body.username.strip().lower()).first()
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, "Пользователь с таким именем уже существует")
    user = create_admin(db, body.username, body.password)
    return {"ok": True, "id": user.id, "username": user.username}


@router.delete("/users/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db),
                me: AdminUser = Depends(current_admin)):
    if user_id == me.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нельзя удалить самого себя")
    u = db.get(AdminUser, user_id)
    if not u:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено")
    if db.query(AdminUser).count() == 1:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нельзя удалить единственного администратора")
    revoke_all_for_user(db, u.id)
    db.delete(u)
    db.commit()
    return {"ok": True}
