"""
HTTP endpoints exposed by the admin app.
All endpoints are JSON. UI consumes them from /admin/static/admin.html.
"""
from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
from collections import defaultdict
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc
from sqlalchemy.orm import Session

from models import (
    AdminUser, Employee, EmployeePresence, Extension, RingGroup, RingGroupMember, SyncLog,
)
from . import branding as brand
from . import ratelimit
from . import settings_store as ss
from .auth import (
    SESSION_COOKIE, SESSION_TTL_HOURS,
    authenticate, hash_password, has_any_admin, create_admin,
    issue_session, revoke_session, revoke_all_for_user,
)
from .db import get_db
from .deps import current_admin
from .ldap_test import test_connection


log = logging.getLogger("apex.admin")
router = APIRouter()


def _cookie_secure(request: Request) -> bool:
    """Decide the Secure flag for the session cookie.

    ADMIN_COOKIE_SECURE = 1/0 forces on/off; default "auto" sets Secure only
    when the *external* request arrived over HTTPS (honouring the reverse
    proxy's X-Forwarded-Proto), so plain-HTTP dev still works.
    """
    override = (os.getenv("ADMIN_COOKIE_SECURE") or "auto").strip().lower()
    if override in {"1", "true", "yes", "on"}:
        return True
    if override in {"0", "false", "no", "off"}:
        return False
    xf = request.headers.get("x-forwarded-proto", "")
    if xf:
        return xf.split(",")[0].strip().lower() == "https"
    return request.url.scheme == "https"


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
    start_tls: bool = False
    enabled: bool = True
    interval_minutes: int = Field(ge=1, le=1440, default=10)


class TestIn(BaseModel):
    server: str
    user: str
    password: str | None = None  # if None — use stored
    base: str | None = None
    start_tls: bool | None = None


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
    ip = request.client.host if request.client else None
    wait = ratelimit.check(body.username, ip)
    if wait > 0:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Слишком много неудачных попыток. Повторите через {int(wait // 60) + 1} мин.",
        )
    user = authenticate(db, body.username, body.password)
    if not user:
        ratelimit.record_failure(body.username, ip)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Неверные имя пользователя или пароль")
    ratelimit.record_success(body.username, ip)
    raw_token = issue_session(
        db, user,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
    )
    # SameSite=Strict + HttpOnly: strong CSRF protection for the same-origin SPA;
    # Secure is auto-enabled behind HTTPS. Token is set only as a cookie (never
    # echoed in the body) so page JS / logs cannot capture it.
    response.set_cookie(
        SESSION_COOKIE, raw_token,
        httponly=True, samesite="strict", secure=_cookie_secure(request),
        max_age=SESSION_TTL_HOURS * 3600, path="/",
    )
    return {
        "ok": True,
        "user": {"id": user.id, "username": user.username},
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
        "start_tls": cfg["start_tls"],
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
        ("ldap.start_tls", bool(body.start_tls)),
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
    server = body.server.strip()
    user = body.user.strip()
    pwd = body.password
    if pwd is None or pwd == "":
        # Reuse the stored secret ONLY against the server+user it belongs to.
        # Otherwise a caller could exfiltrate the saved AD password by pointing
        # the test at an attacker-controlled LDAP server.
        stored = ss.get_ad_config(db)
        if server == (stored["server"] or "").strip() and user == (stored["user"] or "").strip():
            pwd = stored["password"] or ""
        else:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Введите пароль. Сохранённый пароль можно проверять только на "
                "сохранённых сервере и учётной записи.",
            )
    start_tls = body.start_tls
    if start_tls is None:
        start_tls = bool(ss.get(db, "ldap.start_tls"))
    return test_connection(server, user, pwd, base=body.base, start_tls=start_tls)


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
    except Exception:
        # Don't leak internal paths/DNs/hosts to the client; the row in
        # sync_logs captures the full traceback for the admin Journal.
        log.exception("Manual AD sync failed")
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "Синхронизация завершилась ошибкой. Подробности — в журнале синхронизаций.",
        )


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


# ============================================================
# FortiVoice — connection, reconciliation, extensions
# ============================================================

class FVConfigIn(BaseModel):
    host: str
    user: str
    password: str | None = None       # only update if provided
    verify_ssl: bool = False
    enabled: bool = False
    match_by_name: bool = True
    overwrite_ad_phone: bool = True


