"""
FortiVoice ⇆ directory reconciliation.

Runs after an AD sync (or on demand from the admin panel). It pulls provisioned
SIP phones from FortiVoice and reconciles their extensions against the
AD-sourced employees, so the directory shows the *real* internal number and so
mistakes/duplicates are surfaced instead of silently producing wrong data.

Matching strategy (in order), configurable:
  1. by number  — a FortiVoice extension equals an employee's AD phone. Strong.
  2. by name    — the extension's owner display-name equals exactly one
                  employee's name (normalized). Used only when enabled.

Anything that maps ambiguously (one extension → many employees, or one
employee → many extensions) is NOT auto-assigned; it is recorded as a conflict
for a human to resolve. FortiVoice is treated as the source of truth for the
internal number, so a confident match overwrites the AD phone (configurable).
"""
from __future__ import annotations

import json
import logging
import re
import unicodedata
from collections import defaultdict
from datetime import datetime
from typing import Any

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from models import Base, Employee, Extension, SyncLog
from admin import settings_store as ss
from fortivoice import FortiVoiceClient, FortiVoiceError
from sync_ad import DB_PATH

log = logging.getLogger("apex.fortivoice.sync")

engine = create_engine(DB_PATH, connect_args={"check_same_thread": False})
Session = sessionmaker(bind=engine)
Base.metadata.create_all(engine)

_REPORT_CAP = 300  # cap list sizes in the stored JSON report


