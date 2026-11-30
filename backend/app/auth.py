"""Server-side sign-in, sign-up and account administration.

Security model
- Passwords are hashed with Argon2id. Plain passwords are never stored or logged.
- A session is a signed, HttpOnly cookie. It expires after 8 hours, or after 20 minutes without activity.
- The role always comes from the account stored on the server. The login "portal" tab (public / staff / admin) is only checked
  against that role; choosing a different tab never changes what an account can do.
- Public sign-up can only create citizen accounts. Staff and administrator accounts are created by an administrator.
- 5 wrong passwords lock the account for a while. Failed attempts per IP address are also limited.
- Every sign-in event and account change is written to the audit log.
"""
import logging
import os
import re
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth_db import AuditLog, User, get_auth_engine, get_secret, session_factory, utcnow

log = logging.getLogger("jalsetu.auth")

COOKIE = "jalsetu_session"
SESSION_MAX_AGE = 8 * 60 * 60
IDLE_LIMIT = 20 * 60
MAX_ATTEMPTS = int(os.getenv("AUTH_MAX_ATTEMPTS", "5"))
LOCK_SECONDS = int(os.getenv("AUTH_LOCK_SECONDS", "300"))
IP_FAIL_LIMIT, IP_FAIL_WINDOW = 20, 10 * 60
IP_SIGNUP_LIMIT, IP_SIGNUP_WINDOW = 10, 60 * 60

ROLES = ("citizen", "field", "supervisor", "admin")
ROLE_PORTAL = {"citizen": "public", "field": "staff", "supervisor": "staff", "admin": "admin"}
PORTAL_TAB = {"public": "Citizen", "staff": "Staff", "admin": "Administrator"}
ROLE_TITLE = {"citizen": "Citizen", "field": "Field employee", "supervisor": "Supervisor", "admin": "Administrator"}
ID_PREFIX = {"field": "EMP", "supervisor": "SUP", "admin": "ADM"}
COMMON_PASSWORDS = {"password", "password1", "12345678", "123456789", "qwerty123", "qwertyuiop", "iloveyou1", "admin123", "welcome1"}

_hasher = PasswordHasher()
_DUMMY_HASH = _hasher.hash("not-a-real-password")  # spent on unknown IDs so response time does not reveal which IDs exist
_ip_fails: dict[str, deque[float]] = defaultdict(deque)
_ip_signups: dict[str, deque[float]] = defaultdict(deque)

router = APIRouter(prefix="/api/auth", tags=["auth"])
admin_router = APIRouter(prefix="/api/admin", tags=["admin"])


# ---------- helpers ----------
STAFF_ID = re.compile(r"[A-Za-z]{2,5}-\d{3,6}")
USER_ID = re.compile(r"[a-z0-9][a-z0-9._-]{3,29}")


def normalize_id(value: str) -> str:
    """Staff IDs such as EMP-0007 are upper case; citizen user IDs (and older email logins) are lower case."""
    t = value.strip()
    return t.upper() if STAFF_ID.fullmatch(t) else t.lower()


def is_user_id(value: str) -> bool:
    """A citizen's chosen ID: 4 to 30 letters, digits, dot, dash or underscore. It cannot look like a staff ID."""
    return bool(USER_ID.fullmatch(value)) and not STAFF_ID.fullmatch(value)


def is_email(value: str) -> bool:
    return bool(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]{2,}", value.strip())) and len(value) <= 120


def password_problem(pw: str, login_id: str) -> str:
    if len(pw) < 8:
        return "Use at least 8 characters."
    if len(pw) > 128:
        return "Use at most 128 characters."
    if not re.search(r"[A-Za-z]", pw) or not re.search(r"\d", pw):
        return "Include at least one letter and one number."
    if pw.lower() in COMMON_PASSWORDS:
        return "That password is too common."
    local = login_id.split("@")[0].lower()
    if len(local) > 2 and local in pw.lower():
        return "The password should not contain your user ID."
    return ""


def aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@lru_cache(maxsize=1)
def _factory():
    return session_factory()


def get_db():
    with _factory()() as db:
        yield db