class FVTestIn(BaseModel):
    host: str
    user: str
    password: str | None = None       # if None — use stored (same host+user only)
    verify_ssl: bool = False


def _last_fortivoice_log(db: Session) -> dict | None:
    row = (
        db.query(SyncLog)
        .filter(SyncLog.kind == "fortivoice")
        .order_by(desc(SyncLog.started_at))
        .first()
    )
    if not row:
        return None
    report = None
    if row.detail_json:
        try:
            report = json.loads(row.detail_json)
        except Exception:
            report = None
    return {
        "started_at": row.started_at.isoformat() if row.started_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
        "status": row.status,
        "matched": row.employees_synced,
        "error_text": row.error_text,
        "report": report,
    }


@router.get("/fortivoice")
def get_fortivoice(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    cfg = ss.get_fortivoice_config(db)
    return {
        "host": cfg["host"],
        "user": cfg["user"],
        "password_set": bool(cfg["password"]),
        "verify_ssl": cfg["verify_ssl"],
        "enabled": cfg["enabled"],
        "match_by_name": cfg["match_by_name"],
        "overwrite_ad_phone": cfg["overwrite_ad_phone"],
        "last_sync": _last_fortivoice_log(db),
    }


@router.put("/fortivoice")
def put_fortivoice(body: FVConfigIn, db: Session = Depends(get_db),
                   _u: AdminUser = Depends(current_admin)):
    pairs: list[tuple[str, Any]] = [
        ("fortivoice.host", body.host.strip()),
        ("fortivoice.user", body.user.strip()),
        ("fortivoice.verify_ssl", bool(body.verify_ssl)),
        ("fortivoice.enabled", bool(body.enabled)),
        ("fortivoice.match_by_name", bool(body.match_by_name)),
        ("fortivoice.overwrite_ad_phone", bool(body.overwrite_ad_phone)),
    ]
    if body.password is not None and body.password != "":
        pairs.append(("fortivoice.password", body.password))
    ss.update_many(db, pairs)
    return {"ok": True}


@router.post("/fortivoice/test")
def fortivoice_test(body: FVTestIn, db: Session = Depends(get_db),
                    _u: AdminUser = Depends(current_admin)):
    from fortivoice import test_connection as fv_test
    host = body.host.strip()
    user = body.user.strip()
    pwd = body.password
    if pwd is None or pwd == "":
        stored = ss.get_fortivoice_config(db)
        if host == stored["host"] and user == stored["user"]:
            pwd = stored["password"] or ""
        else:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Введите пароль. Сохранённый пароль можно проверять только на "
                "сохранённых адресе и учётной записи.",
            )
    return fv_test(host, user, pwd, verify_ssl=bool(body.verify_ssl))


@router.post("/fortivoice/reconcile")
def fortivoice_reconcile(_u: AdminUser = Depends(current_admin)):
    from fortivoice_sync import reconcile
    try:
        return {"ok": True, "result": reconcile()}
    except Exception:
        log.exception("FortiVoice reconcile failed")
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "Сверка с FortiVoice завершилась ошибкой. Подробности — в журнале.",
        )


@router.get("/extensions")
def list_extensions(only_conflicts: bool = False, db: Session = Depends(get_db),
                    _u: AdminUser = Depends(current_admin)):
    q = db.query(Extension)
    if only_conflicts:
        q = q.filter(Extension.conflict.isnot(None))
    rows = q.order_by(Extension.number.asc()).all()
    emp_ids = [r.employee_id for r in rows if r.employee_id]
    emp_map = {e.id: e for e in db.query(Employee).filter(Employee.id.in_(emp_ids)).all()} if emp_ids else {}
    return [
        {
            "number": r.number,
            "display_name": r.display_name,
            "mac": r.mac,
            "device_ip": r.device_ip,
            "phone_type": r.phone_type,
            "registered": r.registered,
            "match_method": r.match_method,
            "conflict": r.conflict,
            "employee": (
                {"id": emp_map[r.employee_id].id, "name": emp_map[r.employee_id].name}
                if r.employee_id in emp_map else None
            ),
        }
        for r in rows
    ]


# ============================================================
# Ring groups (manual / CSV — FortiVoice REST can't expose them)
# ============================================================

class RGMemberIn(BaseModel):
    extension: str | None = None
    label: str | None = None


class RingGroupIn(BaseModel):
    number: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    ring_type: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=300)
    members: list[RGMemberIn] = []


