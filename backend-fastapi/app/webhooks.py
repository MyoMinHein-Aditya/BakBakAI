"""Provider callbacks: normalise, dedupe, order-guard, bill and record the outcome."""
from __future__ import annotations

import hmac
import re
from typing import Any

from fastapi import Request

from app import config, db, wallet
from app.errors import UnauthorizedError, ValidationError

RANK = {"QUEUED": 1, "INITIATED": 2, "RINGING": 3, "ANSWERED": 4, "COMPLETED": 5, "FAILED": 5, "BUSY": 5, "NO_ANSWER": 5, "CANCELLED": 5}
TERMINAL = {"COMPLETED", "FAILED", "BUSY", "NO_ANSWER", "CANCELLED"}
EXOTEL_STATUS = {"queued": "QUEUED", "initiated": "INITIATED", "ringing": "RINGING", "in-progress": "ANSWERED", "in_progress": "ANSWERED",
                 "answered": "ANSWERED", "completed": "COMPLETED", "failed": "FAILED", "busy": "BUSY", "no-answer": "NO_ANSWER",
                 "no_answer": "NO_ANSWER", "noanswer": "NO_ANSWER", "canceled": "CANCELLED", "cancelled": "CANCELLED"}
BOLNA_STATUS = {"scheduled": "QUEUED", "queued": "QUEUED", "rescheduled": "QUEUED", "initiated": "INITIATED", "ringing": "RINGING",
                "in-progress": "ANSWERED", "call-disconnected": "ANSWERED", "completed": "COMPLETED", "busy": "BUSY", "no-answer": "NO_ANSWER",
                "canceled": "CANCELLED", "stopped": "CANCELLED", "failed": "FAILED", "error": "FAILED", "balance-low": "FAILED"}
RSVP_ANSWERS = {"yes": "CONFIRMED", "no": "DECLINED", "maybe": "MAYBE", "callback": "CALLBACK_REQUESTED", "na": "UNCLEAR"}


def _match(expected: str, actual: str | None) -> bool:
    return bool(actual) and hmac.compare_digest(expected.encode(), actual.encode())  # type: ignore[arg-type]


def _bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization")
    return auth[7:].strip() if auth and auth.lower().startswith("bearer ") else None


def verify_secret(request: Request, configured: str | None, *, name: str, url_token: str | None, extra_header: str | None = None) -> None:
    secret = (configured or "").strip()
    if not secret:
        if config.is_production():
            raise UnauthorizedError("Webhook secret is not configured")
        return
    provided = url_token or request.headers.get("x-webhook-secret") or (request.headers.get(extra_header) if extra_header else None) or _bearer(request)
    if not _match(secret, provided):
        raise UnauthorizedError(f"Invalid {name} webhook secret")


def _first(data: dict, *keys: str) -> Any:
    for k in keys:
        if data.get(k) not in (None, ""):
            return data[k]
    return None


def _int(value: Any, field: str) -> int | None:
    if value in (None, ""):
        return None
    try:
        n = int(float(value))
    except (TypeError, ValueError):
        raise ValidationError(f"Invalid Exotel webhook payload: {field} must be a number") from None
    if n < 0:
        raise ValidationError(f"Invalid Exotel webhook payload: {field} must not be negative")
    return n


