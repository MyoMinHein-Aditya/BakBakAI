from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Request

from app import config, db, telephony, wallet
from app.bolna_agent import BolnaApiError, BolnaClient
from app.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.routers.campaigns import own_campaign  # noqa: F401  (kept for parity)
from app.security import Actor, require_auth
from app.util import page_args

router = APIRouter()
STARTABLE = {"DRAFT", "SCHEDULED", "PAUSED"}
CALL_STATUSES = {"QUEUED", "INITIATED", "RINGING", "ANSWERED", "COMPLETED", "FAILED", "BUSY", "NO_ANSWER", "CANCELLED"}
DEMO_CONCURRENCY, DEMO_MAX_RETRIES = 2, 1
ATTEMPT_COLS = ("id, attempt_no, idempotency_key, provider, provider_call_sid, status, duration_seconds, started_at, ended_at, "
                "error_code, error_message, created_at")


async def _opted_out(user_id: str, phones: list[str]) -> set[str]:
    if not phones:
        return set()
    rows = await db.fetch("SELECT phone_e164 FROM bk.opt_outs WHERE phone_e164 = ANY($1::text[]) AND (scope = 'GLOBAL' OR (scope = 'HOST' AND user_id = $2))",
                          phones, user_id)
    return {r["phoneE164"] for r in rows}


async def _ensure_bolna_agent(campaign: dict, event: dict, voice: dict | None, host_name: str | None) -> str:
    fixed = config.env("BOLNA_AGENT_ID")
    if fixed:
        return fixed
    meta = campaign["metadata"] if isinstance(campaign["metadata"], dict) else {}
    existing = meta.get("bolnaAgentId") if isinstance(meta.get("bolnaAgentId"), str) else None
    try:
        client = BolnaClient()
        agent_id = await client.upsert_agent(
            existing, f"BakBak - {event['title']}", campaign["scriptTemplate"] or event["scriptTemplate"],
            (voice or {}).get("languageCode") or campaign["languageCode"] or event["languageCode"], (voice or {}).get("speakerId"))
        changes: dict[str, Any] = {}
        if agent_id != existing:
            changes["bolnaAgentId"] = agent_id
        if meta.get("bolnaExtractionsFor") != agent_id and await client.ensure_extractions(agent_id):
            changes["bolnaExtractionsFor"] = agent_id
        if changes:
            await db.execute("UPDATE bk.campaigns SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb WHERE id = $1", campaign["id"], changes)
        return agent_id
    except BolnaApiError as exc:
        raise ConflictError(f"Bolna could not save the agent: {exc}") from exc


