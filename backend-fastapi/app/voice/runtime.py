from __future__ import annotations

import base64
import hmac
import json
import logging
import re
import zoneinfo
from datetime import timedelta

from fastapi import WebSocket

from app import config, db, telephony, webhooks
from app.errors import ConflictError
from app.voice import sarvam
from app.voice.prompt import PromptContext, build_opening_line, build_system_prompt
from app.voice.session import CallRecord, CallSession, SessionDeps

log = logging.getLogger("bakbak.voice")
health = {"active": 0, "total": 0, "rejected": 0, "failed": 0, "max_duration": 0, "sweeper": 0}


def max_call_seconds() -> int:
    return max(10, min(600, config.env_int("MAX_CALL_SECONDS", 60)))


def max_concurrent() -> int:
    return max(1, config.env_int("VOICE_MAX_CONCURRENT_CALLS", 5))


def sarvam_config() -> sarvam.SarvamConfig:
    speaker = config.env("SARVAM_TTS_SPEAKER")
    key = config.env("SARVAM_API_KEY")
    if not speaker or not key:
        raise ConflictError("Voice bridge is not configured: SARVAM_API_KEY and SARVAM_TTS_SPEAKER are required")
    return sarvam.SarvamConfig(key, config.env("SARVAM_BASE_URL") or "https://api.sarvam.ai", config.env("SARVAM_STT_MODEL") or "saaras:v4",
                               config.env("SARVAM_TTS_MODEL") or "bulbul:v4-flash", speaker, config.env("SARVAM_LLM_MODEL") or "sarvam-105b-conversations")


def is_authorised(header: str | None) -> bool:
    cfg = telephony.exotel_config_from_env()
    if not header or not header.lower().startswith("basic "):
        return False
    try:
        actual = base64.b64decode(header[6:]).decode()
    except Exception:
        return False
    return hmac.compare_digest(f"{cfg.api_key}:{cfg.api_token}".encode(), actual.encode())


def _when(starts_at, tz: str) -> tuple[str, str]:
    if not starts_at:
        return "", ""
    try:
        local = starts_at.replace(tzinfo=zoneinfo.ZoneInfo("UTC")).astimezone(zoneinfo.ZoneInfo(tz))
    except Exception:
        local = starts_at
    return local.strftime("%d %B %Y"), local.strftime("%I:%M %p")


async def load_call(call_sid: str) -> CallRecord | None:
    a = await db.fetchrow(
        "SELECT a.id, g.name AS guest_name, c.script_template AS campaign_script, e.title, e.starts_at, e.venue, e.timezone, "
        "e.script_template AS event_script, u.name AS host_name FROM bk.call_attempts a "
        "JOIN bk.call_jobs j ON j.id = a.call_job_id JOIN bk.guests g ON g.id = j.guest_id JOIN bk.campaigns c ON c.id = j.campaign_id "
        "JOIN bk.events e ON e.id = j.event_id JOIN bk.users u ON u.id = e.user_id "
        "WHERE a.provider_call_sid = $1 AND a.provider = 'exotel'", call_sid)
    if not a:
        return None
    date, time = _when(a["startsAt"], a["timezone"])
    ctx = PromptContext(a["guestName"], a["hostName"], a["title"], date, time, a["venue"])
    script = a["campaignScript"] or a["eventScript"]
    return CallRecord(a["id"], build_system_prompt(ctx, script), build_opening_line(ctx, script))


_EXTRACT_PROMPT = """Read this phone call between an assistant and a guest invited to an event.
Reply with JSON only: {"attending":"yes"|"no"|"maybe"|"callback"|"na","guest_count":number|null}
- "yes" only if the guest clearly said they will come. "no" only if they clearly declined.
- "maybe" if unsure, "callback" if they asked to be called later, "na" if there is no clear answer.
- guest_count is the total number of people coming, including the guest, or null if not said.
Never guess from a greeting or a short "okay"."""
_MAP = {"yes": "CONFIRMED", "no": "DECLINED", "maybe": "MAYBE", "callback": "CALLBACK_REQUESTED", "na": "UNCLEAR"}


