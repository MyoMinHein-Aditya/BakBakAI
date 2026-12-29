from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from app import db
from app.errors import ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.routers.accounts import read_json
from app.security import Actor, require_auth
from app.util import clean_str

router = APIRouter()


async def _voice(actor: Actor, voice_id: str, *, write: bool) -> dict[str, Any]:
    v = await db.fetchrow("SELECT * FROM bk.voice_profiles WHERE id = $1 AND is_active", voice_id)
    if not v:
        raise NotFoundError("Voice profile not found")
    system = v["isPreset"] or v["userId"] is None
    if write and system:
        raise ForbiddenError("System voices are read-only")
    if not system and v["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to access this voice profile")
    return v


def _view(v: dict[str, Any]) -> dict[str, Any]:
    return {**v, "type": "SYSTEM" if (v["isPreset"] or v["userId"] is None) else "CUSTOM"}


@router.get("/voices")
async def list_voices(request: Request):
    actor = await require_auth(request)
    rows = await db.fetch(
        "SELECT * FROM bk.voice_profiles WHERE is_active AND (is_preset OR user_id IS NULL OR user_id = $1) "
        "ORDER BY is_preset DESC, name ASC", actor.user_id)
    return ok([_view(v) for v in rows])


def _fields(body: dict[str, Any], creating: bool) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, n in (("name", 100), ("speakerId", 100), ("languageCode", 20), ("provider", 50), ("gender", 20)):
        v = clean_str(body, key, required=creating and key in ("name", "speakerId", "languageCode"), max_len=n)
        if v is not ...:
            out[key] = v
    return out


@router.post("/voices")
async def create_voice(request: Request):
    actor = await require_auth(request)
    data = _fields(await read_json(request), True)
    now = db.utcnow()
    data.setdefault("provider", "sarvam")
    v = await db.insert("voice_profiles", {"id": db.new_id(), "userId": actor.user_id, "isPreset": False, "isActive": True,
                                           "createdAt": now, "updatedAt": now, **data})
    return ok(_view(v), 201)


@router.get("/voices/{voice_id}")
async def get_voice(voice_id: str, request: Request):
    return ok(_view(await _voice(await require_auth(request), voice_id, write=False)))


@router.patch("/voices/{voice_id}")
async def update_voice(voice_id: str, request: Request):
    actor = await require_auth(request)
    await _voice(actor, voice_id, write=True)
    data = _fields(await read_json(request), False)
    if not data:
        raise ValidationError("At least one field must be provided for update")
    return ok(_view(await db.update("voice_profiles", voice_id, data)))  # type: ignore[arg-type]


@router.delete("/voices/{voice_id}")
async def delete_voice(voice_id: str, request: Request):
    actor = await require_auth(request)
    await _voice(actor, voice_id, write=True)
    await db.update("voice_profiles", voice_id, {"isActive": False})
    return ok({"id": voice_id, "deleted": True})