async def _run_job(job: dict, adapter, max_attempts: int) -> None:
    """Places the call for one job; demo jobs may retry once, live jobs never retry."""
    attempt_no = job["attemptCount"]
    while attempt_no < max_attempts:
        attempt_no += 1
        started = db.utcnow()
        key = f"attempt:{job['callJobId']}:{attempt_no}"
        await db.execute("UPDATE bk.call_jobs SET status = 'INITIATED', attempt_count = $2, updated_at = $3 WHERE id = $1", job["callJobId"], attempt_no, started)
        row = await db.fetchrow(
            "INSERT INTO bk.call_attempts (id, user_id, call_job_id, attempt_no, idempotency_key, provider, status, started_at, created_at, updated_at) "
            "VALUES ($1,$2,$3,$4,$5,$6,'INITIATED',$7,$7,$7) ON CONFLICT (idempotency_key) DO UPDATE SET updated_at = EXCLUDED.updated_at RETURNING id",
            db.new_id(), job["userId"], job["callJobId"], attempt_no, key, adapter.provider, started)
        attempt_id = row["id"]  # type: ignore[index]
        result = await adapter.initiate_call(telephony.CallInput(
            job["callJobId"], attempt_no, key, job["phoneE164"], job["guestName"], job["scriptTemplate"], job["language"], job["context"], job.get("agentId")))
        ended = None if result.status == "INITIATED" else db.utcnow()
        await db.execute(
            "UPDATE bk.call_attempts SET provider = $2, provider_call_sid = $3, status = $4, duration_seconds = $5, ended_at = $6, error_code = $7, error_message = $8, updated_at = $9 WHERE id = $1",
            attempt_id, result.provider, result.provider_call_sid, result.status, result.duration_seconds, ended, result.error_code, result.error_message, db.utcnow())
        existing = await db.fetchrow("SELECT id, source FROM bk.rsvps WHERE guest_id = $1", job["guestId"])
        now = db.utcnow()
        if existing:
            data: dict[str, Any] = {"latestCallAttemptId": attempt_id}
            if existing["source"] != "HOST_MANUAL":
                data["needsManualReview"] = True
            await db.update("rsvps", existing["id"], data)
        else:
            await db.insert("rsvps", {"id": db.new_id(), "userId": job["userId"], "eventId": job["eventId"], "guestId": job["guestId"],
                                      "latestCallAttemptId": attempt_id, "status": "PENDING", "source": "SYSTEM_DEFAULT", "needsManualReview": True,
                                      "createdAt": now, "updatedAt": now})
        if result.status == "INITIATED":
            await db.execute("UPDATE bk.call_jobs SET status = 'INITIATED', attempt_count = $2, last_error_code = NULL, last_error_message = NULL, updated_at = $3 WHERE id = $1",
                             job["callJobId"], attempt_no, db.utcnow())
            return
        if result.status == "COMPLETED":
            if result.simulated_transcript:
                await db.execute(
                    "INSERT INTO bk.transcripts (id, user_id, call_attempt_id, provider, raw_text, detected_language, extracted_rsvp_status, created_at, updated_at) "
                    "VALUES ($1,$2,$3,$4,$5,$6,'UNCLEAR',$7,$7) ON CONFLICT (call_attempt_id) DO NOTHING",
                    db.new_id(), job["userId"], attempt_id, result.provider, result.simulated_transcript, result.detected_language, db.utcnow())
            await db.execute("UPDATE bk.call_jobs SET status = 'COMPLETED', attempt_count = $2, last_error_code = NULL, last_error_message = NULL, completed_at = $3, updated_at = $3 WHERE id = $1",
                             job["callJobId"], attempt_no, db.utcnow())
            return
        retry_left = attempt_no < max_attempts
        await db.execute(
            "UPDATE bk.call_jobs SET status = $2, attempt_count = $3, last_error_code = $4, last_error_message = $5, completed_at = $6, updated_at = $7 WHERE id = $1",
            job["callJobId"], "QUEUED" if retry_left else result.status, attempt_no, result.error_code, result.error_message,
            None if retry_left else db.utcnow(), db.utcnow())


