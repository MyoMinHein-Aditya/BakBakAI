"""Passwords (scrypt, same format as the old backend so existing accounts still sign in) and sessions."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import os
import unicodedata
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from fastapi import Request

from app import db
from app.config import is_production, super_admin_emails
from app.errors import ForbiddenError, UnauthorizedError

SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60
SESSION_COOKIE_NAMES = (
    "__Secure-authjs.session-token",
    "authjs.session-token",
    "__Secure-next-auth.session-token",
    "next-auth.session-token",
)


def _derive(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        unicodedata.normalize("NFKC", password).encode(), salt=salt, n=16384, r=8, p=1, dklen=64, maxmem=64 * 1024 * 1024
    )


async def hash_password(password: str) -> str:
    salt = os.urandom(16)
    key = await asyncio.to_thread(_derive, password, salt)
    return f"scrypt${base64.b64encode(salt).decode()}${base64.b64encode(key).decode()}"


async def verify_password(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 3 or parts[0] != "scrypt" or not parts[1] or not parts[2]:
        return False
    expected = base64.b64decode(parts[2])
    actual = await asyncio.to_thread(_derive, password, base64.b64decode(parts[1]))
    return hmac.compare_digest(expected, actual)


def session_cookie_name() -> str:
    return "__Secure-authjs.session-token" if is_production() else "authjs.session-token"


def set_session_cookie(response: Any, token: str, expires) -> None:
    response.set_cookie(
        session_cookie_name(), token, max_age=SESSION_MAX_AGE_SECONDS, httponly=True, samesite="lax",
        path="/", secure=is_production(),
    )


def extract_session_token(request: Request) -> str | None:
    for name in SESSION_COOKIE_NAMES:
        value = request.cookies.get(name)
        if value and value.strip():
            return value.strip()
    return None


async def create_session(user_id: str) -> tuple[str, Any]:
    token = db.new_uuid() + db.new_uuid()
    expires = db.utcnow() + timedelta(seconds=SESSION_MAX_AGE_SECONDS)
    now = db.utcnow()
    await db.insert(
        "sessions",
        {"id": db.new_uuid(), "sessionToken": token, "userId": user_id, "expires": expires, "createdAt": now, "updatedAt": now},
    )
    return token, expires


@dataclass
class Actor:
    user_id: str
    role: str  # "host" or "admin"


def is_super_admin_profile(role: str, email: str | None) -> bool:
    if role in ("ADMIN", "admin"):
        return True
    return bool(email) and email.lower() in super_admin_emails()  # type: ignore[union-attr]


async def _resolve_view_as(request: Request, actor: Actor) -> Actor | None:
    target = (request.headers.get("x-view-as-user") or "").strip()
    if not target or target == actor.user_id:
        return None
    admin = await db.fetchrow("SELECT role, email FROM bk.users WHERE id = $1 AND deleted_at IS NULL", actor.user_id)
    if not admin or not is_super_admin_profile(admin["role"], admin["email"]):
        return None
    found = await db.fetchrow("SELECT id FROM bk.users WHERE id = $1 AND deleted_at IS NULL", target)
    return Actor(found["id"], "host") if found else None


async def get_optional_actor(request: Request) -> Actor | None:
    token = extract_session_token(request)
    if not token:
        return None
    found = await db.fetchrow(
        "SELECT s.expires, u.id AS user_id, u.role, u.deleted_at FROM bk.sessions s "
        "JOIN bk.users u ON u.id = s.user_id WHERE s.session_token = $1",
        token,
    )
    if not found or found["expires"] <= db.utcnow() or found["deletedAt"] is not None:
        return None
    actor = Actor(found["userId"], "admin" if found["role"] == "ADMIN" else "host")
    return (await _resolve_view_as(request, actor)) or actor


async def require_auth(request: Request) -> Actor:
    actor = await get_optional_actor(request)
    if actor is None:
        raise UnauthorizedError("Authentication required")
    return actor


async def require_super_admin(request: Request) -> Actor:
    actor = await require_auth(request)
    user = await db.fetchrow("SELECT role, email FROM bk.users WHERE id = $1 AND deleted_at IS NULL", actor.user_id)
    if not user or not is_super_admin_profile(user["role"], user["email"]):
        raise ForbiddenError("Super admin access required")
    return actor