def _canon_digits(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")


def _norm_name(s: str | None) -> str:
    """Case/space/diacritic-insensitive, token-order-insensitive name key.

    Lowercase FIRST so the allow-list only needs lowercase letters — otherwise
    the Uzbek Cyrillic Қ/Ғ/Ҳ (U+049A/0492/04B2), which NFKD does not decompose,
    would be stripped in ALL-CAPS names and break name matching."""
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = s.lower().replace("ё", "е")
    s = re.sub(r"[^0-9a-zа-яўқғҳ\s]", " ", s, flags=re.UNICODE)
    tokens = sorted(t for t in s.split() if t)
    return " ".join(tokens)


def reconcile() -> dict[str, Any]:
    """Pull FortiVoice devices and reconcile. Returns a summary dict and writes
    a sync_logs row (kind='fortivoice'). Never raises for expected failures."""
    session = Session()
    slog = SyncLog(started_at=datetime.utcnow(), status="running", kind="fortivoice")
    session.add(slog)
    session.commit()

    def finish(status: str, *, matched: int = 0, err: str | None = None, report: dict | None = None):
        slog.finished_at = datetime.utcnow()
        slog.status = status
        slog.employees_synced = matched
        slog.error_text = err
        slog.detail_json = json.dumps(report, ensure_ascii=False) if report else None
        session.add(slog)
        session.commit()

    try:
        cfg = ss.get_fortivoice_config(session)
        if not cfg["enabled"]:
            finish("skipped", err="FortiVoice выключен")
            return {"status": "skipped", "reason": "disabled"}
        if not (cfg["host"] and cfg["user"] and cfg["password"]):
            finish("skipped", err="FortiVoice не настроен")
            return {"status": "skipped", "reason": "not_configured"}

        with FortiVoiceClient(cfg["host"], cfg["user"], cfg["password"],
                              verify_ssl=cfg["verify_ssl"]) as client:
            phones = client.iter_sip_phones()

        report = _reconcile_data(session, phones, cfg)
        session.commit()
        finish("success", matched=report["matched"], report=report)
        return {"status": "success", **report}

    except FortiVoiceError as e:
        session.rollback()
        finish("error", err=str(e))
        return {"status": "error", "error": str(e)}
    except Exception as e:  # pragma: no cover
        session.rollback()
        log.exception("FortiVoice reconcile failed")
        finish("error", err=f"{type(e).__name__}: {e}")
        return {"status": "error", "error": str(e)}
    finally:
        session.close()


def _reconcile_data(session, phones: list[dict], cfg: dict) -> dict[str, Any]:
    match_by_name = cfg["match_by_name"]
    overwrite = cfg["overwrite_ad_phone"]

    phones_with_ext = [p for p in phones if p.get("extension")]

    employees = session.query(Employee).all()
    num_idx: dict[str, list[Employee]] = defaultdict(list)
    name_idx: dict[str, list[Employee]] = defaultdict(list)
    for e in employees:
        d = _canon_digits(e.phone)
        if d:
            num_idx[d].append(e)
        nk = _norm_name(e.name)
        if nk:
            name_idx[nk].append(e)

    # --- pass 1: candidate match per extension ---
    ambiguous: list[dict] = []
    unmatched: list[dict] = []
    # ext -> (employee, method)
    provisional: dict[str, tuple[Employee, str]] = {}
    for p in phones_with_ext:
        ext = p["extension"]
        ec = _canon_digits(ext)
        by_num = num_idx.get(ec, []) if ec else []
        if len(by_num) == 1:
            provisional[ext] = (by_num[0], "extension")
            continue
        if len(by_num) > 1:
            ambiguous.append({"extension": ext, "name": p["display_name"],
                              "reason": "несколько сотрудников с этим номером в AD",
                              "candidates": [e.name for e in by_num][:8]})
            continue
        if match_by_name and p["display_name"]:
            by_name = name_idx.get(_norm_name(p["display_name"]), [])
            if len(by_name) == 1:
                provisional[ext] = (by_name[0], "name")
                continue
            if len(by_name) > 1:
                ambiguous.append({"extension": ext, "name": p["display_name"],
                                  "reason": "несколько сотрудников с таким именем",
                                  "candidates": [e.name for e in by_name][:8]})
                continue
        unmatched.append({"extension": ext, "name": p["display_name"]})

    # --- pass 2: one employee mapped to many extensions -> keep the best ---
    emp_exts: dict[int, list[str]] = defaultdict(list)
    for ext, (emp, _m) in provisional.items():
        emp_exts[emp.id].append(ext)

    reg_by_ext = {p["extension"]: p["registered"] for p in phones_with_ext}
    conflicts: list[dict] = []
    assigned: dict[str, tuple[Employee, str]] = {}   # ext -> (emp, method) final
    dropped_conflict: set[str] = set()               # extensions we won't link

    for emp_id, exts in emp_exts.items():
        if len(exts) == 1:
            assigned[exts[0]] = provisional[exts[0]]
            continue
        # prefer a registered device, then the numerically smallest extension
        best = sorted(exts, key=lambda x: (0 if reg_by_ext.get(x) else 1, _canon_digits(x)))[0]
        emp = provisional[best][0]
        assigned[best] = provisional[best]
        for other in exts:
            if other != best:
                dropped_conflict.add(other)
        conflicts.append({
            "employee": emp.name, "employee_id": emp.id,
            "extensions": exts, "kept": best,
            "reason": "сотрудник сопоставлен с несколькими добавочными",
        })

    # --- persist extensions (all with a number, matched or not) ---
    seen_numbers: set[str] = set()
    ad_mismatch: list[dict] = []
    for p in phones_with_ext:
        ext = p["extension"]
        seen_numbers.add(ext)
        row = session.query(Extension).filter_by(number=ext).first()
        if not row:
            row = Extension(number=ext, source="fortivoice")
            session.add(row)
        row.display_name = p["display_name"]
        row.mac = p["mac"]
        row.device_ip = p["device_ip"]
        row.phone_type = p["phone_type"]
        row.registered = bool(p["registered"])
        row.source = "fortivoice"
        row.seen_at = datetime.utcnow()

        conflict_note = None
        if ext in assigned:
            emp, method = assigned[ext]
            row.employee_id = emp.id
            row.match_method = method
            ad_phone = _canon_digits(emp.phone)
            if ad_phone and ad_phone != _canon_digits(ext):
                conflict_note = f"AD телефон {emp.phone} ≠ добавочный FortiVoice {ext}"
                ad_mismatch.append({"employee": emp.name, "ad_phone": emp.phone, "extension": ext})
        elif ext in dropped_conflict:
            row.employee_id = None
            row.match_method = "conflict"
            conflict_note = "дубликат: сотрудник уже сопоставлен с другим добавочным"
        else:
            # ambiguous or unmatched
            row.employee_id = None
            row.match_method = "ambiguous" if any(a["extension"] == ext for a in ambiguous) else None
        row.conflict = conflict_note

    # --- delete FortiVoice extensions no longer present on the PBX ---
    stale_q = session.query(Extension).filter(Extension.source == "fortivoice")
    if seen_numbers:
        stale_q = stale_q.filter(~Extension.number.in_(list(seen_numbers)))
    # (no seen_numbers → every fortivoice extension is stale → delete all)
    for row in stale_q.all():
        session.delete(row)

    # --- update employees' confirmed extension ---
    assigned_emp_ids = {emp.id for (emp, _m) in assigned.values()}
    for ext, (emp, method) in assigned.items():
        emp.fortivoice_matched_by = method
        # Honour overwrite_ad_phone: when disabled, keep the AD number on the
        # card for anyone who already has one — only fill FortiVoice's extension
        # where AD has no number. When enabled, FortiVoice always wins.
        if overwrite or not (emp.phone or "").strip():
            emp.fortivoice_ext = ext
        else:
            emp.fortivoice_ext = None  # AD phone wins for display
    # clear employees who previously had an extension but no longer match
    for e in employees:
        if e.fortivoice_ext and e.id not in assigned_emp_ids:
            e.fortivoice_ext = None
            e.fortivoice_matched_by = None

    return {
        "pulled_devices": len(phones),
        "with_extension": len(phones_with_ext),
        "matched": len(assigned),
        "ambiguous": len(ambiguous),
        "conflicts": len(conflicts) + len(ad_mismatch),
        "unmatched_extensions": len(unmatched),
        "overwrite_ad_phone": overwrite,
        "details": {
            "ambiguous": ambiguous[:_REPORT_CAP],
            "duplicate_employee": conflicts[:_REPORT_CAP],
            "ad_mismatch": ad_mismatch[:_REPORT_CAP],
            "unmatched_extensions": unmatched[:_REPORT_CAP],
        },
    }
