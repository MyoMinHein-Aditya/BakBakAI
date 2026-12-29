from __future__ import annotations

import hmac
import re
import time
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app import db
from app.config import env, super_admin_emails
from app.errors import ConflictError, RateLimitError, UnauthorizedError, ValidationError
from app.http import ok
from app.phone import account_phone
from app.security import (
    SESSION_COOKIE_NAMES, create_session, extract_session_token, hash_password, is_super_admin_profile,
    require_auth, set_session_cookie, verify_password,
)

router = APIRouter()
MAX_FAILED, LOCK_SECONDS = 5, 15 * 60
_failed: dict[str, tuple[int, float]] = {}  # in memory, resets on restart (same as before)
DUPLICATE = "An account with this email or phone number already exists"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


async def read_json(request: Request) -> dict[str, Any]:
    if not (request.headers.get("content-type") or "").startswith("application/json"):
        raise ValidationError("Send the request as JSON")
    try:
        body = await request.json()
    except Exception:
        body = None
    if not isinstance(body, dict):
        raise ValidationError("Check the form and try again")
    return body


@router.post("/auth/register")
async def register(request: Request):
    body = await read_json(request)
    name = str(body.get("name", "")).strip()
    email = str(body.get("email", "")).strip().lower()
    password = str(body.get("password", ""))
    phone = account_phone(str(body.get("phone", "")))
    if not name or len(name) > 100:
        raise ValidationError("Enter your name")
    if not EMAIL_RE.match(email) or len(email) > 254:
        raise ValidationError("Enter a valid email address")
    if phone is None:
        raise ValidationError("Enter a valid phone number")
    if len(password) < 8 or len(password) > 128:
        raise ValidationError("Use at least 8 characters")
    if await db.fetchval("SELECT 1 FROM bk.users WHERE lower(email) = $1 OR phone_e164 = $2", email, phone):
        raise ConflictError(DUPLICATE)
    now = db.utcnow()
    try:
        user = await db.insert(
            "users",
            {"id": db.new_uuid(), "name": name, "email": email, "phoneE164": phone,
             "passwordHash": await hash_password(password), "role": "HOST", "balancePaise": 0, "createdAt": now, "updatedAt": now},
        )
    except Exception as exc:  # two sign-ups racing for the same email or phone
        if getattr(exc, "sqlstate", "") == "23505":
            raise ConflictError(DUPLICATE) from exc
        raise
    token, expires = await create_session(user["id"])
    response = ok({"userId": user["id"], "name": user["name"]}, 201)
    set_session_cookie(response, token, expires)
    return response


async def _bootstrap_super_admin(identifier: str, password: str) -> dict[str, Any] | None:
    """Creates the super admin the first time the first SUPER_ADMIN_EMAILS address signs in with SUPER_ADMIN_PASSWORD."""
    emails = super_admin_emails()
    expected = env("SUPER_ADMIN_PASSWORD")
    if not emails or not expected or identifier.strip().lower() != emails[0]:
        return None
    if not hmac.compare_digest(password.encode(), expected.encode()):
        return None
    existing = await db.fetchrow("SELECT id, name, password_hash FROM bk.users WHERE lower(email) = $1", emails[0])
    if existing:
        return existing
    now = db.utcnow()
    return await db.insert(
        "users",
        {"id": db.new_uuid(), "email": emails[0], "name": "Super Admin", "passwordHash": await hash_password(expected),
         "role": "ADMIN", "balancePaise": 0, "createdAt": now, "updatedAt": now},
    )


@router.post("/auth/login")
async def login(request: Request):
    body = await read_json(request)
    identifier = str(body.get("identifier", "")).strip()
    password = str(body.get("password", ""))
    if not identifier:
        raise ValidationError("Enter your email or phone number")
    if not password:
        raise ValidationError("Enter your password")
    phone = account_phone(identifier)
    key = phone or identifier.lower()
    count, reset_at = _failed.get(key, (0, 0.0))
    if reset_at > time.time() and count >= MAX_FAILED:
        raise RateLimitError("Too many attempts. Try again in 15 minutes.")

    if phone:
        user = await db.fetchrow("SELECT id, name, password_hash FROM bk.users WHERE deleted_at IS NULL AND phone_e164 = $1", phone)
    else:
        user = await db.fetchrow("SELECT id, name, password_hash FROM bk.users WHERE deleted_at IS NULL AND lower(email) = $1", key)
    if not user and not phone:
        user = await _bootstrap_super_admin(identifier, password)

    # Hash even when there is no such account, so response time does not reveal which exist.
    if user and user["passwordHash"]:
        valid = await verify_password(password, user["passwordHash"])
    else:
        await hash_password(password)
        valid = False
    if not user or not valid:
        expired = reset_at <= time.time()
        _failed[key] = (1 if expired else count + 1, time.time() + LOCK_SECONDS if expired else reset_at)
        raise UnauthorizedError("Email, phone or password is incorrect")

    _failed.pop(key, None)
    token, expires = await create_session(user["id"])
    response = ok({"userId": user["id"], "name": user["name"]})
    set_session_cookie(response, token, expires)
    return response


@router.post("/auth/logout")
async def logout(request: Request):
    token = extract_session_token(request)
    if token:
        await db.execute("DELETE FROM bk.sessions WHERE session_token = $1", token)
    response = ok({"loggedOut": True})
    for name in SESSION_COOKIE_NAMES:
        response.delete_cookie(name, path="/")
    return response


@router.get("/auth/me")
async def me(request: Request):
    actor = await require_auth(request)
    user = await db.fetchrow("SELECT id, role, email, name FROM bk.users WHERE id = $1 AND deleted_at IS NULL", actor.user_id)
    if not user:
        from app.errors import NotFoundError

        raise NotFoundError("User profile not found")
    return ok({
        "userId": user["id"], "role": user["role"], "email": user["email"], "name": user["name"],
        "isSuperAdmin": is_super_admin_profile(user["role"], user["email"]),
    })
