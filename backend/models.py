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
