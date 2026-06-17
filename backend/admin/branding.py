"""
Branding storage — site title, header logo, favicon.

Files are saved under ``backend/branding/`` with deterministic names per slot:
  logo.<ext>     — header logo (any of png/svg/jpg/jpeg/webp/gif)
  favicon.<ext>  — favicon (png/svg/ico/jpeg)
The public API serves them via /api/branding/*. The site title lives as a
plain setting (`branding.title`).
"""
from __future__ import annotations

from pathlib import Path
from typing import Optional

from .db import SessionLocal
from . import settings_store as ss

HERE = Path(__file__).resolve().parent.parent
BRANDING_DIR = HERE / "branding"
BRANDING_DIR.mkdir(parents=True, exist_ok=True)

# Allowed by slot (case-insensitive)
ALLOWED_EXT = {
    "logo":    {".png", ".svg", ".jpg", ".jpeg", ".webp", ".gif"},
    "favicon": {".png", ".svg", ".jpg", ".jpeg", ".ico"},
}

MAX_SIZE = 5 * 1024 * 1024  # 5 MB


def _slot_dir(slot: str) -> Path:
    p = BRANDING_DIR / slot
    p.mkdir(parents=True, exist_ok=True)
    return p


def current_file(slot: str) -> Optional[Path]:
    """Return the currently active file in the slot (if any)."""
    d = _slot_dir(slot)
    files = sorted(p for p in d.iterdir() if p.is_file())
    return files[0] if files else None


def replace_file(slot: str, original_filename: str, blob: bytes) -> Path:
    """Replace any existing file in the slot with a new one. Returns saved path."""
    ext = Path(original_filename).suffix.lower()
    allowed = ALLOWED_EXT.get(slot, set())
    if ext not in allowed:
        raise ValueError(
            f"Расширение {ext or '(нет)'} не поддерживается. "
            f"Разрешено: {', '.join(sorted(allowed))}"
        )
    if len(blob) > MAX_SIZE:
        raise ValueError(
            f"Файл слишком большой ({len(blob) / 1024 / 1024:.1f} MB). "
            f"Лимит: {MAX_SIZE // (1024 * 1024)} MB."
        )
    d = _slot_dir(slot)
    # Wipe any old files in the slot — only one per slot.
    for old in d.iterdir():
        try: old.unlink()
        except Exception: pass
    target = d / f"{slot}{ext}"
    target.write_bytes(blob)
    return target


def delete_file(slot: str) -> bool:
    """Drop the file in the slot. Returns True if anything was removed."""
    d = _slot_dir(slot)
    removed = False
    for p in d.iterdir():
        try:
            p.unlink()
            removed = True
        except Exception:
            pass
    return removed


def get_title() -> str:
    s = SessionLocal()
    try:
        v = ss.get(s, "branding.title")
        return str(v) if v else "ApexBank"
    finally:
        s.close()


def set_title(title: str) -> None:
    s = SessionLocal()
    try:
        ss.set_(s, "branding.title", str(title).strip() or "ApexBank")
        s.commit()
    finally:
        s.close()
