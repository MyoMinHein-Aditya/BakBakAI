"""One live phone call: Exotel audio in -> Sarvam STT -> Sarvam LLM -> Sarvam TTS -> Exotel audio out."""
from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from app.voice.audio import chunk_for_exotel, parse_sample_rate, split_sentences
from app.voice.prompt import is_closing_phrase

log = logging.getLogger("bakbak.voice")

GOODBYE_LINE = "ठीक है, आपका बहुत धन्यवाद। आपसे मिलकर अच्छा लगा। नमस्ते!"
TIME_UP_LINE = "समय कम है, इसलिए मैं आपकी बात नोट कर लेता हूँ। बहुत धन्यवाद, नमस्ते!"
WRAP_UP_LEAD_SECONDS = 8


@dataclass
class CallRecord:
    attempt_id: str
    system_prompt: str
    opening_line: str


@dataclass
class SessionDeps:
    send: Callable[[str], Awaitable[None]]
    close_socket: Callable[[], Awaitable[None]]
    load_call: Callable[[str], Awaitable[CallRecord | None]]
    mark_answered: Callable[[str, Any, Any], Awaitable[None]]
    mark_ended: Callable[[str, str], Awaitable[None]]
    finish: Callable[[str, str, str, str], Awaitable[None]]  # call_sid, attempt_id, transcript, reason
    hangup: Callable[[str], Awaitable[None]]
    open_stt: Callable[[int, Callable[[dict], Awaitable[None]]], Any]
    speak: Callable[[int, str, Callable[[bytes], None]], Any]
    chat: Callable[[list[dict]], Awaitable[str]]
    max_call_seconds: int
    now: Callable[[], Any]


def _media(stream_sid: str | None, b64: str) -> str:
    return json.dumps({"event": "media", **({"stream_sid": stream_sid} if stream_sid else {}), "media": {"payload": b64}})


def _simple(event: str, stream_sid: str | None) -> str:
    return json.dumps({"event": event, **({"stream_sid": stream_sid} if stream_sid else {})})


def parse_exotel_message(raw: str) -> dict | None:
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    ev = data.get("event")
    if ev == "start":
        start = data.get("start")
        if not isinstance(start, dict) or not start.get("call_sid"):
            return None
        return {"kind": "start", "stream_sid": start.get("stream_sid") or data.get("stream_sid"), "call_sid": start["call_sid"],
                "sample_rate": (start.get("media_format") or {}).get("sample_rate")}
    if ev == "media":
        media = data.get("media")
        return {"kind": "media", "payload": media["payload"]} if isinstance(media, dict) and isinstance(media.get("payload"), str) else None
    if ev == "stop":
        return {"kind": "stop"}
    return {"kind": "ignored"}


