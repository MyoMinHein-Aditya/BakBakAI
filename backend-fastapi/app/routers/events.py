from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from app import db
from app.errors import ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.routers.accounts import read_json
from app.security import Actor, require_auth
from app.util import clean_str, page_args, parse_dt

router = APIRouter()
STATUSES = {"DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"}


async def _own_event(actor: Actor, event_id: str) -> dict[str, Any]:
    ev = await db.fetchrow("SELECT * FROM bk.events WHERE id = $1 AND deleted_at IS NULL", event_id)
    if not ev:
        raise NotFoundError("Event not found")
    if ev["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to access this event")
    return ev


async def _check_voice(actor: Actor, voice_id: str) -> None:
    v = await db.fetchrow("SELECT user_id, is_preset FROM bk.voice_profiles WHERE id = $1 AND is_active", voice_id)
    if not v:
        raise NotFoundError("Voice profile not found")
    if not v["isPreset"] and v["userId"] not in (None, actor.user_id) and actor.role != "admin":
        raise ForbiddenError("You do not have permission to use this voice profile")


def _fields(body: dict[str, Any], creating: bool) -> dict[str, Any]:
    out: dict[str, Any] = {}
    title = clean_str(body, "title", required=creating, max_len=200)
    if title is not ...:
        out["title"] = title
    for key, col, n in (("eventType", "eventType", 100), ("description", "description", 4000), ("venueAddress", "venueAddress", 500),
                        ("timezone", "timezone", 64), ("languageCode", "languageCode", 20), ("scriptTemplate", "scriptTemplate", 4000)):
        v = clean_str(body, key, max_len=n)
        if v is not ...:
            out[col] = v
    venue = clean_str(body, "venue", max_len=300)
    if venue is ...:
        venue = clean_str(body, "venueName", max_len=300)
    if venue is not ...:
        out["venue"] = venue
    if "startsAt" in body or creating:
        sa = parse_dt(body.get("startsAt"), "startsAt")
        if sa is None:
            raise ValidationError("startsAt is required")
        out["startsAt"] = sa
    if "endsAt" in body:
        out["endsAt"] = parse_dt(body.get("endsAt"), "endsAt")
    if out.get("endsAt") and out.get("startsAt") and out["endsAt"] < out["startsAt"]:
        raise ValidationError("endsAt must be on or after startsAt")
    if "status" in body:
        if body["status"] not in STATUSES:
            raise ValidationError("status must be one of " + ", ".join(sorted(STATUSES)))
        out["status"] = body["status"]
    vp = body.get("defaultVoiceProfileId", body.get("voiceProfileId", ...))
    if vp is not ...:
        out["defaultVoiceProfileId"] = (str(vp).strip() or None) if vp else None
    return out


@router.get("/events")
async def list_events(request: Request):
    actor = await require_auth(request)
    page, limit = page_args(request)
    q = request.query_params
    where, args = ["user_id = $1", "deleted_at IS NULL"], [actor.user_id]
    if q.get("status"):
        if q["status"] not in STATUSES:
            raise ValidationError("Invalid status")
        args.append(q["status"])
        where.append(f"status = ${len(args)}")
    if q.get("search"):
        args.append(f"%{q['search'].strip()}%")
        n = len(args)
        where.append(f"(title ILIKE ${n} OR description ILIKE ${n} OR venue ILIKE ${n})")
    clause = " AND ".join(where).replace("", "")
    total = await db.fetchval(f"SELECT count(*) FROM bk.events WHERE {clause}", *args)
    items = await db.fetch(
        f"SELECT * FROM bk.events WHERE {clause} ORDER BY starts_at ASC, created_at DESC LIMIT {limit} OFFSET {(page - 1) * limit}", *args
    )
    return ok(items, meta=db.page_meta(page, limit, total))


@router.post("/events")
async def create_event(request: Request):
    actor = await require_auth(request)
    body = await read_json(request)
    data = _fields(body, True)
    if data.get("defaultVoiceProfileId"):
        await _check_voice(actor, data["defaultVoiceProfileId"])
    now = db.utcnow()
    data.setdefault("timezone", "Asia/Kolkata")
    if not data.get("timezone"):
        data["timezone"] = "Asia/Kolkata"
    data.setdefault("status", "DRAFT")
    event = await db.insert("events", {"id": db.new_id(), "userId": actor.user_id, "createdAt": now, "updatedAt": now, **data})
    return ok(event, 201)


@router.get("/events/{event_id}")
async def get_event(event_id: str, request: Request):
    actor = await require_auth(request)
    ev = await _own_event(actor, event_id)
    ev["_count"] = {
        "guests": await db.fetchval("SELECT count(*) FROM bk.guests WHERE event_id = $1 AND deleted_at IS NULL", event_id),
        "campaigns": await db.fetchval("SELECT count(*) FROM bk.campaigns WHERE event_id = $1", event_id),
    }
    return ok(ev)


@router.patch("/events/{event_id}")
async def update_event(event_id: str, request: Request):
    actor = await require_auth(request)
    existing = await _own_event(actor, event_id)
    body = await read_json(request)
    data = _fields(body, False)
    if not data:
        raise ValidationError("At least one field must be provided for update")
    start, end = data.get("startsAt", existing["startsAt"]), data.get("endsAt", existing["endsAt"])
    if end and start and end < start:
        raise ValidationError("endsAt must be on or after startsAt")
    if data.get("defaultVoiceProfileId"):
        await _check_voice(actor, data["defaultVoiceProfileId"])
    return ok(await db.update("events", event_id, data))


@router.delete("/events/{event_id}")
async def delete_event(event_id: str, request: Request):
    actor = await require_auth(request)
    await _own_event(actor, event_id)
    now = db.utcnow()
    await db.update("events", event_id, {"deletedAt": now, "status": "ARCHIVED"})
    return ok({"id": event_id, "deleted": True})
