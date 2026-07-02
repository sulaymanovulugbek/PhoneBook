"""
Public read-only API consumed by the React frontend.
The admin app (port 8001) owns all configuration.
"""
from __future__ import annotations

import hmac
import logging
import os
import re
from collections import Counter, defaultdict
from contextlib import asynccontextmanager

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from models import Base, Employee, EmployeePresence
from sync_ad import sync_ad, DB_PATH
from admin import bootstrap as bs
from admin import branding as brand
from admin import settings_store as ss

log = logging.getLogger("apex.api")
log.setLevel(logging.INFO)

engine = create_engine(DB_PATH, connect_args={"check_same_thread": False})
Session = sessionmaker(bind=engine)
Base.metadata.create_all(engine)

scheduler: BackgroundScheduler | None = None


def _schedule_sync(interval_minutes: int) -> None:
    global scheduler
    if scheduler is not None:
        try:
            scheduler.shutdown(wait=False)
        except Exception:
            pass
    scheduler = BackgroundScheduler()
    scheduler.add_job(sync_ad, "interval", minutes=max(1, int(interval_minutes)),
                      id="sync_ad", coalesce=True, max_instances=1)
    scheduler.start()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # 1) seed defaults (no-op if already present)
    s = Session()
    try:
        bs.run_all(s)
        cfg = ss.get_ad_config(s)
    finally:
        s.close()

    # 2) schedule periodic sync
    interval = cfg.get("interval_minutes", 10)
    _schedule_sync(interval)
    log.info("Scheduler started with %d min interval", interval)

    # 3) try one initial sync — non-fatal
    try:
        result = sync_ad()
        log.info("Initial sync: %s", result)
    except Exception as e:
        log.warning("Initial sync failed (non-fatal): %s", e)

    yield

    if scheduler:
        scheduler.shutdown(wait=False)


app = FastAPI(title="ApexBank Directory API", lifespan=lifespan)

# `*` origins and credentials are mutually exclusive per the CORS spec (and
# browsers reject the combo). Default to open, credential-less access (the
# directory is read-only); set CORS_ORIGINS to a comma-separated allow-list to
# opt into credentialed cross-origin requests.
_cors_env = os.getenv("CORS_ORIGINS", "").strip()
if _cors_env:
    _origins = [o.strip() for o in _cors_env.split(",") if o.strip()]
    _allow_credentials = True
else:
    _origins = ["*"]
    _allow_credentials = False

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=_allow_credentials,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    return resp


# =====================================================================
# Department name normalization
# =====================================================================
# We don't rewrite the database — sync_ad.py keeps the raw AD value.
# Here at read time we build a canonical display name per equivalence class
# of departments, so "Казначейства" / "казначейства" / "Хозяйственный
# департамент" / "Департамент хозяйственный" collapse to a single label.

_DEPT_WORD_RE = re.compile(r"[^\w\-]+", re.UNICODE)

_DEPT_STOPWORDS = {
    # organizational prefixes (and their declensions)
    "департамент", "департамента", "департаменте", "департаментом", "департаментов",
    "отдел", "отдела", "отделом", "отделе", "отделы", "отделов",
    "управление", "управления", "управлении", "управлением", "управлений",
    "сектор", "сектора", "секторе", "сектором", "секторов",
    "служба", "службы", "службе", "службой", "служб",
    "филиал", "филиала", "филиале", "филиалов",
    "центр", "центра", "центре", "центром", "центров",
    "группа", "группы", "группе", "группой",
    # russian conjunctions / prepositions
    "и", "в", "на", "по", "с", "к", "о", "об", "у", "до", "из", "при", "за", "для",
}

_RU_SUFFIXES = (
    "ического", "ическая", "ический", "ические", "ическое", "ическому", "ических",
    "ствование", "ствования", "ственного", "ственная", "ственное",
    "ственный", "ственные", "ственным", "ственному", "ственных",
    "тельного", "тельной", "тельная", "тельное", "тельные", "тельный", "тельных",
    "ование", "ования", "ованию", "ованием",
    "ческих", "ческой", "ческая", "ческое", "ческие",
    "ского", "ской", "ская", "ское", "ские", "ский", "ских",
    "ность", "ности", "ностью",
    "ение", "ения", "ении", "ением",
    "ого", "ому", "ыми", "ему",
    "ой", "ая", "ое", "ые", "ие", "ий", "ия", "ии",
    "ы", "и", "а", "у", "о", "е", "ь",
)


def _stem_ru(word: str) -> str:
    if len(word) <= 4:
        return word
    for suf in sorted(_RU_SUFFIXES, key=len, reverse=True):
        if len(word) - len(suf) >= 3 and word.endswith(suf):
            return word[:-len(suf)]
    return word


def _canon_dept_key(name: str) -> str:
    if not name:
        return ""
    s = name.lower().replace("ё", "е")
    s = _DEPT_WORD_RE.sub(" ", s)
    tokens = [w for w in s.split() if w and w not in _DEPT_STOPWORDS and len(w) >= 2]
    if not tokens:
        return s.strip()
    stems = sorted({_stem_ru(w) for w in tokens})
    return " ".join(stems)


