"""
AD/LDAP synchronisation.

Settings (server, user, password, bases, interval, enabled flag) live in the
SQLite settings table — managed via the admin panel and encrypted at rest.
Each run writes a row into ``sync_logs`` for the admin Journal page.

The legacy module-level constants (LDAP_SERVER / LDAP_USER / LDAP_PASSWORD /
LDAP_BASES) are gone — the values they used to hold were one-time seeded by
``admin.bootstrap`` on first run.
"""
from __future__ import annotations

import logging
import os
import re
import traceback
from datetime import datetime
from typing import Any

log = logging.getLogger("apex.sync")

from ldap3.utils.dn import parse_dn
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from models import Base, Employee, EmployeePresence, SyncLog
from admin import settings_store as ss
from admin.ldap_test import build_connection


DB_PATH = os.getenv("DB_PATH", "sqlite:///employees.db")

engine = create_engine(DB_PATH, connect_args={"check_same_thread": False})
Session = sessionmaker(bind=engine)
Base.metadata.create_all(engine)


# -------- helpers --------

def safe_attr(attrs, key):
    value = attrs.get(key, [""])
    return value[0] if value else ""


def clean_department_name(dept):
    if not dept:
        return ""
    d = str(dept)
    d = d.replace("Депаратмент", "Департамент").replace("Депортамент", "Департамент")
    d = d.replace("Отдле", "Отдел").replace("Отедл", "Отдел")
    d = d.replace("Упровление", "Управление")
    d = re.sub(r"(?i)(Департамент|Отдел|Управление|Сектор|Служба|Филиал|Центр)\s*[-_–—]\s*", r"\1 ", d)
    d = re.sub(r"\s+", " ", d)
    return d.strip(" -_.,;/\\")


def extract_relative_ou_path(dn, base):
    dn_upper = dn.upper()
    base_upper = base.upper()
    if dn_upper.endswith("," + base_upper):
        relative = dn[: -(len(base) + 1)]
    elif dn_upper == base_upper:
        relative = ""
    else:
        relative = dn
    try:
        pairs = parse_dn(relative)
        ou_list = [x[1] for x in pairs if x[0] == "OU"]
        return "/".join(reversed(ou_list)) if ou_list else ""
    except Exception:
        return ""


def extract_cn(dn: str) -> str:
    """AD `manager` attribute is a full DN — pull out the first CN= part."""
    if not dn:
        return ""
    try:
        pairs = parse_dn(dn)
        for pair in pairs:
            k = pair[0]
            v = pair[1]
            if str(k).upper() == "CN":
                return v
    except Exception:
        pass
    return ""


# -------- main entry point --------

def _start_log(session) -> SyncLog:
    log = SyncLog(started_at=datetime.utcnow(), status="running")
    session.add(log)
    session.commit()
    return log


def _finish_log(session, log: SyncLog, *, status: str, employees: int = 0, err: str | None = None):
    log.finished_at = datetime.utcnow()
    log.status = status
    log.employees_synced = employees
    log.error_text = err
    session.add(log)
    session.commit()