def parse_exotel(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValidationError("Invalid Exotel webhook payload")
    sid = _first(data, "providerCallSid", "CallSid", "callSid")
    if not sid:
        raise ValidationError("Missing CallSid / providerCallSid in webhook payload")
    raw = _first(data, "status", "Status")
    if not raw:
        raise ValidationError("Missing Status / status in webhook payload")
    status = EXOTEL_STATUS.get(str(raw).strip().lower())
    if not status:
        raise ValidationError(f"Unsupported Exotel call status: {raw}")
    duration = _int(_first(data, "durationSeconds", "ConversationDuration", "Duration"), "duration")
    return {
        "provider": "exotel", "providerEventId": _first(data, "providerEventId", "EventId", "eventId") or f"{sid}:{status}",
        "providerCallSid": str(sid), "status": status, "eventType": _first(data, "eventType", "EventType") or f"call.{status.lower()}",
        "durationSeconds": duration, "errorCode": _first(data, "errorCode", "ErrorCode"), "errorMessage": _first(data, "errorMessage", "ErrorMessage"),
        "transcript": None, "rsvp": None, "rawPayload": data,
    }


def _extraction(data: Any, category: str, name: str) -> dict | None:
    group = data.get(category) if isinstance(data, dict) else None
    item = group.get(name) if isinstance(group, dict) else None
    return item if isinstance(item, dict) else None


def guest_turns(transcript: str | None) -> int:
    return sum(1 for line in (transcript or "").split("\n") if line.startswith("user:"))


def parse_extracted_rsvp(extracted: Any) -> dict[str, Any] | None:
    attending = _extraction(extracted, "RSVP", "Attending")
    if not attending or attending.get("status") == "skipped" or not isinstance(attending.get("objective"), str):
        return None
    status = RSVP_ANSWERS.get(attending["objective"].strip().lower())
    if not status:
        return None
    count = _extraction(extracted, "RSVP", "Guest_Count")
    m = re.match(r"\s*(\d+)", str(count.get("subjective") if count else "") or "")
    headcount = int(m.group(1)) if m and int(m.group(1)) <= 50 else None
    conf = attending.get("confidence")
    return {"status": status, "headcount": 0 if status == "DECLINED" else headcount,
            "confidence": float(conf) if isinstance(conf, (int, float)) and not isinstance(conf, bool) else None}


def parse_bolna(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict) or not data.get("id") or not data.get("status"):
        raise ValidationError("Invalid Bolna execution payload")
    raw = str(data["status"]).strip().lower()
    status = BOLNA_STATUS.get(raw)
    if not status:
        raise ValidationError(f"Unsupported Bolna call status: {data['status']}")
    reason = (data.get("termination_reason") or "").lower() or None
    if status == "COMPLETED" and reason == "no_answer":
        status = "NO_ANSWER"
    elif status == "COMPLETED" and reason == "busy":
        status = "BUSY"
    tele = data.get("telephony_data") if isinstance(data.get("telephony_data"), dict) else {}
    try:
        duration = round(float(data.get("conversation_duration") or tele.get("duration") or 0))
    except (TypeError, ValueError):
        duration = 0
    transcript = (data.get("transcript") or "").strip() or None
    rsvp = parse_extracted_rsvp(data.get("extracted_data")) if status == "COMPLETED" and guest_turns(transcript) >= 2 else None
    return {
        "provider": "bolna", "providerEventId": f"{data['id']}:{raw}{':rsvp' if rsvp else ''}", "providerCallSid": str(data["id"]),
        "status": status, "eventType": f"call.{raw}", "durationSeconds": duration if status == "COMPLETED" else None,
        "errorCode": "BOLNA_" + re.sub(r"[^A-Z]", "_", raw.upper()) if status == "FAILED" else None,
        "errorMessage": data.get("error_message") or (f"Bolna reported {raw}" if status == "FAILED" else None),
        "transcript": transcript, "rsvp": rsvp, "rawPayload": data,
    }


async def _record_outcome(attempt: dict, provider: str, transcript: str | None, language: str | None, raw: dict, rsvp: dict | None) -> None:
    now = db.utcnow()
    if transcript or rsvp:
        await db.execute(
            "INSERT INTO bk.transcripts (id, user_id, call_attempt_id, provider, raw_text, detected_language, extracted_rsvp_status, confidence, raw_payload, created_at, updated_at) "
            "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) ON CONFLICT (call_attempt_id) DO UPDATE SET "
            "raw_text = CASE WHEN $11 THEN EXCLUDED.raw_text ELSE bk.transcripts.raw_text END, raw_payload = EXCLUDED.raw_payload, "
            "extracted_rsvp_status = CASE WHEN $12 THEN EXCLUDED.extracted_rsvp_status ELSE bk.transcripts.extracted_rsvp_status END, "
            "confidence = CASE WHEN $12 THEN EXCLUDED.confidence ELSE bk.transcripts.confidence END, updated_at = EXCLUDED.updated_at",
            db.new_id(), attempt["userId"], attempt["id"], provider, transcript or "", language, rsvp["status"] if rsvp else "UNCLEAR",
            rsvp["confidence"] if rsvp else None, raw, now, bool(transcript), bool(rsvp))
    existing = await db.fetchrow("SELECT id, source FROM bk.rsvps WHERE guest_id = $1", attempt["guestId"])
    if existing and existing["source"] == "HOST_MANUAL":
        await db.update("rsvps", existing["id"], {"latestCallAttemptId": attempt["id"]})
        return
    extracted = rsvp if rsvp and rsvp["status"] != "UNCLEAR" else None
    fields: dict[str, Any] = {"latestCallAttemptId": attempt["id"], "needsManualReview": False}
    if extracted:
        fields.update(status=extracted["status"], source="AI_EXTRACTED", headcount=extracted["headcount"], respondedAt=now)
    if existing:
        await db.update("rsvps", existing["id"], fields)
    else:
        await db.insert("rsvps", {"id": db.new_id(), "userId": attempt["userId"], "eventId": attempt["eventId"], "guestId": attempt["guestId"],
                                  "status": "PENDING", "source": "SYSTEM_DEFAULT", "createdAt": now, "updatedAt": now, **fields})


async def _find_attempt(sid: str) -> dict | None:
    return await db.fetchrow(
        "SELECT a.id, a.user_id, a.call_job_id, a.status::text AS status, a.duration_seconds, j.event_id, j.guest_id, j.status::text AS job_status "
        "FROM bk.call_attempts a JOIN bk.call_jobs j ON j.id = a.call_job_id WHERE a.provider_call_sid = $1 LIMIT 1", sid)


async def apply(n: dict[str, Any]) -> dict[str, Any]:
    existing = await db.fetchrow("SELECT id, call_attempt_id, processed_at FROM bk.webhook_events WHERE provider = $1 AND provider_event_id = $2",
                                 n["provider"], n["providerEventId"])
    if existing and existing["processedAt"] is not None:
        return {"accepted": True, "duplicate": True, "ignoredOutOfOrder": False, "webhookEventId": existing["id"],
                "callAttemptId": existing["callAttemptId"], "callJobId": None, "resultingStatus": None}
    event_id = existing["id"] if existing else (await db.fetchrow(
        "INSERT INTO bk.webhook_events (id, provider, provider_event_id, provider_call_sid, event_type, payload, received_at) "
        "VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (provider, provider_event_id) DO UPDATE SET payload = EXCLUDED.payload RETURNING id",
        db.new_id(), n["provider"], n["providerEventId"], n["providerCallSid"], n["eventType"], n["rawPayload"], db.utcnow()))["id"]  # type: ignore[index]
    attempt = await _find_attempt(n["providerCallSid"])
    if not attempt:
        await db.execute("UPDATE bk.webhook_events SET processed_at = $2, processing_error = $3 WHERE id = $1", event_id, db.utcnow(),
                         "CallAttempt not found for providerCallSid")
        return {"accepted": True, "duplicate": False, "ignoredOutOfOrder": False, "webhookEventId": event_id, "callAttemptId": None,
                "callJobId": None, "resultingStatus": None}
    rank = RANK[n["status"]]
    upd_attempt, upd_job = rank > RANK[attempt["status"]], rank > RANK[attempt["jobStatus"]]
    terminal = n["status"] in TERMINAL
    now = db.utcnow()
    if upd_attempt or upd_job:
        async with db.Transaction() as conn:
            if upd_attempt:
                data: dict[str, Any] = {"status": n["status"]}
                if n["durationSeconds"] is not None:
                    data["durationSeconds"] = n["durationSeconds"]
                if terminal:
                    data["endedAt"] = now
                if n["errorCode"]:
                    data["errorCode"] = n["errorCode"]
                if n["errorMessage"]:
                    data["errorMessage"] = n["errorMessage"]
                await db.update("call_attempts", attempt["id"], data, conn=conn)
            if upd_job:
                data = {"status": n["status"]}
                if terminal:
                    data["completedAt"] = now
                if n["errorCode"]:
                    data["lastErrorCode"] = n["errorCode"]
                if n["errorMessage"]:
                    data["lastErrorMessage"] = n["errorMessage"]
                await db.update("call_jobs", attempt["callJobId"], data, conn=conn)
    if n["provider"] in ("bolna", "exotel") and n["status"] == "COMPLETED" and (n["durationSeconds"] or 0) > 0:
        await wallet.charge_completed_call(attempt["userId"], attempt["id"], n["durationSeconds"])
    if n["status"] == "COMPLETED" and (upd_attempt or n.get("rsvp")):
        await _record_outcome(attempt, n["provider"], n.get("transcript"), None, n["rawPayload"], n.get("rsvp"))
    await db.execute("UPDATE bk.webhook_events SET call_attempt_id = $2, processed_at = $3 WHERE id = $1", event_id, attempt["id"], now)
    return {"accepted": True, "duplicate": False, "ignoredOutOfOrder": not upd_attempt and not upd_job, "webhookEventId": event_id,
            "callAttemptId": attempt["id"], "callJobId": attempt["callJobId"], "resultingStatus": n["status"] if upd_attempt else attempt["status"]}


async def record_bridge_outcome(sid: str, transcript: str | None, rsvp: dict | None, end_reason: str | None) -> bool:
    attempt = await _find_attempt(sid)
    if not attempt:
        return False
    await _record_outcome(attempt, "exotel", transcript, "hi-IN", {"source": "voice-bridge", "endReason": end_reason},
                          rsvp if guest_turns(transcript) >= 2 else None)
    return True
