from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.ext.declarative import declarative_base
from datetime import datetime

Base = declarative_base()


class Employee(Base):
    __tablename__ = "employees"
    id = Column(Integer, primary_key=True, autoincrement=True)
    samaccountname = Column(String, unique=True, index=True)
    name = Column(String)
    phone = Column(String)
    mobile = Column(String)
    email = Column(String, nullable=True)
    title = Column(String)
    department = Column(String)
    is_enabled = Column(Boolean, default=True)
    updated_at = Column(DateTime, default=datetime.utcnow)
    ou_path = Column(String)
    manager = Column(String, nullable=True)  # CN of manager (from AD `manager` attribute)
    # Extension confirmed against FortiVoice (authoritative internal number).
    # Set by sync_ad.reconcile_fortivoice(); NULL when no confident match.
    fortivoice_ext = Column(String, nullable=True)
    fortivoice_matched_by = Column(String, nullable=True)  # extension | name | email | manual


class EmployeePresence(Base):
    __tablename__ = "employee_presence"
    id = Column(Integer, primary_key=True, autoincrement=True)
    employee_id = Column(Integer, ForeignKey("employees.id"), nullable=False)
    is_present = Column(Boolean, default=True)
    updated_at = Column(DateTime, default=datetime.utcnow)


# =====================================================================
# Admin / settings / sync log
# =====================================================================

class Setting(Base):
    """
    Key/value config store. `value` is JSON text. Sensitive fields are
    encrypted at rest with Fernet and `is_encrypted=True`; the value is
    then base64 ciphertext.
    """
    __tablename__ = "settings"
    key = Column(String, primary_key=True)
    value = Column(Text)
    is_encrypted = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class AdminUser(Base):
    __tablename__ = "admin_users"
    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(String, unique=True, nullable=False, index=True)
    password_hash = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    last_login_at = Column(DateTime, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)


class AdminSession(Base):
    __tablename__ = "admin_sessions"
    token = Column(String, primary_key=True)
    user_id = Column(Integer, ForeignKey("admin_users.id"), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    last_seen_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ip = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)


class SyncLog(Base):
    __tablename__ = "sync_logs"
    id = Column(Integer, primary_key=True, autoincrement=True)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    finished_at = Column(DateTime, nullable=True)
    status = Column(String, default="running", nullable=False)  # running | success | error | skipped
    employees_synced = Column(Integer, default=0, nullable=False)
    error_text = Column(Text, nullable=True)
    kind = Column(String, default="ad", nullable=False)  # ad | fortivoice
    detail_json = Column(Text, nullable=True)            # JSON summary (fortivoice reconcile report)


# =====================================================================
# FortiVoice: extensions and ring groups
# =====================================================================

class Extension(Base):
    """A phone extension observed on FortiVoice (via DeviceSip_phone) or entered
    manually. FortiVoice is the source of truth for the *actual* internal number.
    Linked to an Employee once a confident match is found."""
    __tablename__ = "extensions"
    id = Column(Integer, primary_key=True, autoincrement=True)
    number = Column(String, unique=True, index=True, nullable=False)  # associated_number
    display_name = Column(String)                # associated_display_name (owner as PBX knows them)
    mac = Column(String)                         # mkey
    device_ip = Column(String)
    phone_type = Column(String)                  # e.g. FortiFone-175
    registered = Column(Boolean, default=False)  # registration_status == 1
    source = Column(String, default="fortivoice", nullable=False)  # fortivoice | manual
    employee_id = Column(Integer, ForeignKey("employees.id"), nullable=True)
    match_method = Column(String, nullable=True)     # extension | name | email | manual | ambiguous
    conflict = Column(String, nullable=True)         # human-readable conflict note, if any
    seen_at = Column(DateTime, default=datetime.utcnow)  # last time PBX reported it
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class RingGroup(Base):
    """A FortiVoice ring/hunt group. The REST API cannot expose these, so they
    are entered manually or via CSV import in the admin panel."""
    __tablename__ = "ring_groups"
    id = Column(Integer, primary_key=True, autoincrement=True)
    number = Column(String, unique=True, index=True, nullable=False)  # e.g. "404"
    name = Column(String, nullable=False)        # e.g. "ITSupport"
    ring_type = Column(String, nullable=True)    # e.g. "Local"
    description = Column(String, nullable=True)
    source = Column(String, default="manual", nullable=False)  # manual | csv
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class RingGroupMember(Base):
    __tablename__ = "ring_group_members"
    id = Column(Integer, primary_key=True, autoincrement=True)
    ring_group_id = Column(Integer, ForeignKey("ring_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    extension = Column(String, nullable=True)    # member extension number (resolved to employee at read time)
    label = Column(String, nullable=True)        # fallback label when no extension/employee match
    position = Column(Integer, default=0)        # order within the group
