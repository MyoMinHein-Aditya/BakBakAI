"""Call providers: demo simulator, Bolna, Exotel. A provider places one call and reports what happened."""
from __future__ import annotations

import base64
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from urllib.parse import urlparse, urlencode

import httpx

from app import config
from app.errors import AppError, ConflictError

TIMEOUT = 15.0


@dataclass
class CallContext:
    event_title: str = ""
    event_starts_at: datetime | None = None
    event_venue: str | None = None
    timezone: str = "Asia/Kolkata"
    host_name: str | None = None


@dataclass
class CallInput:
    call_job_id: str
    attempt_no: int
    idempotency_key: str
    to_phone: str
    guest_name: str | None
    script_template: str | None
    language_code: str | None
    context: CallContext = field(default_factory=CallContext)
    agent_id: str | None = None


@dataclass
class CallResult:
    provider: str
    provider_call_sid: str
    status: str  # INITIATED | COMPLETED | FAILED | BUSY | NO_ANSWER
    duration_seconds: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    simulated_transcript: str | None = None
    detected_language: str | None = None


def render_script(template: str | None, values: dict[str, str]) -> str:
    if not template:
        return ""
    return re.sub(r"\{\{\s*([a-zA-Z_]+)\s*\}\}", lambda m: values.get(m.group(1), m.group(0)), template)


def _format_when(dt: datetime | None, tz: str) -> tuple[str, str]:
    if dt is None:
        return "", ""
    from datetime import timezone as _tz
    from zoneinfo import ZoneInfo

    try:
        local = dt.replace(tzinfo=_tz.utc).astimezone(ZoneInfo(tz))
    except Exception:
        local = dt
    hour = local.hour % 12 or 12
    return local.strftime("%A, %d %B %Y"), f"{hour}:{local.minute:02d} {'am' if local.hour < 12 else 'pm'}"


def script_values(inp: CallInput) -> dict[str, str]:
    ctx = inp.context
    date, time = _format_when(ctx.event_starts_at, ctx.timezone)
    return {
        "name": (inp.guest_name or "").strip() or "there",
        "host": (ctx.host_name or "").strip() or "the host",
        "event": ctx.event_title or "", "date": date, "time": time, "venue": ctx.event_venue or "",
    }


def bolna_user_data(inp: CallInput) -> dict[str, str]:
    v = script_values(inp)
    return {
        "guest_name": v["name"], "host_name": v["host"], "event_title": v["event"], "event_date": v["date"],
        "event_time": v["time"], "event_venue": v["venue"], "language": inp.language_code or "",
        "invitation_script": render_script(inp.script_template, v),
    }


# ---------------------------------------------------------------- demo
class DemoAdapter:
    provider = "demo-simulator"
    live = False

    async def initiate_call(self, inp: CallInput) -> CallResult:
        sid = f"demo-sid-{inp.call_job_id}-a{inp.attempt_no}"
        if inp.to_phone.endswith("0001") and inp.attempt_no == 1:
            return CallResult(self.provider, sid, "FAILED", 0, "DEMO_SIMULATED_TRANSIENT_FAILURE", "Simulated transient carrier failure on attempt 1")
        if inp.to_phone.endswith("0002"):
            return CallResult(self.provider, sid, "BUSY", 0, "DEMO_BUSY", "Simulated busy line")
        if inp.to_phone.endswith("0003"):
            return CallResult(self.provider, sid, "NO_ANSWER", 0, "DEMO_NO_ANSWER", "Simulated no answer")
        guest = (inp.guest_name or "").strip() or "Guest"
        lang = (inp.language_code or "").strip() or "en-IN"
        return CallResult(self.provider, sid, "COMPLETED", 18, detected_language=lang,
                          simulated_transcript=f"[DEMO_SIMULATION] Outbound greeting played for {guest}. Response requires host/AI review.")


