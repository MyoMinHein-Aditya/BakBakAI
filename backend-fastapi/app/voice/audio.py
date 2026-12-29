from __future__ import annotations

import re


def parse_sample_rate(raw) -> int | None:
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return None
    return n if n in (8000, 16000) else None


def frame_bytes(rate: int) -> int:
    return rate * 2 * 20 // 1000  # 320 at 8 kHz, 640 at 16 kHz


def strip_wav_header(buf: bytes) -> bytes:
    if len(buf) > 44 and buf[:4] == b"RIFF" and buf[8:12] == b"WAVE":
        at = buf.find(b"data", 12)
        return buf[at + 8:] if at >= 0 else buf[44:]
    return buf


def chunk_for_exotel(pcm: bytes, rate: int, chunk_ms: int = 100) -> list[bytes]:
    frame = frame_bytes(rate)
    size = frame * max(1, round(chunk_ms / 20))
    out = []
    for at in range(0, len(pcm), size):
        part = pcm[at:at + size]
        rest = len(part) % frame
        if rest:
            part += b"\x00" * (frame - rest)
        out.append(part)
    return out


def split_sentences(text: str) -> list[str]:
    text = re.sub(r"\s+", " ", text).strip()
    return [s.strip() for s in re.split(r"(?<=[।?!\.])\s+", text) if s.strip()]
