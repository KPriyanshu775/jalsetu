"""Self-service password recovery by email.

A person adds an email address to their account (optional at sign-up, or later while signed in). "Forgot password" then
emails a single-use link that is valid for 30 minutes. Set SMTP_HOST (and SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM)
to send real mail; without it the link is written to the server log so the flow can be tried locally.
"""
import hashlib
import logging
import os
import secrets
import smtplib
import time
from collections import defaultdict, deque
from datetime import timedelta
from email.message import EmailMessage

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import _hasher, _hit, audit, client_ip, current_user, get_db, is_email, normalize_id, password_problem
from app.auth_db import PasswordReset, User, utcnow

log = logging.getLogger("jalsetu.recovery")
router = APIRouter(prefix="/api/auth", tags=["recovery"])
LINK_MINUTES = 30
_ip_forgot: dict[str, deque[float]] = defaultdict(deque)
FORGOT_LIMIT, FORGOT_WINDOW = 5, 15 * 60


class ForgotIn(BaseModel):
    identifier: str = Field(min_length=1, max_length=120)


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=1, max_length=200)


class EmailIn(BaseModel):
    email: str = Field(max_length=200)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def send_mail(to: str, subject: str, body: str) -> None:
    host = os.getenv("SMTP_HOST")
    if not host:
        log.warning("SMTP is not configured. Mail to %s: %s | %s", to, subject, body.replace("\n", " "))
        return
    msg = EmailMessage()
    msg["From"] = os.getenv("MAIL_FROM", os.getenv("SMTP_USER", "no-reply@jalsetu.local"))
    msg["To"], msg["Subject"] = to, subject
    msg.set_content(body)
    port = int(os.getenv("SMTP_PORT", "587"))
    with smtplib.SMTP(host, port, timeout=15) as smtp:
        if os.getenv("SMTP_TLS", "true").lower() == "true":
            smtp.starttls()
        if os.getenv("SMTP_USER"):
            smtp.login(os.getenv("SMTP_USER", ""), os.getenv("SMTP_PASSWORD", ""))
        smtp.send_message(msg)


@router.post("/forgot")
def forgot(body: ForgotIn, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    if _hit(_ip_forgot, ip, FORGOT_WINDOW) >= FORGOT_LIMIT:
        raise HTTPException(429, "Too many requests. Try again in a few minutes.")
    _ip_forgot[ip].append(time.time())
    ident = body.identifier.strip()
    user = db.scalar(select(User).where(User.login_id == normalize_id(ident)))
    if user is None and is_email(ident):
        user = db.scalar(select(User).where(User.email == ident.lower()))
    if user and user.email and not user.disabled:
        token = secrets.token_urlsafe(32)
        db.add(PasswordReset(token_hash=_hash(token), user_id=user.id, expires_at=utcnow() + timedelta(minutes=LINK_MINUTES)))
        audit(db, user.login_id, "Password reset requested", "Link emailed")
        db.commit()
        site = os.getenv("SITE_URL", str(request.base_url)).rstrip("/")
        try:
            send_mail(user.email, "Reset your JalSetu password",
                      f"Hello {user.name},\n\nUse this link to choose a new password. It works once and expires in {LINK_MINUTES} minutes:\n\n{site}/?reset={token}\n\nIf you did not ask for this, ignore this message; your password has not changed.")
        except Exception:  # never reveal mail problems to the requester
            log.exception("Could not send the reset email")
    # the same answer whether or not the account exists
    return {"ok": True, "message": "If that account has an email address, a reset link has been sent. Check your inbox."}


@router.post("/reset")
def reset(body: ResetIn, db: Session = Depends(get_db)):
    row = db.scalar(select(PasswordReset).where(PasswordReset.token_hash == _hash(body.token)))
    if row is None or row.used or row.expires_at.replace(tzinfo=row.expires_at.tzinfo or utcnow().tzinfo) < utcnow():
        raise HTTPException(400, "This reset link is invalid or has expired. Request a new one.")
    user = db.get(User, row.user_id)
    if user is None or user.disabled:
        raise HTTPException(400, "This reset link is invalid or has expired. Request a new one.")
    problem = password_problem(body.password, user.login_id)
    if problem:
        raise HTTPException(422, problem)
    user.pw_hash = _hasher.hash(body.password)
    user.must_change = False
    user.failed = 0
    user.locked_until = None
    user.session_version += 1  # signs out every other session
    row.used = True
    audit(db, user.login_id, "Password reset", "Changed with an emailed link")
    db.commit()
    return {"ok": True, "message": "Password changed. You can sign in now."}


@router.post("/email")
def set_email(body: EmailIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    value = body.email.strip().lower()
    if value and not is_email(value):
        raise HTTPException(422, "Enter a valid email address.")
    user.email = value or None
    audit(db, user.login_id, "Account changed", "Recovery email updated")
    db.commit()
    return {"ok": True, "email": user.email}