async def extract_rsvp(transcript: str, cfg: sarvam.SarvamConfig) -> dict | None:
    text = await sarvam.chat(cfg, [{"role": "system", "content": _EXTRACT_PROMPT}, {"role": "user", "content": transcript}],
                             max_tokens=80, temperature=0, json_mode=True)
    m = re.search(r"\{[\s\S]*\}", text)
    if not m:
        return None
    parsed = json.loads(m.group(0))
    status = _MAP.get(str(parsed.get("attending", "na")).lower(), "UNCLEAR")
    count = parsed.get("guest_count")
    count = int(count) if isinstance(count, (int, float)) and not isinstance(count, bool) else None
    headcount = count if count is not None and 0 <= count <= 50 else None
    return {"status": status, "headcount": 0 if status == "DECLINED" else headcount, "confidence": None}


async def count_open_calls() -> int:
    return await db.fetchval("SELECT count(*) FROM bk.call_attempts WHERE provider = 'exotel' AND answered_at IS NOT NULL AND end_reason IS NULL AND deadline_at > $1",
                             db.utcnow())


async def attach_call(ws: WebSocket) -> None:
    sarv, exo = sarvam_config(), telephony.exotel_config_from_env()
    health["active"] += 1
    health["total"] += 1

    async def send(text: str) -> None:
        await ws.send_text(text)

    async def mark_answered(attempt_id, answered, deadline) -> None:
        await db.execute("UPDATE bk.call_attempts SET answered_at = $2, deadline_at = $3, updated_at = $2 WHERE id = $1", attempt_id, answered, deadline)

    async def mark_ended(attempt_id, reason) -> None:
        if reason == "MAX_DURATION_REACHED":
            health["max_duration"] += 1
        if reason in ("BRIDGE_ERROR", "UNSUPPORTED_AUDIO"):
            health["failed"] += 1
        await db.execute("UPDATE bk.call_attempts SET end_reason = $2, updated_at = $3 WHERE id = $1", attempt_id, reason, db.utcnow())

    async def finish(sid, attempt_id, transcript, reason) -> None:
        try:
            rsvp = await extract_rsvp(transcript, sarv)
        except Exception:
            rsvp = None
        await webhooks.record_bridge_outcome(sid, transcript, rsvp, reason)

    async def hangup(sid) -> None:
        result = await telephony.hangup_exotel_call(exo, sid)
        if not result.get("ok"):
            log.warning("Exotel hangup did not confirm: %s", result.get("error"))

    def open_stt(rate, on_event):
        s = sarvam.SttStream(sarv, rate, on_event)
        s.start()
        return s

    session = CallSession(SessionDeps(
        send=send, close_socket=ws.close, load_call=load_call, mark_answered=mark_answered, mark_ended=mark_ended, finish=finish,
        hangup=hangup, open_stt=open_stt, speak=lambda rate, text, on_pcm: sarvam.speak(sarv, rate, text, on_pcm),
        chat=lambda messages: sarvam.chat(sarv, messages), max_call_seconds=max_call_seconds(), now=db.utcnow))
    try:
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                break
            if message.get("text") is not None:
                await session.on_message(message["text"])
    except Exception:
        pass
    finally:
        health["active"] = max(0, health["active"] - 1)
        await session.on_socket_closed()


async def sweep_overdue_calls() -> int:
    exo = telephony.exotel_config_from_env()
    overdue = await db.fetch(
        "SELECT id, provider_call_sid FROM bk.call_attempts WHERE provider = 'exotel' AND deadline_at < $1 AND ended_at IS NULL "
        "AND status IN ('INITIATED','RINGING','ANSWERED') AND provider_call_sid IS NOT NULL LIMIT 50", db.utcnow() - timedelta(seconds=5))
    for a in overdue:
        result = await telephony.hangup_exotel_call(exo, a["providerCallSid"])
        health["sweeper"] += 1
        now = db.utcnow()
        if result.get("ok"):
            await db.execute("UPDATE bk.call_attempts SET end_reason = 'MAX_DURATION_REACHED', ended_at = $2, updated_at = $2 WHERE id = $1", a["id"], now)
        else:
            await db.execute("UPDATE bk.call_attempts SET end_reason = 'MAX_DURATION_REACHED', updated_at = $2 WHERE id = $1", a["id"], now)
    return len(overdue)
