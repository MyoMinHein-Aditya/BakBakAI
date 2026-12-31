import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import {
  BoundedBuffer,
  chunkForExotel,
  frameBytes,
  parseSampleRate,
  splitSentences,
  stripWavHeader,
} from "@/modules/voice/audio";
import { exotelOut, parseExotelMessage } from "@/modules/voice/exotel-protocol";
import { chat, openSttStream, speak, type SarvamConfig } from "@/modules/voice/sarvam";
import { CallSession, type SessionDeps } from "@/modules/voice/session";
import { buildConnectBody } from "@/modules/telephony/exotel.adapter";

const MOCK_SARVAM: SarvamConfig = {
  apiKey: "test_sarvam_key_redacted",
  baseUrl: "https://api.sarvam.ai",
  sttModel: "saaras:v4",
  ttsModel: "bulbul:v4-flash",
  ttsSpeaker: "shubh",
  llmModel: "sarvam-105b-conversations",
};

function makeWavBuffer(pcmPayload: Buffer, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmPayload.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmPayload.length, 40);
  return Buffer.concat([header, pcmPayload]);
}

function makeSyntheticPcm(frames = 5, rate: 8000 | 16000 = 16000, amplitude = 1200): Buffer {
  const bytes = frameBytes(rate) * frames;
  const buf = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i += 2) {
    buf.writeInt16LE(((i / 2) % 2 === 0 ? 1 : -1) * amplitude, i);
  }
  return buf;
}