def _apply_members(db: Session, group: RingGroup, members: list[RGMemberIn]) -> None:
    db.query(RingGroupMember).filter(RingGroupMember.ring_group_id == group.id).delete()
    for i, m in enumerate(members):
        ext = (m.extension or "").strip() or None
        label = (m.label or "").strip() or None
        if not ext and not label:
            continue
        db.add(RingGroupMember(ring_group_id=group.id, extension=ext, label=label, position=i))


@router.get("/ring-groups")
def admin_ring_groups(db: Session = Depends(get_db), _u: AdminUser = Depends(current_admin)):
    import ringgroups
    return {"items": ringgroups.serialize_all(db)}


@router.post("/ring-groups")
def create_ring_group(body: RingGroupIn, db: Session = Depends(get_db),
                      _u: AdminUser = Depends(current_admin)):
    number = body.number.strip()
    if db.query(RingGroup).filter(RingGroup.number == number).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Группа с таким номером уже существует")
    g = RingGroup(number=number, name=body.name.strip(),
                  ring_type=(body.ring_type or "").strip() or None,
                  description=(body.description or "").strip() or None,
                  source="manual")
    db.add(g)
    db.flush()
    _apply_members(db, g, body.members)
    db.commit()
    return {"ok": True, "id": g.id}


@router.put("/ring-groups/{group_id}")
def update_ring_group(group_id: int, body: RingGroupIn, db: Session = Depends(get_db),
                      _u: AdminUser = Depends(current_admin)):
    g = db.get(RingGroup, group_id)
    if not g:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Группа не найдена")
    number = body.number.strip()
    clash = db.query(RingGroup).filter(RingGroup.number == number, RingGroup.id != group_id).first()
    if clash:
        raise HTTPException(status.HTTP_409_CONFLICT, "Группа с таким номером уже существует")
    g.number = number
    g.name = body.name.strip()
    g.ring_type = (body.ring_type or "").strip() or None
    g.description = (body.description or "").strip() or None
    _apply_members(db, g, body.members)
    db.commit()
    return {"ok": True}


@router.delete("/ring-groups/{group_id}")
def delete_ring_group(group_id: int, db: Session = Depends(get_db),
                      _u: AdminUser = Depends(current_admin)):
    g = db.get(RingGroup, group_id)
    if not g:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Группа не найдена")
    db.query(RingGroupMember).filter(RingGroupMember.ring_group_id == group_id).delete()
    db.delete(g)
    db.commit()
    return {"ok": True}


@router.post("/ring-groups/import-csv")
async def import_ring_groups_csv(
    file: UploadFile = File(...),
    replace: bool = Form(False),
    _u: AdminUser = Depends(current_admin),
    db: Session = Depends(get_db),
):
    """Import ring groups from CSV. Columns (header row, case-insensitive):
        number, name, type, members
    `members` is a list of extensions separated by space/comma/semicolon/pipe.
    `replace=true` wipes existing CSV/manual groups first."""
    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("latin-1", errors="replace")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустой или неверный CSV")
    field = {(f or "").strip().lower(): f for f in reader.fieldnames}
    col_number = field.get("number") or field.get("номер")
    col_name = field.get("name") or field.get("имя") or field.get("название")
    if not col_number or not col_name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            "CSV должен содержать колонки 'number' и 'name'")
    col_type = field.get("type") or field.get("тип")
    col_members = field.get("members") or field.get("участники")

    if replace:
        db.query(RingGroupMember).delete()
        db.query(RingGroup).delete()
        db.flush()

    created = 0
    updated = 0
    for row in reader:
        number = (row.get(col_number) or "").strip()
        name = (row.get(col_name) or "").strip()
        if not number or not name:
            continue
        ring_type = (row.get(col_type) or "").strip() if col_type else None
        members_raw = (row.get(col_members) or "") if col_members else ""
        member_exts = [x for x in re.split(r"[\s,;|]+", members_raw) if x.strip()]

        g = db.query(RingGroup).filter(RingGroup.number == number).first()
        if g:
            updated += 1
        else:
            g = RingGroup(number=number)
            db.add(g)
            created += 1
        g.name = name
        g.ring_type = ring_type or None
        g.source = "csv"
        db.flush()
        members = [RGMemberIn(extension=ext) for ext in member_exts]
        _apply_members(db, g, members)

    db.commit()
    return {"ok": True, "created": created, "updated": updated}
