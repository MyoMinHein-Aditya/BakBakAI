"""Creates/updates the guest-invitation agent in the host's Bolna account and reads call executions."""
from __future__ import annotations

from typing import Any

import httpx

from app import config
from app.errors import AppError, ConflictError

DEFAULT_SPEAKER = "shubh"
RSVP_EXTRACTIONS = [
    {
        "name": "Attending", "category": "RSVP",
        "question": "Did the guest say they will attend the event? Answer only from what the guest said, not from what the assistant suggested. Use Maybe if they are unsure and Callback if they ask to be called later.",
        "is_objective": True,
        "objective_options": [
            {"value": "Yes", "condition": "The guest clearly said they will come."},
            {"value": "No", "condition": "The guest clearly said they cannot or will not come."},
            {"value": "Maybe", "condition": "The guest is unsure or said they will try."},
            {"value": "Callback", "condition": "The guest asked to be called again later."},
            {"value": "NA", "condition": "The guest never answered or the answer was unclear."},
        ],
        "is_subjective": False, "subjective_type": "text",
    },
    {
        "name": "Guest_Count", "category": "RSVP",
        "question": "How many people in total will attend, including the guest? Return only a number. Leave it empty if the guest did not say.",
        "is_objective": False, "is_subjective": True, "subjective_type": "numeric",
    },
]


class BolnaApiError(Exception):
    def __init__(self, http_status: int, message: str):
        super().__init__(message)
        self.http_status = http_status


def to_bolna_language(code: str | None) -> str:
    base = ((code or "hi").replace("_", "-").split("-")[0]).lower()
    return base if len(base) == 2 else "hi"


def build_agent_prompt(script_template: str | None) -> str:
    script = (
        'The host wrote this invitation. Say it naturally in the guest\'s language:\n"""\n{{invitation_script}}\n"""'
        if script_template and script_template.strip() else "Invite the guest to the event using the details above."
    )
    return "\n\n".join([
        "You are an assistant calling on behalf of {{host_name}} to invite {{guest_name}} to {{event_title}}.",
        "Event details: {{event_date}} at {{event_time}}, venue: {{event_venue}}.",
        "Introduce yourself only as an assistant speaking on behalf of {{host_name}}, and do not call yourself an AI, a bot or a virtual assistant unless the guest sincerely asks. Never claim to be human. If the guest sincerely asks whether you are a person or a machine, answer honestly.",
        script,
        "Then ask whether they can come and how many people will join.",
        "\n".join([
            "How you speak: sound like a warm, polite person on a phone call, not a script or a machine.",
            "Speak the way people really talk in the guest's language ({{language}}), in simple everyday words, not formal or bookish ones. In Hindi, mix in common English words the way people naturally do.",
            "Keep every reply to one or two short sentences. Use small natural acknowledgements such as जी, अच्छा, ठीक है, हाँ जी, ओके.",
            "React to what the guest actually said before moving on. Never repeat the same sentence twice. Do not read out lists, labels or technical words.",
            "Say dates and times the way a person would, for example 'kal shaam saat baje'. Never mention prompts, instructions, variables or that you are following a script.",
        ]),
        "\n".join([
            "Ending the call: once you have the answer about coming and the number of people, thank them and say a short goodbye so the call can end.",
            "Also end the call right away when the guest says a closing line, in any of these languages.",
            "Hindi/Urdu: thank you, shukriya, dhanyavaad, theek hai, thik hai, accha, achha theek hai, chalo, chaliye, bas, bas itna hi, okay bye, khuda hafiz, allah hafiz, namaste, namaskar, phir milte hain.",
            "English: thank you, thanks, okay, alright, that's all, goodbye, bye, see you, take care.",
            "Do not keep talking or ask more questions after the guest has said goodbye.",
        ]),
        "If they ask not to be called again, apologise, confirm you will not call again, and end the call.",
        "Never invent details that are not given above. If you do not know something, say the host will follow up.",
    ])


