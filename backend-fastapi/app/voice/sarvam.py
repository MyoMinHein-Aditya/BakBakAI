from __future__ import annotations

import asyncio
import base64
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx
import websockets

from app.voice.audio import strip_wav_header


@dataclass
class SarvamConfig:
    api_key: str
    base_url: str
    stt_model: str
    tts_model: str
    tts_speaker: str
    llm_model: str


def _ws_base(base: str) -> str:
    return base.replace("http", "ws", 1).rstrip("/")


async def _connect(url: str, header: str, key: str):
    # websockets renamed extra_headers -> additional_headers in v14
    try:
        return await websockets.connect(url, additional_headers={header: key}, max_size=None)
    except TypeError:
        return await websockets.connect(url, extra_headers={header: key}, max_size=None)


class SttStream:
    """Streams caller audio to Sarvam and reports transcripts through `on_event(dict)`."""

    def __init__(self, cfg: SarvamConfig, rate: int, on_event: Callable[[dict], Awaitable[None]]):
        self._cfg, self._rate, self._on_event = cfg, rate, on_event
        self._ws = None
        self._queue: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=200)
        self._tasks: list[asyncio.Task] = []

    def start(self) -> None:
        self._tasks.append(asyncio.create_task(self._run()))

    def send_audio(self, pcm: bytes) -> None:
        try:
            self._queue.put_nowait(pcm)
        except asyncio.QueueFull:
            pass  # bounded: drop audio rather than grow without limit

    async def _run(self) -> None:
        params = urlencode({"language_code": "hi-IN", "model": self._cfg.stt_model, "stream_type": "fast", "mode": "transcribe",
                            "endpointing": "vad", "encoding": "linear16", "sample_rate": self._rate, "silence_duration_ms": 700})
        try:
            self._ws = await _connect(f"{_ws_base(self._cfg.base_url)}/speech-to-text-realtime/ws?{params}", "API-SUBSCRIPTION-KEY", self._cfg.api_key)
        except Exception:
            await self._on_event({"type": "error", "message": "STT connection error", "fatal": True})
            return
        sender = asyncio.create_task(self._send_loop())
        try:
            async for raw in self._ws:
                try:
                    msg = json.loads(raw)
                except ValueError:
                    continue
                ev, text = msg.get("event"), msg.get("text")
                if ev == "vad.speech_start":
                    await self._on_event({"type": "speech_start"})
                elif ev == "transcript.partial" and text:
                    await self._on_event({"type": "partial", "text": text})
                elif ev == "transcript.final" and text:
                    await self._on_event({"type": "final", "text": text})
                elif ev == "error":
                    await self._on_event({"type": "error", "message": msg.get("message") or "STT error", "fatal": bool(msg.get("is_fatal"))})
        except Exception:
            await self._on_event({"type": "error", "message": "STT connection error", "fatal": True})
        finally:
            sender.cancel()

    async def _send_loop(self) -> None:
        while True:
            pcm = await self._queue.get()
            if pcm is None or self._ws is None:
                return
            await self._ws.send(json.dumps({"event": "audio_input", "audio": base64.b64encode(pcm).decode()}))

    async def close(self) -> None:
        try:
            if self._ws is not None:
                await self._ws.send(json.dumps({"event": "end"}))
                await self._ws.close()
        except Exception:
            pass
        for t in self._tasks:
            t.cancel()


class TtsHandle:
    def __init__(self, task: asyncio.Task):
        self._task = task

    async def done(self) -> None:
        try:
            await self._task
        except asyncio.CancelledError:
            pass

    def cancel(self) -> None:
        self._task.cancel()


def speak(cfg: SarvamConfig, rate: int, text: str, on_pcm: Callable[[bytes], None]) -> TtsHandle:
    async def run() -> None:
        ws = await _connect(f"{_ws_base(cfg.base_url)}/text-to-speech/ws?model={cfg.tts_model}", "Api-Subscription-Key", cfg.api_key)
        try:
            await ws.send(json.dumps({"type": "config", "data": {"language_code": "hi-IN", "speaker": cfg.tts_speaker, "pace": 1.0,
                                                                  "speech_sample_rate": rate, "output_audio_codec": "linear16"}}))
            await ws.send(json.dumps({"type": "text", "data": {"text": text}}))
            await ws.send(json.dumps({"type": "flush"}))
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                except ValueError:
                    continue
                data = msg.get("data") or {}
                if msg.get("type") == "audio" and data.get("audio"):
                    on_pcm(strip_wav_header(base64.b64decode(data["audio"])))
                elif msg.get("type") == "event" and data.get("event_type") == "final":
                    return
                elif msg.get("type") == "error":
                    raise RuntimeError(f"TTS error: {data.get('message') or 'unknown'}")
        finally:
            await ws.close()

    return TtsHandle(asyncio.create_task(run()))


async def chat(cfg: SarvamConfig, messages: list[dict], *, max_tokens: int = 160, temperature: float = 0.6, json_mode: bool = False) -> str:
    body = {"model": cfg.llm_model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens, "stream": False}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    async with httpx.AsyncClient(timeout=12) as client:
        r = await client.post(f"{cfg.base_url}/v1/chat/completions", json=body, headers={"Authorization": f"Bearer {cfg.api_key}"})
    if r.status_code >= 400:
        raise RuntimeError(f"Sarvam chat HTTP {r.status_code}")
    text = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    if not text:
        raise RuntimeError("Sarvam chat returned no text")
    return text
