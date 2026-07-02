"""
Shared SQLAlchemy engine/session factory for admin code.
Reuses the same SQLite file used by the public API.
"""
from __future__ import annotations

import os
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from models import Base

DB_PATH = os.getenv("DB_PATH", "sqlite:///employees.db")

engine = create_engine(DB_PATH, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

# Create any missing tables (admin tables added after the original schema).
Base.metadata.create_all(engine)


def _ensure_column(table: str, column: str, ddl_type: str) -> None:
    """Idempotent SQLite ADD COLUMN — SQLAlchemy doesn't auto-migrate."""
    insp = inspect(engine)
    if not insp.has_table(table):
        return
    cols = {c["name"] for c in insp.get_columns(table)}
    if column in cols:
        return
    with engine.begin() as conn:
        conn.execute(text(f'ALTER TABLE "{table}" ADD COLUMN "{column}" {ddl_type}'))


# Lazy schema migrations for columns added after the initial release.
_ensure_column("employees", "manager", "TEXT")
_ensure_column("employees", "fortivoice_ext", "TEXT")
_ensure_column("employees", "fortivoice_matched_by", "TEXT")
_ensure_column("sync_logs", "kind", "TEXT DEFAULT 'ad'")
_ensure_column("sync_logs", "detail_json", "TEXT")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