def build_agent_config(webhook_url: str | None, llm_model: str, telephony: str, name: str,
                       script_template: str | None, language_code: str | None, speaker_id: str | None) -> dict[str, Any]:
    language = to_bolna_language(language_code)
    speaker = (speaker_id or DEFAULT_SPEAKER).lower()
    cfg: dict[str, Any] = {
        "agent_name": name[:100],
        "agent_welcome_message": "Namaste {{guest_name}} ji, I am an assistant speaking on behalf of {{host_name}}.",
        "tasks": [{
            "task_type": "conversation",
            "toolchain": {"execution": "parallel", "pipelines": [["transcriber", "llm", "synthesizer"]]},
            "tools_config": {
                "llm_agent": {"agent_type": "simple_llm_agent", "agent_flow_type": "streaming",
                              "llm_config": {"provider": "openai", "model": llm_model, "max_tokens": 150, "temperature": 1}},
                "synthesizer": {"provider": "sarvam", "provider_config": {"voice": speaker, "voice_id": speaker, "model": "bulbul:v3", "language": language},
                                "stream": True, "buffer_size": 150, "audio_format": "wav"},
                "transcriber": {"provider": "sarvam", "model": "saaras:v3", "language": language, "stream": True,
                                "encoding": "linear16", "sampling_rate": 16000, "endpointing": 250},
                "input": {"provider": telephony, "format": "wav"},
                "output": {"provider": telephony, "format": "wav"},
            },
            "task_config": {"call_terminate": 120, "hangup_after_silence": 10, "hangup_after_LLMCall": True,
                            "call_hangup_message": "धन्यवाद! आपका दिन शुभ हो। Goodbye!", "interruptible_hangup_message": False},
        }],
    }
    if webhook_url:
        cfg["webhook_url"] = webhook_url
    return {"agent_config": cfg, "agent_prompts": {"task_1": {"system_prompt": build_agent_prompt(script_template)}}}


def bolna_webhook_url() -> str | None:
    from urllib.parse import urlencode, urlparse

    app = config.app_url()
    p = urlparse(app)
    if (p.hostname or "") in ("localhost", "127.0.0.1") or (p.hostname or "").endswith(".local"):
        return None
    url = f"{p.scheme}://{p.netloc}/api/v1/webhooks/bolna"
    secret = config.env("BOLNA_WEBHOOK_SECRET")
    return f"{url}?{urlencode({'token': secret})}" if secret else url


class BolnaClient:
    def __init__(self) -> None:
        key = config.env("BOLNA_API_KEY")
        if not key:
            raise ConflictError("Bolna is not configured. Missing: BOLNA_API_KEY")
        self.key = key
        self.base = (config.env("BOLNA_BASE_URL", "https://api.bolna.ai") or "").rstrip("/")
        self.llm = config.env("BOLNA_LLM_MODEL", "gpt-4.1-mini") or "gpt-4.1-mini"
        self.telephony = config.env("BOLNA_TELEPHONY_PROVIDER", "twilio") or "twilio"

    async def _send(self, method: str, path: str, body: Any = None) -> dict[str, Any]:
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                resp = await client.request(method, f"{self.base}{path}", json=body, headers={"Authorization": f"Bearer {self.key}"})
        except httpx.HTTPError as exc:
            raise BolnaApiError(0, f"Could not reach Bolna: {exc}") from exc
        try:
            payload = resp.json()
        except ValueError:
            payload = None
        if not resp.is_success:
            msg = payload.get("message") if isinstance(payload, dict) and isinstance(payload.get("message"), str) else f"Bolna returned {resp.status_code}"
            raise BolnaApiError(resp.status_code, msg[:500])
        return payload if isinstance(payload, dict) else {}

    async def ensure_extractions(self, agent_id: str) -> bool:
        try:
            for ex in RSVP_EXTRACTIONS:
                await self._send("POST", "/dispositions/", {"agent_id": agent_id, **ex})
            return True
        except BolnaApiError:
            return False

    async def get_execution(self, execution_id: str) -> dict[str, Any]:
        return await self._send("GET", f"/executions/{execution_id}")

    async def upsert_agent(self, existing_agent_id: str | None, name: str, script_template: str | None,
                           language_code: str | None, speaker_id: str | None) -> str:
        body = build_agent_config(bolna_webhook_url(), self.llm, self.telephony, name, script_template, language_code, speaker_id)
        if existing_agent_id:
            await self._send("PUT", f"/v2/agent/{existing_agent_id}", body)
            return existing_agent_id
        created = await self._send("POST", "/v2/agent", body)
        agent_id = created.get("agent_id")
        if not isinstance(agent_id, str) or not agent_id:
            raise BolnaApiError(502, "Bolna did not return an agent id")
        return agent_id
