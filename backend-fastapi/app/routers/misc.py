from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Request

from app import config, db, wallet, webhooks
from app.bolna_agent import BolnaClient
from app.errors import NotFoundError, ValidationError
from app.http import ok
from app.routers.accounts import read_json
from app.security import require_auth, require_super_admin

router = APIRouter()


@router.get("/health")
async def health():
    try:
        await db.fetchval("SELECT 1")
        pg = "ok"
    except Exception:
        pg = "error"
    return ok({"status": "ok" if pg == "ok" else "degraded", "service": "bakbak-api",
               "timestamp": db.iso(db.utcnow()), "checks": {"postgres": pg}}, 200 if pg == "ok" else 503)


@router.get("/wallet")
async def my_wallet(request: Request):
    actor = await require_auth(request)
    return ok(await wallet.my_wallet(actor.user_id))


@router.get("/admin/users")
async def admin_users(request: Request):
    await require_super_admin(request)
    return ok(await wallet.admin_overview())


@router.post("/admin/users/{user_id}/wallet")
async def admin_adjust(user_id: str, request: Request):
    admin = await require_super_admin(request)
    body = await read_json(request)
    amount = body.get("amountRupees")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)):
        raise ValidationError("amountRupees must be a number")
    note = body.get("note")
    if note is not None and (not isinstance(note, str) or len(note.strip()) > 200):
        raise ValidationError("note must be at most 200 characters")
    return ok(await wallet.adjust_wallet(admin.user_id, user_id.strip(), round(amount * 100), note))


@router.get("/dashboard/summary")
async def dashboard(request: Request):
    actor = await require_auth(request)
    u = actor.user_id
    row = await db.fetchrow(
        "SELECT (SELECT count(*) FROM bk.events WHERE user_id=$1 AND deleted_at IS NULL)::int AS total_events,"
        "(SELECT count(*) FROM bk.guests WHERE user_id=$1 AND deleted_at IS NULL)::int AS total_guests,"
        "(SELECT count(*) FROM bk.campaigns WHERE user_id=$1)::int AS total_campaigns,"
        "(SELECT count(*) FROM bk.call_jobs WHERE user_id=$1)::int AS total_calls,"
        "(SELECT count(*) FROM bk.call_jobs WHERE user_id=$1 AND status='COMPLETED')::int AS completed_calls,"
        "(SELECT count(*) FROM bk.call_jobs WHERE user_id=$1 AND status IN ('FAILED','BUSY','NO_ANSWER'))::int AS failed_calls,"
        "(SELECT count(*) FROM bk.rsvps WHERE user_id=$1 AND status='CONFIRMED')::int AS confirmed_rsvps,"
        "(SELECT count(*) FROM bk.rsvps WHERE user_id=$1 AND status='DECLINED')::int AS declined_rsvps,"
        "(SELECT count(*) FROM bk.rsvps WHERE user_id=$1 AND status='PENDING')::int AS pending_rsvps", u)
    return ok(row)