# ---------------------------------------------------------------- bolna
class BolnaAdapter:
    provider = "bolna"
    live = True

    def __init__(self, api_key: str, agent_id: str | None, base_url: str | None, from_number: str | None):
        self.api_key, self.agent_id, self.from_number = api_key, agent_id, from_number
        self.base = (base_url or "https://api.bolna.ai").rstrip("/")

    async def initiate_call(self, inp: CallInput) -> CallResult:
        failed_sid = f"bolna-failed-{inp.call_job_id}-a{inp.attempt_no}"
        agent_id = inp.agent_id or self.agent_id
        if not agent_id:
            return CallResult(self.provider, failed_sid, "FAILED", 0, "BOLNA_NO_AGENT", "No Bolna agent is set for this call")
        body: dict[str, Any] = {"agent_id": agent_id, "recipient_phone_number": inp.to_phone, "user_data": bolna_user_data(inp)}
        if self.from_number:
            body["from_phone_number"] = self.from_number
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                resp = await client.post(f"{self.base}/call", json=body, headers={"Authorization": f"Bearer {self.api_key}"})
        except httpx.HTTPError:
            return CallResult(self.provider, failed_sid, "FAILED", 0, "BOLNA_UNREACHABLE", "Could not reach Bolna")
        try:
            payload = resp.json()
        except ValueError:
            payload = None
        execution = payload.get("execution_id") if isinstance(payload, dict) else None
        if not resp.is_success or not isinstance(execution, str):
            msg = payload.get("message") if isinstance(payload, dict) and isinstance(payload.get("message"), str) else f"Bolna returned {resp.status_code}"
            return CallResult(self.provider, failed_sid, "FAILED", 0, f"BOLNA_HTTP_{resp.status_code}", msg[:500])
        return CallResult(self.provider, execution, "INITIATED")


# ---------------------------------------------------------------- exotel
@dataclass
class ExotelConfig:
    account_sid: str
    api_key: str
    api_token: str
    subdomain: str
    caller_id: str
    app_id: str
    status_callback_url: str | None
    time_limit_seconds: int
    ring_seconds: int = 30

    def base(self) -> str:
        host = re.sub(r"^https?://", "", self.subdomain).rstrip("/")
        return f"https://{host}/v1/Accounts/{self.account_sid}"

    def auth(self) -> str:
        return "Basic " + base64.b64encode(f"{self.api_key}:{self.api_token}".encode()).decode()


def _is_local(url: str) -> bool:
    host = urlparse(url).hostname or ""
    return host in ("localhost", "127.0.0.1") or host.endswith(".local")


def exotel_status_callback_url(app_url: str, secret: str | None) -> str | None:
    if _is_local(app_url):
        return None
    p = urlparse(app_url)
    url = f"{p.scheme}://{p.netloc}/api/v1/webhooks/exotel/status"
    return f"{url}?{urlencode({'token': secret})}" if secret else url


def exotel_connect_body(cfg: ExotelConfig, call_job_id: str, to_phone: str) -> dict[str, str]:
    body = {
        "From": to_phone, "CallerId": cfg.caller_id,
        "Url": f"http://my.exotel.com/{cfg.account_sid}/exoml/start_voice/{cfg.app_id}",
        "CallType": "trans", "TimeLimit": str(cfg.time_limit_seconds), "TimeOut": str(cfg.ring_seconds),
        "CustomField": call_job_id[:128],
    }
    if cfg.status_callback_url:
        body.update({"StatusCallback": cfg.status_callback_url, "StatusCallbackEvents[0]": "terminal",
                     "StatusCallbackEvents[1]": "answered", "StatusCallbackContentType": "application/json"})
    return body


class ExotelAdapter:
    provider = "exotel"
    live = True

    def __init__(self, cfg: ExotelConfig):
        self.cfg = cfg

    async def initiate_call(self, inp: CallInput) -> CallResult:
        def failed(code: str, msg: str) -> CallResult:
            return CallResult(self.provider, f"exotel-failed-{inp.idempotency_key}", "FAILED", None, code, msg)

        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                resp = await client.post(
                    f"{self.cfg.base()}/Calls/connect", data=exotel_connect_body(self.cfg, inp.call_job_id, inp.to_phone),
                    headers={"Authorization": self.cfg.auth(), "Accept": "application/json"})
        except httpx.TimeoutException:
            return failed("EXOTEL_TIMEOUT", "Exotel did not answer in time. The call may still ring, so it was not retried.")
        except httpx.HTTPError:
            return failed("EXOTEL_NETWORK_ERROR", "Could not reach Exotel")
        try:
            data = resp.json()
        except ValueError:
            data = None
        if not resp.is_success:
            msg = ((data or {}).get("RestException") or {}).get("Message") if isinstance(data, dict) else None
            return failed(f"EXOTEL_HTTP_{resp.status_code}", msg or f"Exotel returned HTTP {resp.status_code}")
        sid = ((data or {}).get("Call") or {}).get("Sid") if isinstance(data, dict) else None
        if not sid:
            return failed("EXOTEL_NO_CALL_SID", "Exotel accepted the request but returned no call id")
        return CallResult(self.provider, sid, "INITIATED")