@router.post("/campaigns/{campaign_id}/start")
async def start_campaign(campaign_id: str, request: Request):
    actor = await require_auth(request)
    raw = (await request.body()).decode() or ""
    body: Any = {}
    if raw.strip():
        import json

        try:
            body = json.loads(raw)
        except ValueError:
            raise ValidationError("Invalid JSON request body") from None
    if not isinstance(body, dict):
        raise ValidationError("Invalid request body")
    try:
        max_guests = int(body.get("maxDemoGuests", 5))
    except (TypeError, ValueError):
        raise ValidationError("maxDemoGuests must be a number") from None
    if not 1 <= max_guests <= 5:
        raise ValidationError("maxDemoGuests must be between 1 and 5")
    guest_ids = body.get("guestIds")
    if guest_ids is not None and (not isinstance(guest_ids, list) or len(guest_ids) > 5 or not all(isinstance(g, str) and g for g in guest_ids)):
        raise ValidationError("guestIds must be a list of up to 5 ids")

    campaign = await db.fetchrow("SELECT * FROM bk.campaigns WHERE id = $1", campaign_id)
    event = await db.fetchrow("SELECT * FROM bk.events WHERE id = $1", campaign["eventId"]) if campaign else None
    if not campaign or not event or event["deletedAt"] is not None:
        raise NotFoundError("Campaign not found")
    if campaign["userId"] != actor.user_id:
        raise ForbiddenError("You do not have permission to start this campaign")
    if campaign["status"] not in STARTABLE:
        raise ConflictError(f"Campaign in status {campaign['status']} cannot be started", {"status": campaign["status"]})

    adapter = telephony.create_adapter()
    live = adapter.live
    meta = campaign["metadata"] if isinstance(campaign["metadata"], dict) else {}
    ids = guest_ids or (meta.get("guestIds") if isinstance(meta.get("guestIds"), list) else None)
    args: list[Any] = [actor.user_id, campaign["eventId"]]
    extra = ""
    if ids:
        args.append(ids)
        extra = " AND id = ANY($3::text[])"
    candidates = await db.fetch(
        f"SELECT id, name, phone_e164, preferred_language FROM bk.guests WHERE user_id = $1 AND event_id = $2 AND deleted_at IS NULL AND is_eligible{extra} ORDER BY created_at ASC", *args)
    blocked = await _opted_out(actor.user_id, [g["phoneE164"] for g in candidates])
    guests = [g for g in candidates if g["phoneE164"] not in blocked][:max_guests]
    if not guests:
        raise ValidationError("No eligible guests found for this campaign")
    if live:
        await wallet.assert_can_afford(actor.user_id, len(guests))

    voice = await db.fetchrow("SELECT speaker_id, language_code FROM bk.voice_profiles WHERE id = $1", campaign["voiceProfileId"]) if campaign["voiceProfileId"] else None
    host = await db.fetchval("SELECT name FROM bk.users WHERE id = $1", event["userId"])
    agent_id = await _ensure_bolna_agent(campaign, event, voice, host) if adapter.provider == "bolna" else None
    max_attempts = 1 if live else DEMO_MAX_RETRIES + 1
    ctx = telephony.CallContext(event["title"], event["startsAt"], event["venue"], event["timezone"], host)
    created, runnable = 0, []
    for g in guests:
        key = f"calljob:{campaign['id']}:{g['id']}"
        now = db.utcnow()
        row = await db.fetchrow(
            "INSERT INTO bk.call_jobs (id, user_id, event_id, campaign_id, guest_id, idempotency_key, status, attempt_count, max_attempts, created_at, updated_at) "
            "VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,$7,$8,$8) ON CONFLICT (campaign_id, guest_id) DO NOTHING RETURNING id, status::text AS status, attempt_count",
            db.new_id(), actor.user_id, campaign["eventId"], campaign["id"], g["id"], key, max_attempts, now)
        if row:
            created += 1
        else:
            row = await db.fetchrow("SELECT id, status::text AS status, attempt_count FROM bk.call_jobs WHERE campaign_id = $1 AND guest_id = $2", campaign["id"], g["id"])
        if row and row["status"] == "QUEUED" and row["attemptCount"] < max_attempts:
            runnable.append({"callJobId": row["id"], "userId": actor.user_id, "eventId": campaign["eventId"], "guestId": g["id"], "guestName": g["name"],
                             "phoneE164": g["phoneE164"], "language": g["preferredLanguage"] or campaign["languageCode"] or event["languageCode"],
                             "scriptTemplate": campaign["scriptTemplate"] or event["scriptTemplate"], "attemptCount": row["attemptCount"],
                             "context": ctx, "agentId": agent_id})
    updated = await db.fetchrow("UPDATE bk.campaigns SET status = 'ACTIVE', started_at = $2, updated_at = $3 WHERE id = $1 RETURNING id, event_id, name, status, started_at",
                                campaign["id"], campaign["startedAt"] or db.utcnow(), db.utcnow())
    queue = asyncio.Queue()
    for j in runnable:
        queue.put_nowait(j)

    async def worker() -> None:
        while not queue.empty():
            await _run_job(queue.get_nowait(), adapter, max_attempts)

    await asyncio.gather(*(worker() for _ in range(min(DEMO_CONCURRENCY, len(runnable)))))
    return ok({"campaign": updated, "jobsCreated": created, "jobsExecuted": len(runnable), "queueBackend": "db-fallback",
               "mode": "LIVE_PROVIDER" if live else "DEMO_SIMULATION", "provider": adapter.provider, "agentId": agent_id})