# Manual aliases — semantic merges not catchable by stemming.
# Both sides are RAW (not canonical) names; case-insensitive match.
_DEPT_MANUAL_ALIASES_RAW: list[tuple[str, str]] = [
    # ("Департамент бухгалтерии", "Департамент бухгалтерского учета и отчетности"),
]


def _build_dept_display_map(employees) -> dict[str, str]:
    """Return { raw_name: canonical_display_name } over the entire dataset."""
    by_key: dict[str, Counter] = defaultdict(Counter)
    for e in employees:
        d = (e.department or "").strip()
        if not d:
            continue
        by_key[_canon_dept_key(d)][d] += 1
    # Pick the most common raw spelling as the display label for each group.
    display: dict[str, str] = {
        k: c.most_common(1)[0][0] for k, c in by_key.items() if c
    }
    # Apply manual aliases.
    name_to_key: dict[str, str] = {}
    for k, c in by_key.items():
        for raw in c:
            name_to_key[raw.lower()] = k
    for src_raw, tgt_raw in _DEPT_MANUAL_ALIASES_RAW:
        sk = name_to_key.get(src_raw.lower())
        tk = name_to_key.get(tgt_raw.lower())
        if sk and tk:
            display[sk] = display.get(tk, tgt_raw)
    # Build raw → display map (preserve unknown depts as-is).
    out: dict[str, str] = {}
    for e in employees:
        d = (e.department or "").strip()
        if not d:
            continue
        out[d] = display.get(_canon_dept_key(d), d)
    return out


# =====================================================================
# Section ("отдел" / "управление") extracted from title
# =====================================================================
_SECTION_RES = [
    (re.compile(r"(?i)отдел[ауеомияй]*\s+([^.,;:]+)"), "Отдел"),
    (re.compile(r"(?i)управлени[ияеям]+\s+([^.,;:]+)"), "Управление"),
    (re.compile(r"(?i)сектор[ауеомияй]*\s+([^.,;:]+)"), "Сектор"),
]


def _extract_section(title: str) -> str:
    if not title:
        return ""
    for rx, label in _SECTION_RES:
        m = rx.search(title)
        if m:
            raw = m.group(1).strip().strip("-—–").strip()
            if not raw:
                continue
            # Keep the first 6 words max to avoid pulling in tail of the title.
            words = raw.split()[:6]
            raw = " ".join(words)
            return f"{label} {raw[0].upper()}{raw[1:]}"
    return ""


def _build_inheritance_maps(employees) -> tuple[dict[str, str], dict[str, str]]:
    """
    Returns:
      manager_phones — { lowercase manager name → their phone }
      dept_phones    — { canonical dept key → most common phone in equivalent group }

    A subordinate without their own phone first inherits from their manager;
    if the manager has no number either, we fall back to the most common
    number across the canonical-equivalent department group (so all spellings
    of e.g. "Казначейство" share the same fallback).
    """
    manager_phones: dict[str, str] = {}
    dept_counter: dict[str, Counter] = defaultdict(Counter)
    for e in employees:
        # Effective phone = FortiVoice-confirmed extension if we have one,
        # otherwise the raw AD number. Inheritance uses the effective value so
        # subordinates inherit the number that's actually shown on the card.
        own_phone = ((e.fortivoice_ext or "") or (e.phone or "")).strip()
        if not own_phone:
            continue
        if e.name:
            manager_phones[e.name.strip().lower()] = own_phone
        if e.department:
            key = _canon_dept_key(e.department)
            if key:
                dept_counter[key][own_phone] += 1
    dept_phones = {k: c.most_common(1)[0][0] for k, c in dept_counter.items() if c}
    return manager_phones, dept_phones


def _emp_dict(
    e,
    manager_phones: dict[str, str],
    dept_phones: dict[str, str],
    dept_display: dict[str, str],
) -> dict:
    fv_ext = (e.fortivoice_ext or "").strip()
    own_phone = (e.phone or "").strip()
    inherited = False
    inherited_from: str | None = None

    if fv_ext:
        # Confirmed against FortiVoice — authoritative internal number.
        phone = fv_ext
        phone_source = "fortivoice"
    else:
        phone = own_phone
        phone_source = "ad" if own_phone else None
        if not own_phone:
            if e.manager:
                cand = manager_phones.get(e.manager.strip().lower())
                if cand:
                    phone = cand
                    inherited = True
                    inherited_from = "manager"
                    phone_source = "manager"
            if not inherited and e.department:
                cand = dept_phones.get(_canon_dept_key(e.department))
                if cand:
                    phone = cand
                    inherited = True
                    inherited_from = "department"
                    phone_source = "department"

    raw_dept = (e.department or "").strip()
    canonical_dept = dept_display.get(raw_dept, raw_dept)

    return {
        "id": e.id,
        "name": e.name,
        "phone": phone,
        "phone_inherited": inherited,
        "phone_inherited_from": inherited_from,
        "phone_source": phone_source,
        "fortivoice_ext": fv_ext or None,
        "email": e.email,
        "title": e.title,
        "department": canonical_dept,
        "department_raw": raw_dept,
        "section": _extract_section(e.title),
        "is_enabled": e.is_enabled,
        "ou_path": e.ou_path,
        "manager": (e.manager or "") or None,
        "updated_at": e.updated_at,
    }


