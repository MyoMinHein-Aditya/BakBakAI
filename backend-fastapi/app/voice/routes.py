from __future__ import annotations

import hmac

from fastapi import APIRouter, Request, WebSocket
from fastapi.responses import JSONResponse, PlainTextResponse

from app import config
from app.voice import runtime

router = APIRouter()


@router.get("/health")
async def voice_health():
    exotel = all(config.env(k) for k in ("EXOTEL_ACCOUNT_SID", "EXOTEL_API_KEY", "EXOTEL_API_TOKEN", "EXOTEL_APP_ID"))
    open_calls = await runtime.count_open_calls()
    return {"ok": True, "openCalls": open_calls, "maxConcurrentCalls": runtime.max_concurrent(),
            "atCapacity": open_calls >= runtime.max_concurrent(), "maxCallSeconds": runtime.max_call_seconds(),
            "configured": {"exotel": exotel, "sarvamSpeaker": bool(config.env("SARVAM_TTS_SPEAKER"))}}


@router.get("/sweep")
async def sweep(request: Request):
    secret = config.env("EXOTEL_WEBHOOK_SECRET") or ""
    auth = request.headers.get("authorization", "")
    given = request.query_params.get("token") or (auth[7:] if auth.lower().startswith("bearer ") else "")
    if not secret or not given or not hmac.compare_digest(secret.encode(), given.encode()):
        return PlainTextResponse("Unauthorized", status_code=401)
    return JSONResponse({"ok": True, "hungUp": await runtime.sweep_overdue_calls()})


@router.websocket("/media")
async def media(ws: WebSocket):
    """Exotel Voicebot connects here: wss://KEY:TOKEN@<host>/api/voice/media?sample-rate=16000"""
    try:
        authorised = runtime.is_authorised(ws.headers.get("authorization"))
        runtime.sarvam_config()
    except Exception:
        await ws.close(code=1013)
        return
    if not authorised:
        await ws.close(code=1008)
        return
    if await runtime.count_open_calls() >= runtime.max_concurrent():
        runtime.health["rejected"] += 1
        await ws.close(code=1013)
        return
    await ws.accept()
    await runtime.attach_call(ws)
