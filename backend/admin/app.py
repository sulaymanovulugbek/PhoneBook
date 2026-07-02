"""
Admin app — runs on :8001 by default.
Mounts:
  /admin/api/*  — JSON endpoints (see routes.py)
  /admin/       — static SPA (HTML/CSS/JS, no build step)
"""
from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, FileResponse
from fastapi.staticfiles import StaticFiles

from .db import SessionLocal
from . import bootstrap as bs
from .routes import router as api_router


HERE = Path(__file__).resolve().parent
STATIC_DIR = HERE / "static"

# Admin app is same-origin (SPA + API). CSP is strict — the SPA is vanilla JS
# with a small inline theme-guard in admin.html, so 'unsafe-inline' is needed
# for style/script but no external origins are allowed.
_CSP = (
    "default-src 'self'; "
    "img-src 'self' data: blob:; "
    "style-src 'self' 'unsafe-inline'; "
    "script-src 'self' 'unsafe-inline'; "
    "connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
)

app = FastAPI(title="ApexBank Directory · Admin", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("Content-Security-Policy", _CSP)
    resp.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    return resp


@app.on_event("startup")
def _startup() -> None:
    db = SessionLocal()
    try:
        result = bs.run_all(db)
        if result.get("seeded_admin"):
            print("[admin] Администратор создан из ADMIN_BOOTSTRAP_* переменных окружения.")
        elif not bs.has_any_admin(db):
            print("[admin] Администраторов нет — откройте /admin/ и пройдите первичную настройку.")
        if result.get("seeded_ad"):
            print("[admin] AD/LDAP настройки загружены из AD_SEED_* (encrypted в SQLite).")
    finally:
        db.close()


app.include_router(api_router, prefix="/admin/api")

# Static SPA
if STATIC_DIR.exists():
    app.mount("/admin/static", StaticFiles(directory=str(STATIC_DIR)), name="admin_static")


@app.get("/", include_in_schema=False)
def root_redirect():
    return RedirectResponse(url="/admin/")


@app.get("/admin", include_in_schema=False)
@app.get("/admin/", include_in_schema=False)
def admin_index():
    idx = STATIC_DIR / "admin.html"
    if idx.exists():
        return FileResponse(str(idx))
    return {"error": "admin.html not found", "path": str(idx)}


@app.get("/healthz", include_in_schema=False)
def healthz():
    return {"ok": True}