def audit(db: Session, login_id: str, event: str, detail: str = "") -> None:
    db.add(AuditLog(login_id=login_id, event=event, detail=detail[:300]))


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _hit(bucket: dict[str, deque[float]], ip: str, window: int) -> int:
    q = bucket[ip]
    now = time.time()
    while q and now - q[0] > window:
        q.popleft()
    return len(q)


def user_out(u: User) -> dict:
    return {
        "id": u.login_id, "name": u.name, "title": u.title, "role": u.role, "disabled": u.disabled,
        "lastSignIn": aware(u.last_sign_in).isoformat() if u.last_sign_in else None, "mustChange": u.must_change, "hasEmail": bool(u.email),
    }


# ---------- sessions ----------
def _serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(get_secret(), salt="jalsetu-session")


def issue_cookie(response: Response, user: User) -> None:
    token = _serializer().dumps({"u": user.id, "v": user.session_version, "s": int(time.time())})
    response.set_cookie(
        COOKIE, token, max_age=SESSION_MAX_AGE, httponly=True, samesite="lax",
        secure=os.getenv("AUTH_COOKIE_SECURE", "false").lower() == "true", path="/",
    )


def _user_from_cookie(request: Request, db: Session) -> tuple[User | None, str]:
    """Returns (user, reason). reason is '' when the session is valid, else 'none', 'expired' or 'invalid'."""
    token = request.cookies.get(COOKIE)
    if not token:
        return None, "none"
    try:
        data = _serializer().loads(token, max_age=SESSION_MAX_AGE)
    except SignatureExpired:
        return None, "expired"
    except BadSignature:
        return None, "invalid"
    if time.time() - int(data.get("s", 0)) > IDLE_LIMIT:
        return None, "expired"
    user = db.get(User, data.get("u"))
    if user is None or user.disabled or user.session_version != data.get("v"):
        return None, "invalid"
    return user, ""


def current_user(request: Request, response: Response, db: Session = Depends(get_db)) -> User:
    user, reason = _user_from_cookie(request, db)
    if user is None:
        raise HTTPException(401, "Session expired. Sign in again." if reason == "expired" else "Sign in required.")
    issue_cookie(response, user)  # slide the idle window forward
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Administrator access required.")
    return user


# ---------- request bodies ----------
class LoginIn(BaseModel):
    identifier: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=200)
    portal: str | None = Field(default=None, pattern="^(public|staff|admin)$")


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    user_id: str = Field(min_length=4, max_length=30)
    password: str = Field(min_length=1, max_length=200)
    email: str | None = Field(default=None, max_length=200)


class ChangePasswordIn(BaseModel):
    current: str = Field(min_length=1, max_length=200)
    new: str = Field(min_length=1, max_length=200)


class CreateUserIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    role: str = Field(pattern="^(field|supervisor|admin)$")
    title: str = Field(default="", max_length=120)
    id: str | None = Field(default=None, max_length=120)
    password: str = Field(min_length=1, max_length=200)


