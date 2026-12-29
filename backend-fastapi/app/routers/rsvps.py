from __future__ import annotations

from fastapi import APIRouter, Request

from app import db
from app.errors import ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.routers.accounts import read_json
from app.security import require_auth
from app.util import page_args

router = APIRouter()
STATUSES = {"PENDING", "CONFIRMED", "DECLINED", "MAYBE", "CALLBACK_REQUESTED", "UNCLEAR"}


@router.get("/rsvps")
async def list_rsvps(request: Request):
    actor = await require_auth(request)
    page, limit = page_args(request)
    q = request.query_params
    where, args = ["r.user_id = $1"], [actor.user_id]
    for key, col in (("eventId", "r.event_id"), ("status", "r.status")):
        if q.get(key):
            args.append(q[key])
            where.append(f"{col} = ${len(args)}")
    clause = " AND ".join(where)
    total = await db.fetchval(f"SELECT count(*) FROM bk.rsvps r WHERE {clause}", *args)
    rows = await db.fetch(
        "SELECT r.*, g.name AS guest_name, g.phone_e164 AS guest_phone FROM bk.rsvps r JOIN bk.guests g ON g.id = r.guest_id "
        f"WHERE {clause} ORDER BY r.updated_at DESC LIMIT {limit} OFFSET {(page - 1) * limit}", *args)
    items = [{**{k: v for k, v in r.items() if k not in ("guestName", "guestPhone")},
              "guest": {"id": r["guestId"], "name": r["guestName"], "phoneE164": r["guestPhone"]}} for r in rows]
    return ok(items, meta=db.page_meta(page, limit, total))


@router.patch("/rsvps/{rsvp_id}")
async def update_rsvp(rsvp_id: str, request: Request):
    actor = await require_auth(request)
    r = await db.fetchrow("SELECT * FROM bk.rsvps WHERE id = $1", rsvp_id)
    if not r:
        raise NotFoundError("RSVP not found")
    if r["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to update this RSVP")
    body = await read_json(request)
    data: dict = {}
    if "status" in body:
        if body["status"] not in STATUSES:
            raise ValidationError("Invalid RSVP status")
        data["status"] = body["status"]
    size = body.get("partySize", body.get("headcount"))
    if size is not None:
        try:
            size = int(size)
        except (TypeError, ValueError):
            raise ValidationError("partySize must be a number") from None
        if size < 0 or size > 100:
            raise ValidationError("partySize must be between 0 and 100")
        data["headcount"] = size
    if "notes" in body:
        data["notes"] = (str(body["notes"]).strip()[:1000] or None) if body["notes"] else None
    if not data:
        raise ValidationError("At least one field must be provided for update")
    now = db.utcnow()
    data.update(source="HOST_MANUAL", needsManualReview=False, reviewedAt=now, reviewedByUserId=actor.user_id, respondedAt=now)
    updated = await db.update("rsvps", rsvp_id, data)
    await db.insert("audit_logs", {"id": db.new_id(), "userId": r["userId"], "actorId": actor.user_id, "action": "RSVP_UPDATED",
                                   "entityType": "Rsvp", "entityId": rsvp_id, "metadata": {"changes": list(data)}, "createdAt": now})
    return ok(updated)