def sync_ad() -> dict[str, Any]:
    """Run a full sync cycle. Returns a small summary dict."""
    session = Session()
    log = _start_log(session)
    try:
        cfg = ss.get_ad_config(session)

        if not cfg["enabled"]:
            _finish_log(session, log, status="skipped", err="Sync disabled in admin")
            return {"status": "skipped", "reason": "disabled"}

        if not (cfg["server"] and cfg["user"] and cfg["password"] and cfg["bases"]):
            _finish_log(session, log, status="skipped", err="AD not configured")
            return {"status": "skipped", "reason": "not_configured"}

        conn = build_connection(
            cfg["server"], cfg["user"], cfg["password"],
            start_tls=bool(cfg.get("start_tls")), timeout=15,
        )

        sams_in_ad: set[str] = set()
        processed = 0

        for entry_cfg in cfg["bases"]:
            base = (entry_cfg.get("dn") or "").strip()
            root_label = entry_cfg.get("label") or ""
            if not base:
                continue

            conn.search(
                search_base=base,
                search_filter="(&(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))",
                attributes=[
                    "displayName", "telephoneNumber", "ipPhone", "mail",
                    "title", "department", "userAccountControl",
                    "distinguishedName", "sAMAccountName", "manager",
                ],
            )

            for entry in conn.entries:
                attrs = entry.entry_attributes_as_dict

                uac = attrs.get("userAccountControl", [512])[0]
                is_enabled = not (int(uac) & 2)
                if not is_enabled:
                    continue

                sam = safe_attr(attrs, "sAMAccountName")
                if not sam:
                    continue

                ip_phone = safe_attr(attrs, "ipPhone")
                gen_phone = safe_attr(attrs, "telephoneNumber")
                final_phone = ip_phone if ip_phone else gen_phone

                email = safe_attr(attrs, "mail") or None
                display_name = safe_attr(attrs, "displayName")

                # Only drop accounts without a real name (service / system accounts).
                # People without phone/email come through too — the API will inherit
                # a phone from their manager or department.
                if not display_name:
                    continue

                sams_in_ad.add(sam)
                dn = safe_attr(attrs, "distinguishedName")
                ou_path = extract_relative_ou_path(dn, base)
                full_ou_path = f"{root_label}/{ou_path}" if ou_path else root_label

                raw_dept = safe_attr(attrs, "department")
                clean_dept = clean_department_name(raw_dept)
                if not clean_dept:
                    clean_dept = ou_path.split("/")[-1] if ou_path else "Без отдела"

                manager_dn = safe_attr(attrs, "manager")
                manager_cn = extract_cn(manager_dn) if manager_dn else ""

                emp = session.query(Employee).filter_by(samaccountname=sam).first()
                if not emp:
                    emp = Employee(
                        samaccountname=sam,
                        name=safe_attr(attrs, "displayName"),
                        phone=final_phone,
                        mobile="",
                        email=email,
                        title=safe_attr(attrs, "title"),
                        department=clean_dept,
                        is_enabled=is_enabled,
                        ou_path=full_ou_path,
                        manager=manager_cn,
                        updated_at=datetime.utcnow(),
                    )
                    session.add(emp)
                    session.flush()
                else:
                    emp.name = safe_attr(attrs, "displayName")
                    emp.phone = final_phone
                    emp.mobile = ""
                    emp.email = email
                    emp.title = safe_attr(attrs, "title")
                    emp.department = clean_dept
                    emp.is_enabled = is_enabled
                    emp.ou_path = full_ou_path
                    emp.manager = manager_cn
                    emp.updated_at = datetime.utcnow()
                    session.add(emp)
                    session.flush()

                presence = session.query(EmployeePresence).filter_by(employee_id=emp.id).first()
                if not presence:
                    session.add(EmployeePresence(employee_id=emp.id, is_present=True, updated_at=datetime.utcnow()))
                else:
                    presence.is_present = True
                    presence.updated_at = datetime.utcnow()

                processed += 1

        # Mark anyone we didn't see as absent.
        for presence in session.query(EmployeePresence).filter_by(is_present=True).all():
            emp = session.query(Employee).filter_by(id=presence.employee_id).first()
            if emp and emp.samaccountname not in sams_in_ad:
                presence.is_present = False
                presence.updated_at = datetime.utcnow()

        session.commit()

        try:
            conn.unbind()
        except Exception:
            pass

        _finish_log(session, log, status="success", employees=processed)

        # Best-effort: reconcile phone numbers against FortiVoice. Runs in its
        # own session and writes its own sync_logs row; never fails the AD sync.
        try:
            fv = ss.get_fortivoice_config(session)
            if fv["enabled"] and fv["host"] and fv["user"] and fv["password"]:
                from fortivoice_sync import reconcile as fv_reconcile
                res = fv_reconcile()
                log.info("FortiVoice reconcile: %s", res.get("status"))
        except Exception as e:
            log.warning("FortiVoice reconcile skipped (non-fatal): %s", e)

        return {"status": "success", "employees": processed}

    except Exception as e:
        err_text = f"{type(e).__name__}: {e}\n{traceback.format_exc()}"
        try:
            _finish_log(session, log, status="error", err=err_text)
        except Exception:
            session.rollback()
        return {"status": "error", "error": str(e)}
    finally:
        session.close()


if __name__ == "__main__":
    result = sync_ad()
    print("Sync result:", result)