class DisableIn(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    disabled: bool


class ResetIn(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=200)


# ---------- public endpoints ----------
@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    if _hit(_ip_signups, ip, IP_SIGNUP_WINDOW) >= IP_SIGNUP_LIMIT:
        raise HTTPException(429, "Too many sign-ups from this network. Try again later.")
    login_id = normalize_id(body.user_id)
    if not is_user_id(login_id):
        raise HTTPException(422, "Choose a user ID of 4 to 30 letters, digits, dots, dashes or underscores.")
    problem = password_problem(body.password, login_id)
    if problem:
        raise HTTPException(422, problem)
    if db.scalar(select(User).where(User.login_id == login_id)):
        raise HTTPException(409, "That user ID is already taken. Choose another or sign in.")
    email = (body.email or "").strip().lower() or None
    if email and not is_email(email):
        raise HTTPException(422, "Enter a valid email address, or leave it empty.")
    user = User(login_id=login_id, name=body.name.strip(), title=ROLE_TITLE["citizen"], role="citizen",
                pw_hash=_hasher.hash(body.password), email=email, last_sign_in=utcnow())
    db.add(user)
    audit(db, login_id, "Account created", "Citizen sign-up")
    audit(db, login_id, "Signed in", "After sign-up")
    db.commit()
    _ip_signups[ip].append(time.time())
    issue_cookie(response, user)
    return user_out(user)


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    if _hit(_ip_fails, ip, IP_FAIL_WINDOW) >= IP_FAIL_LIMIT:
        raise HTTPException(429, "Too many failed attempts from this network. Try again in a few minutes.")
    login_id = normalize_id(body.identifier)
    generic = HTTPException(401, "ID or password is incorrect.")  # same message for unknown ID and wrong password
    user = db.scalar(select(User).where(User.login_id == login_id))
    if user is None:
        try:
            _hasher.verify(_DUMMY_HASH, body.password)
        except (VerifyMismatchError, InvalidHashError):
            pass
        _ip_fails[ip].append(time.time())
        audit(db, login_id[:120], "Failed attempt", "Unknown ID")
        db.commit()
        raise generic
    now = utcnow()
    locked = aware(user.locked_until)
    if locked and locked > now:
        wait = int((locked - now).total_seconds()) + 1
        audit(db, login_id, "Locked", "Attempt while locked")
        db.commit()
        raise HTTPException(423, f"Too many failed attempts. Try again in {wait} seconds.")
    try:
        _hasher.verify(user.pw_hash, body.password)
    except (VerifyMismatchError, InvalidHashError):
        user.failed += 1
        _ip_fails[ip].append(time.time())
        if user.failed >= MAX_ATTEMPTS:
            user.failed = 0
            user.locked_until = now + timedelta(seconds=LOCK_SECONDS)
            audit(db, login_id, "Locked", f"{MAX_ATTEMPTS} wrong passwords")
        else:
            audit(db, login_id, "Failed attempt", "Wrong password")
        db.commit()
        raise generic
    if user.disabled:
        audit(db, login_id, "Failed attempt", "Disabled account")
        db.commit()
        raise HTTPException(403, "This account has been disabled. Contact an administrator.")
    portal = ROLE_PORTAL[user.role]
    if body.portal and body.portal != portal:
        audit(db, login_id, "Failed attempt", f"Wrong portal ({body.portal})")
        db.commit()
        raise HTTPException(403, f"This account cannot sign in here. Use the “{PORTAL_TAB[portal]}” tab.")
    user.failed = 0
    user.locked_until = None
    user.last_sign_in = now
    if _hasher.check_needs_rehash(user.pw_hash):
        user.pw_hash = _hasher.hash(body.password)
    audit(db, login_id, "Signed in")
    db.commit()
    issue_cookie(response, user)
    return user_out(user)


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    user, _ = _user_from_cookie(request, db)
    if user:
        audit(db, user.login_id, "Signed out")
        db.commit()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.post("/change-password")
def change_password(body: ChangePasswordIn, response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        _hasher.verify(user.pw_hash, body.current)
    except (VerifyMismatchError, InvalidHashError):
        audit(db, user.login_id, "Failed attempt", "Wrong current password on change")
        db.commit()
        raise HTTPException(403, "Current password is incorrect.")
    problem = password_problem(body.new, user.login_id)
    if problem:
        raise HTTPException(422, problem)
    if body.new == body.current:
        raise HTTPException(422, "Choose a password different from the current one.")
    user.pw_hash = _hasher.hash(body.new)
    user.must_change = False
    user.session_version += 1  # signs out every other device
    audit(db, user.login_id, "Account changed", "Password changed")
    db.commit()
    issue_cookie(response, user)
    return user_out(user)


# ---------- administrator endpoints ----------
@admin_router.get("/users")
def list_users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [user_out(u) for u in db.scalars(select(User).order_by(User.created_at))]


@admin_router.post("/users", status_code=201)
def create_user(body: CreateUserIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    login_id = normalize_id(body.id) if body.id else ""
    if not login_id:
        prefix = ID_PREFIX[body.role]
        used = [int(m.group(1)) for (v,) in db.execute(select(User.login_id).where(User.login_id.like(f"{prefix}-%"))) if (m := re.fullmatch(rf"{prefix}-(\d+)", v))]
        login_id = f"{prefix}-{(max(used) if used else 0) + 1:04d}"
    elif not (STAFF_ID.fullmatch(login_id) or is_user_id(login_id)):
        raise HTTPException(422, "Use an ID such as EMP-0007, or 4 to 30 letters, digits, dots, dashes or underscores.")
    problem = password_problem(body.password, login_id)
    if problem:
        raise HTTPException(422, problem)
    if db.scalar(select(User).where(User.login_id == login_id)):
        raise HTTPException(409, "That ID already exists.")
    user = User(login_id=login_id, name=body.name.strip(), title=body.title.strip() or ROLE_TITLE[body.role], role=body.role,
                pw_hash=_hasher.hash(body.password), must_change=True)
    db.add(user)
    audit(db, login_id, "Account created", f"{body.role} created by {admin.login_id}")
    db.commit()
    return user_out(user)


@admin_router.post("/users/disable")
def set_disabled(body: DisableIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.login_id == normalize_id(body.id)))
    if user is None:
        raise HTTPException(404, "Account not found.")
    if user.id == admin.id and body.disabled:
        raise HTTPException(422, "You cannot disable your own account.")
    if body.disabled and user.role == "admin":
        active = db.scalar(select(func.count()).select_from(User).where(User.role == "admin", User.disabled.is_(False)))
        if active <= 1:
            raise HTTPException(422, "At least one administrator must stay active.")
    user.disabled = body.disabled
    user.session_version += 1
    audit(db, user.login_id, "Account changed", f"{'Disabled' if body.disabled else 'Enabled'} by {admin.login_id}")
    db.commit()
    return user_out(user)


@admin_router.post("/users/reset-password")
def reset_password(body: ResetIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.login_id == normalize_id(body.id)))
    if user is None:
        raise HTTPException(404, "Account not found.")
    problem = password_problem(body.password, user.login_id)
    if problem:
        raise HTTPException(422, problem)
    user.pw_hash = _hasher.hash(body.password)
    user.must_change = True
    user.failed = 0
    user.locked_until = None
    user.session_version += 1
    audit(db, user.login_id, "Account changed", f"Password reset by {admin.login_id}")
    db.commit()
    return user_out(user)


@admin_router.get("/audit")
def audit_log(limit: int = 100, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(max(1, min(limit, 500))))
    return [{"at": aware(r.at).isoformat(), "id": r.login_id, "event": r.event, "detail": r.detail} for r in rows]


# ---------- startup ----------
def init_auth() -> None:
    """Create tables and, if there is no administrator yet, one from BOOTSTRAP_ADMIN_PASSWORD (and optional BOOTSTRAP_ADMIN_ID)."""
    get_auth_engine()
    with _factory()() as db:
        if db.scalar(select(func.count()).select_from(User).where(User.role == "admin")):
            return
        password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD")
        if not password:
            log.warning("No administrator account exists. Run `python -m app.create_admin` or set BOOTSTRAP_ADMIN_PASSWORD.")
            return
        login_id = normalize_id(os.getenv("BOOTSTRAP_ADMIN_ID", "ADM-0001"))
        problem = password_problem(password, login_id)
        if problem:
            raise RuntimeError(f"BOOTSTRAP_ADMIN_PASSWORD rejected: {problem}")
        db.add(User(login_id=login_id, name="System Administrator", title=ROLE_TITLE["admin"], role="admin",
                    pw_hash=_hasher.hash(password), must_change=True))
        audit(db, login_id, "Account created", "Bootstrap administrator")
        db.commit()
        log.warning("Bootstrap administrator %s created. Sign in and change the password now.", login_id)


staff_router = APIRouter(prefix="/api", tags=["staff"])


@staff_router.get("/staff")
def field_staff(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Active field employees, for supervisors and administrators who assign work orders."""
    if user.role not in ("supervisor", "admin"):
        raise HTTPException(403, "Supervisor or administrator access required.")
    rows = db.scalars(select(User).where(User.role == "field", User.disabled.is_(False)).order_by(User.login_id))
    return [{"id": u.login_id, "name": u.name} for u in rows]
