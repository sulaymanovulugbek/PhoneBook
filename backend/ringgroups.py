"""
Ring-group helpers shared by the public API and the admin app.

FortiVoice ring/hunt groups cannot be read via the REST API, so they are
entered manually or via CSV import (admin panel). Here we resolve each member
extension to a directory employee for display: first via the reconciled
`extensions` table, then via an employee's confirmed FortiVoice extension, then
via the raw AD phone number.
"""
from __future__ import annotations

import re

from sqlalchemy.orm import Session

from models import Employee, EmployeePresence, Extension, RingGroup, RingGroupMember


def _canon(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")


def _employee_brief(e: Employee, phone_hint: str) -> dict:
    phone = (e.fortivoice_ext or "").strip() or (e.phone or "").strip() or phone_hint
    return {
        "id": e.id,
        "name": e.name,
        "title": e.title,
        "department": e.department,
        "phone": phone,
        "is_enabled": e.is_enabled,
    }


def _build_indexes(session: Session):
    # Only resolve to CURRENTLY PRESENT employees — the rest of the public API
    # (/api/employees/, /api/ou-tree/) hides absent/departed people, and this
    # endpoint is unauthenticated, so it must not leak them either.
    present_ids = {
        p.employee_id for p in
        session.query(EmployeePresence).filter(EmployeePresence.is_present.is_(True))
    }

    ext_owner: dict[str, Employee] = {}
    rows = (
        session.query(Extension, Employee)
        .join(Employee, Extension.employee_id == Employee.id)
        .all()
    )
    for ext, emp in rows:
        if ext.number and emp.id in present_ids:
            ext_owner[ext.number] = emp

    by_fv: dict[str, Employee] = {}
    by_num: dict[str, Employee] = {}
    for e in session.query(Employee).all():
        if e.id not in present_ids:
            continue
        if e.fortivoice_ext:
            by_fv[e.fortivoice_ext.strip()] = e
        d = _canon(e.phone)
        if d and d not in by_num:
            by_num[d] = e
    return ext_owner, by_fv, by_num


def _resolve(ext: str | None, ext_owner, by_fv, by_num):
    if not ext:
        return None
    ext = ext.strip()
    emp = ext_owner.get(ext) or by_fv.get(ext) or by_num.get(_canon(ext))
    return _employee_brief(emp, ext) if emp else None


def serialize_all(session: Session) -> list[dict]:
    ext_owner, by_fv, by_num = _build_indexes(session)
    groups = session.query(RingGroup).order_by(RingGroup.number.asc()).all()
    out: list[dict] = []
    for g in groups:
        members = (
            session.query(RingGroupMember)
            .filter(RingGroupMember.ring_group_id == g.id)
            .order_by(RingGroupMember.position.asc(), RingGroupMember.id.asc())
            .all()
        )
        m_out = []
        matched = 0
        for m in members:
            emp = _resolve(m.extension, ext_owner, by_fv, by_num)
            if emp:
                matched += 1
            m_out.append({
                "extension": m.extension,
                "label": m.label,
                "employee": emp,
            })
        out.append({
            "id": g.id,
            "number": g.number,
            "name": g.name,
            "ring_type": g.ring_type,
            "description": g.description,
            "source": g.source,
            "member_count": len(m_out),
            "matched_count": matched,
            "members": m_out,
        })
    return out