@app.get("/api/employees/")
def get_employees():
    """All employees that are currently present (filtered on frontend by OU).
    Missing internal phones are inherited first from the manager, then from
    the most common phone in the same department. See ``_emp_dict``."""
    session = Session()
    try:
        active_ids = [p.employee_id for p in session.query(EmployeePresence).filter_by(is_present=True)]
        employees = session.query(Employee).filter(Employee.id.in_(active_ids)).all()
        m_phones, d_phones = _build_inheritance_maps(employees)
        dept_display = _build_dept_display_map(employees)
        return [_emp_dict(e, m_phones, d_phones, dept_display) for e in employees]
    finally:
        session.close()


@app.get("/api/ou-tree/")
def get_ou_tree():
    """Hierarchical OU tree for the left sidebar of the directory."""
    session = Session()
    try:
        employees = session.query(Employee).filter(
            Employee.ou_path.isnot(None),
            EmployeePresence.is_present.is_(True),
            Employee.id == EmployeePresence.employee_id,
        ).all()
        m_phones, d_phones = _build_inheritance_maps(employees)
        dept_display = _build_dept_display_map(employees)
        tree: dict = {}
        for e in employees:
            parts = e.ou_path.split("/") if e.ou_path else []
            node = tree
            for part in parts:
                node = node.setdefault(part, {})
            d = _emp_dict(e, m_phones, d_phones, dept_display)
            d["updated_at"] = str(d["updated_at"])
            node.setdefault("__employees__", []).append(d)
        return tree
    finally:
        session.close()


@app.get("/api/ring-groups/")
def get_ring_groups():
    """Ring/hunt groups with members resolved to directory employees.
    Consumed by the directory's Ring Groups panel."""
    import ringgroups
    session = Session()
    try:
        return ringgroups.serialize_all(session)
    finally:
        session.close()


@app.post("/api/sync/")
def sync_now(x_sync_token: str | None = Header(default=None)):
    """Manual sync trigger. Disabled unless SYNC_TRIGGER_TOKEN is configured and
    supplied via the X-Sync-Token header (the admin app has its own
    authenticated /admin/api/sync/run). Prevents anonymous sync triggering."""
    expected = os.getenv("SYNC_TRIGGER_TOKEN", "")
    if not expected or not x_sync_token or not hmac.compare_digest(x_sync_token, expected):
        raise HTTPException(403, "Sync trigger disabled or token invalid")
    return sync_ad()


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/health/detailed")
def health_detailed():
    """Used by deploy/healthcheck.sh and deploy/status.sh.

    Returns DB counters and last sync info so an external watcher can decide
    if the system is healthy without authenticating against the admin app."""
    from sqlalchemy import desc
    from models import SyncLog
    session = Session()
    try:
        emp_total = session.query(Employee).count()
        active = (
            session.query(EmployeePresence)
            .filter(EmployeePresence.is_present.is_(True))
            .count()
        )
        last = (
            session.query(SyncLog)
            .order_by(desc(SyncLog.started_at))
            .first()
        )
        last_d = None
        if last:
            last_d = {
                "started_at":  last.started_at.isoformat() if last.started_at else None,
                "finished_at": last.finished_at.isoformat() if last.finished_at else None,
                "status":      last.status,
                "employees":   last.employees_synced,
                "error":       last.error_text,
            }
        return {
            "ok":              True,
            "employees_total": emp_total,
            "employees_active": active,
            "last_sync":       last_d,
            "ad_configured":   ss.is_ad_configured(session),
        }
    finally:
        session.close()


@app.get("/api/branding")
def public_branding():
    """Public branding info — title + URLs of current logo/favicon."""
    logo = brand.current_file("logo")
    fav  = brand.current_file("favicon")
    return {
        "title": brand.get_title(),
        "logo_url":    "/api/branding/logo"    if logo else None,
        "favicon_url": "/api/branding/favicon" if fav  else None,
    }


# Served with nosniff + a locked-down CSP/sandbox so that even a crafted SVG
# cannot execute script if opened directly. (Uploads are also sanitized.)
_IMG_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "Content-Disposition": "inline",
}


@app.get("/api/branding/logo")
def public_logo():
    p = brand.current_file("logo")
    if not p:
        raise HTTPException(404, "Logo not set")
    return FileResponse(str(p), headers=_IMG_HEADERS)


@app.get("/api/branding/favicon")
def public_favicon():
    p = brand.current_file("favicon")
    if not p:
        raise HTTPException(404, "Favicon not set")
    return FileResponse(str(p), headers=_IMG_HEADERS)