async def _list(actor: Actor, request: Request, campaign_id: str | None):
    page, limit = page_args(request)
    q = request.query_params
    where, args = ["j.user_id = $1"], [actor.user_id]
    for key, col in (("eventId", "j.event_id"), ("status", "j.status")):
        if q.get(key):
            if key == "status" and q[key] not in CALL_STATUSES:
                raise ValidationError("Invalid status")
            args.append(q[key])
            where.append(f"{col} = ${len(args)}")
    cid = campaign_id or q.get("campaignId")
    if cid:
        args.append(cid)
        where.append(f"j.campaign_id = ${len(args)}")
    clause = " AND ".join(where)
    total = await db.fetchval(f"SELECT count(*) FROM bk.call_jobs j WHERE {clause}", *args)
    jobs = await db.fetch(f"SELECT j.* FROM bk.call_jobs j WHERE {clause} ORDER BY j.created_at DESC LIMIT {limit} OFFSET {(page - 1) * limit}", *args)
    return await _expand(jobs, False), db.page_meta(page, limit, total)


async def _expand(jobs: list[dict], detail: bool) -> list[dict]:
    if not jobs:
        return []
    ids = [j["id"] for j in jobs]
    guests = {g["id"]: g for g in await db.fetch("SELECT id, name, phone_e164 FROM bk.guests WHERE id = ANY($1::text[])", [j["guestId"] for j in jobs])}
    rsvps = {r["guestId"]: r for r in await db.fetch("SELECT id, guest_id, status, source, needs_manual_review FROM bk.rsvps WHERE guest_id = ANY($1::text[])", [j["guestId"] for j in jobs])}
    camps = {c["id"]: c for c in await db.fetch("SELECT id, name FROM bk.campaigns WHERE id = ANY($1::text[])", [j["campaignId"] for j in jobs])}
    events = {e["id"]: e for e in await db.fetch("SELECT id, title FROM bk.events WHERE id = ANY($1::text[])", [j["eventId"] for j in jobs])}
    order = "ASC" if detail else "DESC"
    attempts = await db.fetch(f"SELECT call_job_id, {ATTEMPT_COLS} FROM bk.call_attempts WHERE call_job_id = ANY($1::text[]) ORDER BY attempt_no {order}", ids)
    tr: dict[str, dict] = {}
    if detail and attempts:
        for t in await db.fetch("SELECT id, call_attempt_id, provider, raw_text, detected_language, extracted_rsvp_status, confidence, created_at FROM bk.transcripts WHERE call_attempt_id = ANY($1::text[])", [a["id"] for a in attempts]):
            tr[t["callAttemptId"]] = {k: v for k, v in t.items() if k != "callAttemptId"}
    by_job: dict[str, list] = {}
    for a in attempts:
        item = {k: v for k, v in a.items() if k != "callJobId"}
        if detail:
            item["transcript"] = tr.get(a["id"])
        by_job.setdefault(a["callJobId"], []).append(item)
    out = []
    for j in jobs:
        g, r = guests.get(j["guestId"]), rsvps.get(j["guestId"])
        out.append({**j, "guest": {"id": g["id"], "name": g["name"], "phoneE164": g["phoneE164"],
                                    "rsvp": {k: r[k] for k in ("id", "status", "source", "needsManualReview")} if r else None} if g else None,
                    "campaign": camps.get(j["campaignId"]), "event": events.get(j["eventId"]), "attempts": by_job.get(j["id"], [])})
    return out


@router.get("/calls")
async def list_calls(request: Request):
    items, meta = await _list(await require_auth(request), request, None)
    return ok(items, meta=meta)


@router.get("/campaigns/{campaign_id}/calls")
async def list_campaign_calls(campaign_id: str, request: Request):
    actor = await require_auth(request)
    c = await db.fetchrow("SELECT c.user_id FROM bk.campaigns c JOIN bk.events e ON e.id = c.event_id WHERE c.id = $1 AND e.deleted_at IS NULL", campaign_id)
    if not c:
        raise NotFoundError("Campaign not found")
    if c["userId"] != actor.user_id:
        raise ForbiddenError("You do not have permission to view calls for this campaign")
    items, meta = await _list(actor, request, campaign_id)
    return ok(items, meta=meta)


@router.get("/calls/{call_id}")
async def get_call(call_id: str, request: Request):
    actor = await require_auth(request)
    job = await db.fetchrow("SELECT * FROM bk.call_jobs WHERE id = $1", call_id)
    if not job:
        raise NotFoundError("Call job not found")
    if job["userId"] != actor.user_id:
        raise ForbiddenError("You do not have permission to access this call job")
    return ok((await _expand([job], True))[0])
