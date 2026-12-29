from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from app import db
from app.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.routers.accounts import read_json
from app.security import Actor, require_auth
from app.util import clean_str, page_args, parse_dt

router = APIRouter()
STATUSES = {"DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"}


async def own_campaign(actor: Actor, campaign_id: str) -> dict[str, Any]:
    c = await db.fetchrow("SELECT * FROM bk.campaigns WHERE id = $1", campaign_id)
    if not c:
        raise NotFoundError("Campaign not found")
    if c["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to access this campaign")
    return c


async def _voice_ok(actor: Actor, voice_id: str) -> None:
    v = await db.fetchrow("SELECT user_id, is_preset FROM bk.voice_profiles WHERE id = $1 AND is_active", voice_id)
    if not v:
        raise NotFoundError("Voice profile not found")
    if not v["isPreset"] and v["userId"] not in (None, actor.user_id) and actor.role != "admin":
        raise ForbiddenError("You do not have permission to use this voice profile")


def _common(body: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    name = clean_str(body, "name", max_len=150)
    if name is not ...:
        if name is None:
            raise ValidationError("Campaign name is required")
        out["name"] = name
    script = clean_str(body, "scriptTemplate", max_len=4000)
    if script is not ...:
        out["scriptTemplate"] = script
    if "voiceProfileId" in body:
        out["voiceProfileId"] = (str(body["voiceProfileId"]).strip() or None) if body["voiceProfileId"] else None
    for key in ("scheduledAt", "scheduledStartAt"):
        if key in body:
            out["scheduledAt"] = parse_dt(body[key], key)
            break
    for key in ("maxAttempts", "maxRetries"):
        if body.get(key) is not None:
            try:
                n = int(body[key])
            except (TypeError, ValueError):
                raise ValidationError(f"{key} must be a number") from None
            if not 1 <= n <= 10:
                raise ValidationError(f"{key} must be between 1 and 10")
            out["maxAttempts"] = n
            break
    return out


@router.get("/campaigns")
async def list_campaigns(request: Request):
    actor = await require_auth(request)
    page, limit = page_args(request)
    q = request.query_params
    where, args = ["user_id = $1"], [actor.user_id]
    if q.get("eventId"):
        args.append(q["eventId"])
        where.append(f"event_id = ${len(args)}")
    if q.get("status"):
        if q["status"] not in STATUSES:
            raise ValidationError("Invalid status")
        args.append(q["status"])
        where.append(f"status = ${len(args)}")
    if q.get("search"):
        args.append(f"%{q['search'].strip()}%")
        where.append(f"name ILIKE ${len(args)}")
    clause = " AND ".join(where)
    total = await db.fetchval(f"SELECT count(*) FROM bk.campaigns WHERE {clause}", *args)
    rows = await db.fetch(f"SELECT * FROM bk.campaigns WHERE {clause} ORDER BY created_at DESC LIMIT {limit} OFFSET {(page - 1) * limit}", *args)
    return ok(rows, meta=db.page_meta(page, limit, total))


@router.post("/campaigns")
async def create_campaign(request: Request):
    actor = await require_auth(request)
    body = await read_json(request)
    event_id = str(body.get("eventId", "")).strip()
    if not event_id:
        raise ValidationError("eventId is required")
    data = _common(body)
    if "name" not in data:
        raise ValidationError("Campaign name is required")
    event = await db.fetchrow("SELECT id, user_id, status::text AS status FROM bk.events WHERE id = $1 AND deleted_at IS NULL", event_id)
    if not event:
        raise NotFoundError("Event not found")
    if event["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to create a campaign for this event")
    if event["status"] == "ARCHIVED":
        raise ValidationError("Cannot create a campaign for an archived event")
    if data.get("voiceProfileId"):
        await _voice_ok(actor, data["voiceProfileId"])
    eligible = await db.fetchval("SELECT count(*) FROM bk.guests WHERE event_id = $1 AND user_id = $2 AND is_eligible AND deleted_at IS NULL",
                                 event["id"], event["userId"])
    if eligible <= 0:
        raise ValidationError("Event must have at least one eligible guest")
    now = db.utcnow()
    campaign = await db.insert("campaigns", {
        "id": db.new_id(), "userId": actor.user_id, "eventId": event["id"], "voiceProfileId": data.get("voiceProfileId"),
        "name": data["name"], "scriptTemplate": data.get("scriptTemplate"), "status": "SCHEDULED" if data.get("scheduledAt") else "DRAFT",
        "scheduledAt": data.get("scheduledAt"), "maxAttempts": data.get("maxAttempts", 3), "createdAt": now, "updatedAt": now})
    return ok(campaign, 201)


@router.get("/campaigns/{campaign_id}")
async def get_campaign(campaign_id: str, request: Request):
    return ok(await own_campaign(await require_auth(request), campaign_id))


@router.patch("/campaigns/{campaign_id}")
async def update_campaign(campaign_id: str, request: Request):
    actor = await require_auth(request)
    existing = await own_campaign(actor, campaign_id)
    data = _common(await read_json(request))
    if not data:
        raise ValidationError("At least one field must be provided for update")
    if existing["status"] not in ("DRAFT", "PAUSED"):
        raise ConflictError(f"Campaign cannot be updated while in {existing['status']} status; allowed statuses are DRAFT or PAUSED")
    if data.get("voiceProfileId"):
        await _voice_ok(actor, data["voiceProfileId"])
    return ok(await db.update("campaigns", campaign_id, data))


async def _transition(request: Request, campaign_id: str, need: str, to: str, verb: str):
    actor = await require_auth(request)
    existing = await own_campaign(actor, campaign_id)
    if existing["status"] != need:
        raise ConflictError(f"Cannot {verb} campaign in {existing['status']} status; campaign must be {need}")
    return ok(await db.update("campaigns", campaign_id, {"status": to}))


@router.post("/campaigns/{campaign_id}/pause")
async def pause(campaign_id: str, request: Request):
    return await _transition(request, campaign_id, "ACTIVE", "PAUSED", "pause")


@router.post("/campaigns/{campaign_id}/resume")
async def resume(campaign_id: str, request: Request):
    return await _transition(request, campaign_id, "PAUSED", "ACTIVE", "resume")


@router.post("/campaigns/{campaign_id}/cancel")
async def cancel(campaign_id: str, request: Request):
    actor = await require_auth(request)
    existing = await own_campaign(actor, campaign_id)
    if existing["status"] in ("COMPLETED", "CANCELLED"):
        raise ConflictError(f"Cannot cancel campaign in {existing['status']} status")
    now = db.utcnow()
    async with db.Transaction() as conn:
        campaign = await db.update("campaigns", campaign_id, {"status": "CANCELLED", "completedAt": now}, conn=conn)
        cancelled = await db.execute(
            "UPDATE bk.call_jobs SET status = 'CANCELLED', completed_at = $2, updated_at = $2 WHERE campaign_id = $1 AND status = 'QUEUED'", campaign_id, now, conn=conn)
    return ok({"campaign": campaign, "cancelledJobsCount": int(cancelled.split()[-1])})
