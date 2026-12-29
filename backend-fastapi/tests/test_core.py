import asyncio
import base64
import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.phone import try_normalize
from app.security import hash_password, verify_password
from app.voice.audio import chunk_for_exotel, split_sentences, strip_wav_header
from app.voice.prompt import PromptContext, build_opening_line, build_system_prompt, is_closing_phrase
from app.voice.session import CallRecord, CallSession, SessionDeps

client = TestClient(app)


def test_unauthenticated_envelope():
    r = client.get("/api/v1/events")
    assert r.status_code == 401
    body = r.json()
    assert body["ok"] is False and body["error"]["code"] == "UNAUTHORIZED"
    assert r.headers["x-request-id"]


def test_unknown_route_envelope():
    r = client.get("/api/v1/nope")
    assert r.status_code == 404 and r.json()["ok"] is False


def test_sweep_requires_token():
    assert client.get("/api/voice/sweep").status_code == 401


def test_phone():
    assert try_normalize("98765 43210")[0] == "+919876543210"
    assert try_normalize("abc")[0] is None


def test_password_roundtrip():
    h = asyncio.run(hash_password("secret-pass"))
    assert h.startswith("scrypt$")
    assert asyncio.run(verify_password("secret-pass", h))
    assert not asyncio.run(verify_password("wrong", h))


def test_audio():
    assert all(len(c) % 320 == 0 for c in chunk_for_exotel(b"\x01" * 1000, 8000))
    assert strip_wav_header(b"RIFF" + b"\0" * 4 + b"WAVE" + b"\0" * 20 + b"data" + b"\0" * 4 + b"PCM" * 5).endswith(b"PCM" * 5)
    assert split_sentences("नमस्ते। आप कैसे हैं? ठीक") == ["नमस्ते।", "आप कैसे हैं?", "ठीक"]


def test_closing_phrases():
    for t in ("thank you", "ठीक है", "theek hai bye", "shukriya"):
        assert is_closing_phrase(t)
    assert not is_closing_phrase("मैं आऊँगा")


def test_prompt_never_says_ai_intro_and_fills():
    ctx = PromptContext("Ravi", "Anita", "Kitty Party", "1 Jan", "6 PM", "Home")
    p = build_system_prompt(ctx, "Hi {{name}} from {{host}}")
    assert "Hi Ravi from Anita" in p and "{{" not in p.replace("{{placeholder}}", "")
    assert "Anita" in build_opening_line(ctx, None)


class FakeStt:
    def send_audio(self, pcm): pass
    async def close(self): pass


class FakeTts:
    async def done(self): pass
    def cancel(self): pass


def test_session_flow_and_goodbye():
    sent, events = [], {}

    async def run():
        async def send(t): sent.append(t)
        async def noop(*a): pass
        async def load(sid): return CallRecord("att1", "sys", "नमस्ते। क्या आप आएँगे?")
        async def finish(*a): events["finish"] = a
        async def ended(a, r): events["ended"] = r
        async def chat(m): return "ठीक है, कितने लोग?"
        holder = {}
        def open_stt(rate, cb):
            holder["cb"] = cb
            return FakeStt()
        s = CallSession(SessionDeps(send=send, close_socket=noop, load_call=load, mark_answered=noop, mark_ended=ended, finish=finish,
                                    hangup=noop, open_stt=open_stt, speak=lambda r, t, cb: FakeTts(), chat=chat,
                                    max_call_seconds=60, now=lambda: __import__("datetime").datetime(2026, 1, 1)))
        await s.on_message(json.dumps({"event": "start", "start": {"call_sid": "X1", "media_format": {"sample_rate": "8000"}}}))
        await holder["cb"]({"type": "final", "text": "haan aaunga"})
        await holder["cb"]({"type": "final", "text": "5 log, thank you"})
        await asyncio.sleep(1.8)
        return s

    s = asyncio.run(run())
    assert s.ended and events["ended"] == "AGENT_CLOSED"
    assert "user: haan aaunga" in events["finish"][2]
    assert any('"stop"' in m for m in sent)


def test_unsupported_rate_ends():
    ended = {}

    async def run():
        async def noop(*a): pass
        async def mend(a, r): ended["r"] = r
        s = CallSession(SessionDeps(send=noop, close_socket=noop, load_call=noop, mark_answered=noop, mark_ended=mend, finish=noop, hangup=noop,
                                    open_stt=None, speak=None, chat=None, max_call_seconds=60, now=lambda: None))
        await s.on_message(json.dumps({"event": "start", "start": {"call_sid": "X", "media_format": {"sample_rate": "44100"}}}))
        return s

    assert asyncio.run(run()).ended
