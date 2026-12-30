/**
 * Exotel streams raw 16-bit signed little-endian mono PCM, base64 in JSON. Sarvam streaming
 * STT/TTS accept and return the same (`linear16`) at 8000 or 16000 Hz, so no transcoding is
 * needed. We ask Sarvam for the exact sample rate Exotel announced in its `start` message.
 */
export const SUPPORTED_SAMPLE_RATES = [8000, 16000] as const;
export type SampleRate = (typeof SUPPORTED_SAMPLE_RATES)[number];

export function parseSampleRate(raw: unknown): SampleRate | null {
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : typeof raw === "number" ? raw : NaN;
  return n === 8000 || n === 16000 ? n : null;
}

/** Bytes in one 20 ms frame. Exotel wants outgoing audio in whole multiples of this. */
export function frameBytes(rate: SampleRate): number {
  return (rate * 2 * 20) / 1000; // 320 at 8 kHz, 640 at 16 kHz
}

/** Removes a WAV header if the TTS returned one, leaving raw PCM. */
export function stripWavHeader(buf: Buffer): Buffer {
  if (buf.length > 44 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    const dataAt = buf.indexOf("data", 12, "ascii");
    if (dataAt >= 0) return buf.subarray(dataAt + 8);
    return buf.subarray(44);
  }
  return buf;
}

/**
 * Splits PCM into ~100 ms chunks that are whole multiples of a 20 ms frame (Exotel plays a
 * trailing partial frame as a gap). The last chunk is padded with silence to a full frame.
 */
export function chunkForExotel(pcm: Buffer, rate: SampleRate, chunkMs = 100): Buffer[] {
  const frame = frameBytes(rate);
  const size = frame * Math.max(1, Math.round(chunkMs / 20));
  const chunks: Buffer[] = [];
  for (let at = 0; at < pcm.length; at += size) {
    let part = pcm.subarray(at, Math.min(at + size, pcm.length));
    const rest = part.length % frame;
    if (rest !== 0) {
      part = Buffer.concat([part, Buffer.alloc(frame - rest)]);
    }
    chunks.push(part);
  }
  return chunks;
}

/** Splits text into sentences for speaking one at a time (Hindi danda, ?, !, .). */
export function splitSentences(text: string): string[] {
  const parts = text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[।?!\.])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [];
}

/** A bounded FIFO of audio bytes so a slow consumer cannot grow memory without limit. */
export class BoundedBuffer {
  private chunks: Buffer[] = [];
  private bytes = 0;
  constructor(private readonly maxBytes: number) {}
  push(chunk: Buffer): boolean {
    if (this.bytes + chunk.length > this.maxBytes) return false; // dropped
    this.chunks.push(chunk);
    this.bytes += chunk.length;
    return true;
  }
  drain(): Buffer[] {
    const out = this.chunks;
    this.chunks = [];
    this.bytes = 0;
    return out;
  }
  get size(): number {
    return this.bytes;
  }
}