def extract_leg_sids(payload: Any) -> list[str]:
    found: list[str] = []

    def walk(v: Any) -> None:
        if isinstance(v, list):
            for i in v:
                walk(i)
        elif isinstance(v, dict):
            for k, inner in v.items():
                if re.fullmatch(r"(?i)(leg_?sid|sid)", k) and isinstance(inner, str) and inner:
                    if inner not in found:
                        found.append(inner)
                else:
                    walk(inner)

    walk(payload)
    return found


async def hangup_exotel_call(cfg: ExotelConfig, call_sid: str) -> dict[str, Any]:
    base = f"{cfg.base()}/Calls/{call_sid}"
    headers = {"Authorization": cfg.auth(), "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            legs = await client.get(f"{base}/ActiveLegs", headers=headers)
            if not legs.is_success:
                return {"ok": False, "legsHungUp": 0, "error": f"ActiveLegs HTTP {legs.status_code}"}
            try:
                sids = extract_leg_sids(legs.json())
            except ValueError:
                sids = []
            hung = 0
            for sid in sids:
                r = await client.put(f"{base}/Legs/{sid}", data={"Action": "hangup"}, headers=headers)
                hung += 1 if r.is_success else 0
            return {"ok": not sids or hung > 0, "legsHungUp": hung}
    except httpx.HTTPError as exc:
        return {"ok": False, "legsHungUp": 0, "error": type(exc).__name__}


def exotel_config_from_env() -> ExotelConfig:
    e = config.env
    missing = [n for n in ("EXOTEL_ACCOUNT_SID", "EXOTEL_API_KEY", "EXOTEL_API_TOKEN", "EXOTEL_CALLER_ID", "EXOTEL_APP_ID", "SARVAM_API_KEY") if not e(n)]
    if missing:
        raise ConflictError(f"Exotel is not configured. Missing: {', '.join(missing)}")
    return ExotelConfig(
        e("EXOTEL_ACCOUNT_SID"), e("EXOTEL_API_KEY"), e("EXOTEL_API_TOKEN"), e("EXOTEL_SUBDOMAIN", "api.exotel.com"),  # type: ignore[arg-type]
        e("EXOTEL_CALLER_ID"), e("EXOTEL_APP_ID"),  # type: ignore[arg-type]
        exotel_status_callback_url(config.app_url(), e("EXOTEL_WEBHOOK_SECRET")), config.env_int("MAX_CALL_SECONDS", 60) + 30)


def create_adapter():
    provider = config.voice_provider()
    if provider == "demo":
        return DemoAdapter()
    if provider == "bolna":
        if not config.env_bool("BOLNA_TELEPHONY_ENABLED"):
            raise ConflictError("VOICE_PROVIDER is bolna but BOLNA_TELEPHONY_ENABLED is not true, so no real calls will be placed.")
        if not config.env("BOLNA_API_KEY"):
            raise ConflictError("Bolna is not configured. Missing: BOLNA_API_KEY")
        return BolnaAdapter(config.env("BOLNA_API_KEY"), config.env("BOLNA_AGENT_ID"), config.env("BOLNA_BASE_URL"), config.env("BOLNA_FROM_NUMBER"))  # type: ignore[arg-type]
    if provider == "exotel":
        if not config.env_bool("EXOTEL_TELEPHONY_ENABLED"):
            raise ConflictError("VOICE_PROVIDER is exotel but EXOTEL_TELEPHONY_ENABLED is not true, so no real calls will be placed.")
        return ExotelAdapter(exotel_config_from_env())
    raise ConflictError("VOICE_PROVIDER sarvam is not available for outbound calls yet. Use demo, bolna or exotel.")
