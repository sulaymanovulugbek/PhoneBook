"""
Branding storage — site title, header logo, favicon.

Files are saved under ``backend/branding/`` with deterministic names per slot:
  logo.<ext>     — header logo (any of png/svg/jpg/jpeg/webp/gif)
  favicon.<ext>  — favicon (png/svg/ico/jpeg)
The public API serves them via /api/branding/*. The site title lives as a
plain setting (`branding.title`).
"""
from __future__ import annotations

import re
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


# --- content validation --------------------------------------------------

_SVG_SCRIPT_RE = re.compile(rb"<\s*script\b.*?<\s*/\s*script\s*>", re.I | re.S)
_SVG_ON_ATTR_RE = re.compile(rb"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", re.I)
_SVG_JS_HREF_RE = re.compile(rb"(href|xlink:href)\s*=\s*(\"|')\s*javascript:[^\"']*(\"|')", re.I)
_SVG_EVIL_TAGS_RE = re.compile(rb"<\s*(foreignObject|iframe|embed|object|use)\b", re.I)


def _sniff_matches(ext: str, blob: bytes) -> bool:
    """True if the file's magic bytes are consistent with its extension.
    Prevents e.g. an HTML/script payload being uploaded as `.png`."""
    if not blob:
        return False
    head = blob[:16]
    if ext == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == ".gif":
        return head.startswith((b"GIF87a", b"GIF89a"))
    if ext == ".webp":
        return head[:4] == b"RIFF" and blob[8:12] == b"WEBP"
    if ext == ".ico":
        return head.startswith(b"\x00\x00\x01\x00")
    if ext == ".svg":
        sniff = blob[:512].lstrip().lower()
        return sniff.startswith(b"<?xml") or sniff.startswith(b"<svg") or b"<svg" in sniff
    return False


def _sanitize_svg(blob: bytes) -> bytes:
    """Strip active content from an SVG so it can be served safely as an image."""
    out = _SVG_SCRIPT_RE.sub(b"", blob)
    out = _SVG_ON_ATTR_RE.sub(b"", out)
    out = _SVG_JS_HREF_RE.sub(b"", out)
    out = _SVG_EVIL_TAGS_RE.sub(b"<!-- removed ", out)
    return out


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
    if not _sniff_matches(ext, blob):
        raise ValueError("Содержимое файла не соответствует расширению.")
    if ext == ".svg":
        blob = _sanitize_svg(blob)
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
