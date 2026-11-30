"""Storage for accounts and the sign-in audit log.

SQLite is used by default so the server runs with no extra setup. Set AUTH_DATABASE_URL to a PostgreSQL URL for production.
"""
import os
import secrets
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from sqlalchemy import Boolean, DateTime, Float, Integer, String, UniqueConstraint, create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

DATA_DIR = Path(__file__).resolve().parents[1] / "data"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class AuthBase(DeclarativeBase):
    pass


class User(AuthBase):
    __tablename__ = "auth_users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    login_id: Mapped[str] = mapped_column(String(120), unique=True, index=True)  # email (lower case) or staff ID (upper case)
    name: Mapped[str] = mapped_column(String(120))
    title: Mapped[str] = mapped_column(String(120), default="")
    role: Mapped[str] = mapped_column(String(20))  # citizen | field | supervisor | admin
    pw_hash: Mapped[str] = mapped_column(String(300))
    email: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)  # optional, used only for password recovery
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    must_change: Mapped[bool] = mapped_column(Boolean, default=False)
    failed: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    session_version: Mapped[int] = mapped_column(Integer, default=1)
    last_sign_in: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditLog(AuthBase):
    __tablename__ = "auth_audit"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    login_id: Mapped[str] = mapped_column(String(120))
    event: Mapped[str] = mapped_column(String(40))
    detail: Mapped[str] = mapped_column(String(300), default="")


def _add_missing_columns(engine: Engine) -> None:
    """Databases created by an earlier version get the new email column."""
    from sqlalchemy import inspect, text
    cols = {c["name"] for c in inspect(engine).get_columns("auth_users")}
    if "email" not in cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE auth_users ADD COLUMN email VARCHAR(200)"))


@lru_cache(maxsize=1)
def get_auth_engine() -> Engine:
    url = os.getenv("AUTH_DATABASE_URL")
    if url and url.startswith(("postgres://", "postgresql://")):  # hosts hand out plain postgres:// URLs
        url = "postgresql+psycopg://" + url.split("://", 1)[1]
    if not url:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        url = f"sqlite:///{DATA_DIR / 'jalsetu_auth.db'}"
    kwargs = {"connect_args": {"check_same_thread": False}} if url.startswith("sqlite") else {"pool_pre_ping": True}
    engine = create_engine(url, **kwargs)
    AuthBase.metadata.create_all(engine)
    _add_missing_columns(engine)
    return engine


def session_factory() -> sessionmaker[Session]:
    return sessionmaker(get_auth_engine(), expire_on_commit=False)


def get_secret() -> str:
    """Secret used to sign session cookies: AUTH_SECRET, or a random one saved next to the database (never committed)."""
    env = os.getenv("AUTH_SECRET")
    if env:
        return env
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path = DATA_DIR / ".auth_secret"
    if not path.exists():
        path.write_text(secrets.token_hex(32))
        try:
            path.chmod(0o600)
        except OSError:
            pass
    return path.read_text().strip()


class Segment(AuthBase):
    """A pipe segment with a sensing node at each end."""
    __tablename__ = "pipe_segments"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), default="")
    age_years: Mapped[float] = mapped_column(Float, default=0.0)
    material: Mapped[str] = mapped_column(String(60), default="")
    reports: Mapped[int] = mapped_column(Integer, default=0)  # open citizen reports at this location
    dq_base: Mapped[float | None] = mapped_column(Float, nullable=True)  # baseline imbalance, L/min
    p_base: Mapped[float | None] = mapped_column(Float, nullable=True)   # baseline mean pressure, bar


class Reading(AuthBase):
    """One validated, source-tagged sensor reading. (device_id, seq) is unique so a repeat is detected."""
    __tablename__ = "sensor_readings"
    __table_args__ = (UniqueConstraint("device_id", "seq", name="uq_device_seq"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    segment_id: Mapped[str] = mapped_column(String(40), index=True)
    device_id: Mapped[str] = mapped_column(String(60), index=True)
    position: Mapped[str] = mapped_column(String(8))  # inlet | outlet
    seq: Mapped[int] = mapped_column(Integer)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    flow_lpm: Mapped[float] = mapped_column(Float)
    pressure_bar: Mapped[float] = mapped_column(Float)
    source: Mapped[str] = mapped_column(String(12), default="sensor")  # sensor | simulated
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WorkOrder(AuthBase):
    """A field work order assigned by a supervisor or administrator."""
    __tablename__ = "work_orders"
    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    zone: Mapped[str] = mapped_column(String(120), default="")
    assigned_to: Mapped[str] = mapped_column(String(120), default="")  # display name
    employee_id: Mapped[str] = mapped_column(String(120), index=True)  # staff ID of the assignee
    due: Mapped[str] = mapped_column(String(40), default="")
    status: Mapped[str] = mapped_column(String(20), default="Assigned")
    progress: Mapped[int] = mapped_column(Integer, default=0)
    report: Mapped[str] = mapped_column(String(2000), default="")
    remarks: Mapped[str] = mapped_column(String(2000), default="")
    priority: Mapped[str] = mapped_column(String(12), default="Routine")
    created_by: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class PasswordReset(AuthBase):
    """A single-use password reset link. Only a hash of the token is stored."""
    __tablename__ = "password_resets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(Integer, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