# ---------------------------------------------------------------- extractions
def flatten_extracted(data: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    if not isinstance(data, dict):
        return items
    for category, group in data.items():
        if not isinstance(group, dict):
            continue
        for name, result in group.items():
            if not isinstance(result, dict):
                continue
            raw = result.get("objective") if result.get("objective") is not None else result.get("subjective")
            conf = result.get("confidence")
            items.append({"category": category, "name": name, "value": None if raw is None else str(raw),
                          "confidence": conf if isinstance(conf, (int, float)) and not isinstance(conf, bool) else None})
    return items


async def refresh_bolna_calls(user_id: str) -> None:
    if not config.env("BOLNA_API_KEY"):
        return
    open_calls = await db.fetch(
        "SELECT a.provider_call_sid FROM bk.call_attempts a LEFT JOIN bk.transcripts t ON t.call_attempt_id = a.id "
        "WHERE a.user_id = $1 AND a.provider = 'bolna' AND a.provider_call_sid IS NOT NULL AND a.created_at > $2 AND ("
        "a.status IN ('INITIATED','QUEUED','RINGING','ANSWERED') OR (a.status = 'COMPLETED' AND (t.id IS NULL OR t.extracted_rsvp_status = 'UNCLEAR'))) "
        "ORDER BY a.created_at DESC LIMIT 15", user_id, db.utcnow().replace(microsecond=0) - __import__("datetime").timedelta(days=3))
    client = BolnaClient()

    async def one(sid: str) -> None:
        try:
            await webhooks.apply(webhooks.parse_bolna(await client.get_execution(sid)))
        except Exception:
            pass

    import asyncio

    await asyncio.gather(*(one(r["providerCallSid"]) for r in open_calls))


@router.get("/extractions")
async def extractions(request: Request):
    actor = await require_auth(request)
    event_id = request.query_params.get("eventId")
    await refresh_bolna_calls(actor.user_id)
    args: list[Any] = [actor.user_id]
    extra = ""
    if event_id:
        args.append(event_id)
        extra = " AND j.event_id = $2"
    rows = await db.fetch(
        "SELECT a.id, a.call_job_id, a.status::text AS status, a.duration_seconds, a.created_at, t.raw_text, t.raw_payload, "
        "j.event_id, e.title AS event_title, g.name AS guest_name, g.phone_e164 AS guest_phone "
        "FROM bk.call_attempts a JOIN bk.call_jobs j ON j.id = a.call_job_id JOIN bk.events e ON e.id = j.event_id "
        "JOIN bk.guests g ON g.id = j.guest_id LEFT JOIN bk.transcripts t ON t.call_attempt_id = a.id "
        f"WHERE a.user_id = $1 AND a.provider = 'bolna'{extra} ORDER BY a.created_at DESC LIMIT 200", *args)
    out = []
    for a in rows:
        payload = a["rawPayload"] if isinstance(a["rawPayload"], dict) else {}
        items = flatten_extracted(payload.get("extracted_data"))
        answer = next((i["value"] for i in items if i["name"] == "Attending"), None)
        m = re.match(r"\s*(\d+)", next((i["value"] for i in items if i["name"] == "Guest_Count"), "") or "")
        coming = answer if answer and answer.upper() != "NA" else None
        people = 0 if coming and coming.lower() == "no" else (int(m.group(1)) if m else None)
        out.append({"callAttemptId": a["id"], "callJobId": a["callJobId"], "eventId": a["eventId"], "eventTitle": a["eventTitle"],
                    "guestName": a["guestName"], "guestPhone": a["guestPhone"], "callStatus": a["status"], "callDate": a["createdAt"],
                    "durationSeconds": a["durationSeconds"], "coming": coming, "people": people, "extractions": items,
                    "transcript": a["rawText"] or None})
    return ok(out)


# ---------------------------------------------------------------- webhooks
async def _read_body(request: Request) -> Any:
    ctype = request.headers.get("content-type", "")
    try:
        if "application/json" in ctype:
            return await request.json()
        form = await request.form()
        return {k: v for k, v in form.items() if isinstance(v, str)}
    except Exception:
        raise ValidationError("Unreadable webhook body") from None


@router.post("/webhooks/bolna")
async def bolna_hook(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise ValidationError("Invalid JSON request body") from None
    webhooks.verify_secret(request, config.env("BOLNA_WEBHOOK_SECRET"), name="Bolna", url_token=request.query_params.get("token"))
    return ok(await webhooks.apply(webhooks.parse_bolna(body)))


@router.post("/webhooks/exotel/status")
async def exotel_hook(request: Request):
    body = await _read_body(request)
    webhooks.verify_secret(request, config.env("EXOTEL_WEBHOOK_SECRET"), name="Exotel", url_token=request.query_params.get("token"),
                           extra_header="x-exotel-webhook-secret")
    return ok(await webhooks.apply(webhooks.parse_exotel(body)))