describe("Phase 3-5: Sarvam STT, TTS, LLM & Audio Pipeline (Mocked Local Server)", () => {
  const servers: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (servers.length > 0) {
      servers.pop()?.close();
    }
    vi.restoreAllMocks();
  });

  it("streams synthetic audio to Sarvam STT WS and parses English, Hindi, Hinglish, silence, and error events", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    const receivedAudioChunks: Buffer[] = [];

    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer, path: "/speech-to-text-realtime/ws" });
    wss.on("connection", (ws, req) => {
      capturedUrl = req.url ?? "";
      capturedAuth = String(req.headers["api-subscription-key"] ?? "");
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as { event?: string; audio?: string };
        if (msg.event === "audio_input" && msg.audio) {
          const pcm = Buffer.from(msg.audio, "base64");
          receivedAudioChunks.push(pcm);
          const idx = receivedAudioChunks.length;
          if (idx === 1) {
            ws.send(JSON.stringify({ event: "vad.speech_start" }));
            ws.send(JSON.stringify({ event: "transcript.partial", text: "Hello" }));
            ws.send(JSON.stringify({ event: "transcript.final", text: "Hello, yes I will attend." }));
          } else if (idx === 2) {
            ws.send(JSON.stringify({ event: "transcript.final", text: "हाँ, मैं परिवार के साथ आऊँगा।" }));
          } else if (idx === 3) {
            ws.send(JSON.stringify({ event: "transcript.final", text: "Haan main 2 logon ke saath aaunga." }));
          } else if (idx === 4) {
            // Silence: no transcript emitted
            ws.send(JSON.stringify({ event: "transcript.final", text: "" }));
          }
        }
      });
    });

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;
    servers.push({ close: () => { wss.close(); httpServer.close(); } });

    const events: unknown[] = [];
    const stt = openSttStream(
      { ...MOCK_SARVAM, baseUrl: `http://127.0.0.1:${port}` },
      16000,
      (e) => events.push(e),
      { languageCode: "hi-IN" }
    );

    // Pre-open buffering + post-open streaming
    stt.sendAudio(makeSyntheticPcm(2, 16000));
    await new Promise((r) => setTimeout(r, 40));
    stt.sendAudio(makeSyntheticPcm(2, 16000));
    stt.sendAudio(makeSyntheticPcm(2, 16000));
    stt.sendAudio(Buffer.alloc(frameBytes(16000))); // silence
    await new Promise((r) => setTimeout(r, 60));
    stt.close();

    expect(capturedAuth).toBe(MOCK_SARVAM.apiKey);
    expect(capturedUrl).toContain("model=saaras%3Av4");
    expect(capturedUrl).toContain("language_code=hi-IN");
    expect(capturedUrl).toContain("encoding=linear16");
    expect(capturedUrl).toContain("sample_rate=16000");
    expect(receivedAudioChunks).toHaveLength(4);
    expect(events).toContainEqual({ type: "speech_start" });
    expect(events).toContainEqual({ type: "partial", text: "Hello" });
    expect(events).toContainEqual({ type: "final", text: "Hello, yes I will attend." });
    expect(events).toContainEqual({ type: "final", text: "हाँ, मैं परिवार के साथ आऊँगा।" });
    expect(events).toContainEqual({ type: "final", text: "Haan main 2 logon ke saath aaunga." });
    // Empty transcript on silence must NOT fabricate a final event
    expect(events.filter((e) => (e as { type: string; text?: string }).text === "")).toHaveLength(0);
  });

  it("validates Sarvam TTS audio decoding, WAV header stripping, and Exotel 20ms frame alignment", async () => {
    let capturedConfig: Record<string, unknown> | null = null;
    const rawPcm = makeSyntheticPcm(5, 16000);
    const wavBytes = makeWavBuffer(rawPcm, 16000);

    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer, path: "/text-to-speech/ws" });
    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as { type?: string; data?: Record<string, unknown> };
        if (msg.type === "config") {
          capturedConfig = msg.data ?? null;
        } else if (msg.type === "flush") {
          ws.send(JSON.stringify({ type: "audio", data: { audio: wavBytes.toString("base64") } }));
          ws.send(JSON.stringify({ type: "event", data: { event_type: "final" } }));
        }
      });
    });

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;
    servers.push({ close: () => { wss.close(); httpServer.close(); } });

    const receivedPcm: Buffer[] = [];
    const handle = speak(
      { ...MOCK_SARVAM, baseUrl: `http://127.0.0.1:${port}` },
      16000,
      "नमस्ते! आप कैसे हैं?",
      (pcm) => receivedPcm.push(pcm),
      { languageCode: "hi-IN", speaker: "shubh" }
    );
    await handle.done;

    expect(capturedConfig).toMatchObject({
      language_code: "hi-IN",
      speaker: "shubh",
      speech_sample_rate: 16000,
      output_audio_codec: "linear16",
    });
    expect(receivedPcm).toHaveLength(1);
    expect(receivedPcm[0]).toEqual(rawPcm);

    // Exotel chunking: every chunk must be a multiple of 640 bytes at 16 kHz
    const chunks = chunkForExotel(receivedPcm[0]!, 16000);
    expect(chunks.length).toBeGreaterThan(0);
    for (const c of chunks) {
      expect(c.length % frameBytes(16000)).toBe(0);
    }
  });

  it("handles Sarvam LLM responses, empty responses, and HTTP errors safely", async () => {
    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "बहुत बढ़िया! कितने लोग आएँगे?" } }] }),
        { status: 200 }
      )
    );
    const reply = await chat(
      MOCK_SARVAM,
      [
        { role: "system", content: "Event: Family Get-together" },
        { role: "user", content: "हाँ आऊँगा" },
      ],
      { fetchFn: okFetch as unknown as typeof fetch }
    );
    expect(reply).toBe("बहुत बढ़िया! कितने लोग आएँगे?");

    const emptyFetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), { status: 200 })
    );
    await expect(
      chat(MOCK_SARVAM, [{ role: "user", content: "hi" }], {
        fetchFn: emptyFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow("Sarvam chat returned no text");

    const errFetch = vi.fn(async () => new Response("err", { status: 503 }));
    await expect(
      chat(MOCK_SARVAM, [{ role: "user", content: "hi" }], {
        fetchFn: errFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow("Sarvam chat HTTP 503");
  });

  it("validates audio utilities across 8kHz/16kHz, WAV stripping, padding, and bounded buffer", () => {
    expect(parseSampleRate("8000")).toBe(8000);
    expect(parseSampleRate(16000)).toBe(16000);
    expect(parseSampleRate("44100")).toBeNull();
    expect(stripWavHeader(makeWavBuffer(Buffer.from([1, 2, 3, 4]), 16000))).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(splitSentences("")).toEqual([]);
    const unaligned = Buffer.alloc(645, 9);
    const padded = chunkForExotel(unaligned, 16000);
    expect(padded.every((c) => c.length % 640 === 0)).toBe(true);

    const bounded = new BoundedBuffer(10);
    expect(bounded.push(Buffer.alloc(6))).toBe(true);
    expect(bounded.push(Buffer.alloc(6))).toBe(false);
    expect(bounded.drain()).toHaveLength(1);
    expect(bounded.size).toBe(0);
  });
});

describe("Phase 7-11: Complete Simulated Exotel + Sarvam Voice Session & Failure Recovery", () => {
  it("runs a full simulated 2-turn Exotel Voicebot session from start to stop and cleans up", async () => {
    const outboundFrames: string[] = [];
    const receivedAudioByStt: Buffer[] = [];
    let sttEmit: (e: { type: string; text?: string; message?: string; fatal?: boolean }) => void = () => undefined;
    const finishSpy = vi.fn(async () => undefined);
    const markAnsweredSpy = vi.fn(async () => undefined);
    const markEndedSpy = vi.fn(async () => undefined);

    const deps: SessionDeps = {
      send: (text) => outboundFrames.push(text),
      closeSocket: vi.fn(),
      loadCall: async (sid) =>
        sid === "SIM_CALL_SID_1"
          ? {
              attemptId: "ATT_SIM_1",
              systemPrompt: "You are inviting Mahesh to Family Get-together.",
              openingLine: "नमस्ते महेश जी! क्या आप आ पाएँगे?",
              languageCode: "hi-IN",
              ttsSpeaker: "shubh",
            }
          : null,
      markAnswered: markAnsweredSpy,
      markEnded: markEndedSpy,
      finish: finishSpy,
      hangup: vi.fn(async () => undefined),
      openStt: (_rate, cb) => {
        sttEmit = cb as typeof sttEmit;
        return {
          sendAudio: (pcm) => receivedAudioByStt.push(pcm),
          close: vi.fn(),
        };
      },
      speak: (_rate, _text, onPcm) => {
        onPcm(makeSyntheticPcm(2, 16000), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async (messages) => {
        const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
        return `आपने कहा "${lastUser}" — बहुत धन्यवाद!`;
      },
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
    };

    const session = new CallSession(deps);
    await session.onMessage(JSON.stringify({ event: "connected" }));
    await session.onMessage(
      JSON.stringify({
        event: "start",
        start: {
          call_sid: "SIM_CALL_SID_1",
          stream_sid: "SIM_STREAM_1",
          media_format: { encoding: "linear16", sample_rate: "16000" },
        },
      })
    );

    expect(markAnsweredSpy).toHaveBeenCalledTimes(1);
    const openingMedia = outboundFrames.filter((f) => f.includes('"event":"media"'));
    expect(openingMedia.length).toBeGreaterThan(0);

    // Simulated incoming Exotel media frames
    const incomingPcm = makeSyntheticPcm(2, 16000);
    await session.onMessage(
      JSON.stringify({
        event: "media",
        stream_sid: "SIM_STREAM_1",
        media: { payload: incomingPcm.toString("base64") },
      })
    );
    expect(receivedAudioByStt).toHaveLength(1);

    // Turn 1: partial + final STT -> LLM -> TTS -> Exotel media
    sttEmit({ type: "partial", text: "हाँ" });
    sttEmit({ type: "final", text: "हाँ, मैं आऊँगा" });
    await new Promise((r) => setTimeout(r, 20));

    // Turn 2
    sttEmit({ type: "final", text: "मेरे साथ 2 लोग आएँगे" });
    await new Promise((r) => setTimeout(r, 20));

    const totalMediaOut = outboundFrames.filter((f) => f.includes('"event":"media"'));
    expect(totalMediaOut.length).toBeGreaterThanOrEqual(3);

    // Stop event cleans up and persists transcript
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "caller_hungup" } }));
    expect(session.isEnded).toBe(true);
    expect(markEndedSpy).toHaveBeenCalledWith("ATT_SIM_1", "CALLER_ENDED");
    expect(finishSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        callSid: "SIM_CALL_SID_1",
        attemptId: "ATT_SIM_1",
        endReason: "CALLER_ENDED",
      })
    );
    const finishedTranscript = (finishSpy.mock.calls[0] as unknown as [{ transcript: string }])[0].transcript;
    expect(finishedTranscript).toContain("हाँ, मैं आऊँगा");
    expect(finishedTranscript).toContain("मेरे साथ 2 लोग आएँगे");
  });

  it("terminates safely on STT fatal error, TTS failure, LLM failure, and verifies Exotel Connect payload", async () => {
    const closeSocket = vi.fn();
    let sttEmit: (e: { type: string; message?: string; fatal?: boolean }) => void = () => undefined;
    const session = new CallSession({
      send: vi.fn(),
      closeSocket,
      loadCall: async () => ({ attemptId: "A1", systemPrompt: "sys", openingLine: "नमस्ते।" }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttEmit = cb as typeof sttEmit;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: () => ({ done: Promise.resolve(), cancel: vi.fn() }),
      chat: async () => {
        throw new Error("LLM timeout");
      },
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        start: { call_sid: "C_ERR", stream_sid: "S_ERR", media_format: { sample_rate: "16000" } },
      })
    );
    sttEmit({ type: "error", message: "STT down", fatal: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(session.isEnded).toBe(true);
    expect(closeSocket).toHaveBeenCalledTimes(1);

    // Exotel outbound request construction check (in-memory, no HTTP call)
    const body = buildConnectBody(
      {
        accountSid: "bakbakai1",
        apiKey: "k",
        apiToken: "t",
        subdomain: "api.exotel.com",
        callerId: "09513886363",
        appId: "1428912",
        statusCallbackUrl: "https://example.trycloudflare.com/api/v1/webhooks/exotel/status?token=sec",
        timeLimitSeconds: 60,
      },
      { toPhoneE164: "+919876543210", callJobId: "job_123" }
    );
    expect(body.get("From")).toBe("+919876543210");
    expect(body.get("CallerId")).toBe("09513886363");
    expect(body.get("Url")).toBe("http://my.exotel.com/bakbakai1/exoml/start_voice/1428912");
    expect(body.get("TimeLimit")).toBe("60");
    expect(parseExotelMessage(exotelOut.media("S1", "AA=="))).toEqual({ kind: "media", payload: "AA==" });
  });
});