class CallSession:
    def __init__(self, deps: SessionDeps):
        self.d = deps
        self.call_sid: str | None = None
        self.stream_sid: str | None = None
        self.rate = 8000
        self.record: CallRecord | None = None
        self.stt = None
        self.tts = None
        self.history: list[dict] = []
        self.transcript: list[str] = []
        self.guest_turns = 0
        self.generation = 0
        self.speaking = False
        self.ended = False
        self.starting = False
        self.close_after: str | None = None
        self._timers: list[asyncio.Task] = []
        self.dropped_frames = 0

    async def on_message(self, raw: str) -> None:
        if self.ended:
            return
        msg = parse_exotel_message(raw)
        if msg is None:
            await self.end("BRIDGE_ERROR")
        elif msg["kind"] == "start":
            await self._on_start(msg)
        elif msg["kind"] == "media":
            self._on_media(msg["payload"])
        elif msg["kind"] == "stop":
            await self.end("CALLER_ENDED")

    async def on_socket_closed(self) -> None:
        await self.end("CALLER_ENDED")

    async def _on_start(self, msg: dict) -> None:
        if self.call_sid or self.starting:
            return
        self.starting = True
        rate = parse_sample_rate(msg["sample_rate"])
        self.call_sid, self.stream_sid = msg["call_sid"], msg["stream_sid"]
        if not rate:
            await self.end("UNSUPPORTED_AUDIO")
            return
        self.rate = rate
        record = None
        for _ in range(6):
            record = await self.d.load_call(self.call_sid)
            if record:
                break
            await asyncio.sleep(0.5)
        if not record:
            await self.end("BRIDGE_ERROR")
            return
        self.record = record
        self.history = [{"role": "system", "content": record.system_prompt}]
        answered = self.d.now()
        await self.d.mark_answered(record.attempt_id, answered, answered + timedelta(seconds=self.d.max_call_seconds))
        total = self.d.max_call_seconds
        self._timers = [asyncio.create_task(self._after(max(0, total - WRAP_UP_LEAD_SECONDS), self._wrap_up)),
                        asyncio.create_task(self._after(total, lambda: self.end("MAX_DURATION_REACHED")))]
        self.stt = self.d.open_stt(rate, self._on_stt)
        await self._say(record.opening_line, True)

    @staticmethod
    async def _after(seconds: float, make) -> None:
        await asyncio.sleep(seconds)
        await make()

    async def _wrap_up(self) -> None:
        if self.ended:
            return
        self.generation += 1
        await self._interrupt()
        self.close_after = "MAX_DURATION_REACHED"
        await self._say(TIME_UP_LINE, False)

    def _on_media(self, payload: str) -> None:
        if not self.stt or self.ended:
            return
        pcm = base64.b64decode(payload) if payload else b""
        if pcm:
            self.stt.send_audio(pcm)

    async def _on_stt(self, event: dict) -> None:
        if self.ended:
            return
        kind = event["type"]
        if kind == "speech_start" and self.speaking and not self.close_after:
            self.generation += 1
            await self._interrupt()
        elif kind == "final":
            await self._on_guest_said(event["text"])
        elif kind == "error" and event.get("fatal"):
            await self.end("BRIDGE_ERROR")

    async def _interrupt(self) -> None:
        if self.tts:
            self.tts.cancel()
            self.tts = None
        self.speaking = False
        await self.d.send(_simple("clear", self.stream_sid))

    async def _on_guest_said(self, text: str) -> None:
        if self.close_after:
            return
        self.guest_turns += 1
        self.generation += 1
        mine = self.generation
        self.transcript.append(f"user: {text}")
        self.history.append({"role": "user", "content": text})
        if self.guest_turns >= 2 and is_closing_phrase(text):
            self.close_after = "AGENT_CLOSED"
            await self._say(GOODBYE_LINE, False)
            return
        try:
            reply = await self.d.chat(self.history)
        except Exception as exc:
            log.warning("LLM failed: %s", exc)
            await self.end("BRIDGE_ERROR")
            return
        if mine != self.generation or self.ended:
            return  # guest spoke again; this reply is stale
        self.history.append({"role": "assistant", "content": reply})
        await self._say(reply, False)

    async def _say(self, text: str, opening: bool) -> None:
        self.transcript.append(f"assistant: {text}")
        if opening:
            self.history.append({"role": "assistant", "content": text})
        mine = self.generation
        self.speaking = True
        loop = asyncio.get_running_loop()
        try:
            for sentence in split_sentences(text):
                if mine != self.generation or self.ended:
                    return

                def on_pcm(pcm: bytes) -> None:
                    if mine != self.generation or self.ended:
                        return
                    for chunk in chunk_for_exotel(pcm, self.rate):
                        loop.create_task(self.d.send(_media(self.stream_sid, base64.b64encode(chunk).decode())))

                self.tts = self.d.speak(self.rate, sentence, on_pcm)
                await self.tts.done()
        except Exception as exc:
            log.warning("TTS failed: %s", exc)
            await self.end("BRIDGE_ERROR")
            return
        if mine != self.generation or self.ended:
            return
        self.speaking = False
        if self.close_after:
            reason = self.close_after
            self._timers.append(asyncio.create_task(self._after(1.5, lambda: self.end(reason))))

    async def end(self, reason: str) -> None:
        if self.ended:
            return
        self.ended = True
        me = asyncio.current_task()
        for t in self._timers:
            if t is not me:
                t.cancel()
        self.generation += 1
        if self.tts:
            self.tts.cancel()
        if self.stt:
            await self.stt.close()
        sid, attempt = self.call_sid, self.record.attempt_id if self.record else None
        log.info("Call ended sid=%s reason=%s guest_turns=%s", sid, reason, self.guest_turns)
        if reason != "CALLER_ENDED":
            try:
                await self.d.send(_simple("stop", self.stream_sid))
            except Exception:
                pass
            if sid:
                try:
                    await self.d.hangup(sid)
                except Exception:
                    pass
        try:
            await self.d.close_socket()
        except Exception:
            pass
        if attempt:
            try:
                await self.d.mark_ended(attempt, reason)
            except Exception:
                pass
        if sid and attempt:
            try:
                await self.d.finish(sid, attempt, "\n".join(self.transcript), reason)
            except Exception as exc:
                log.warning("Saving the outcome failed: %s", exc)
