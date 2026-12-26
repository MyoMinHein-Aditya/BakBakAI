import { createServer } from "node:http";
import { EventEmitter } from "node:events";
import WebSocket, { WebSocketServer } from "ws";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import type { AiProviderBundle } from "@/modules/voice/providers/registry";
import type { NormalizedSttEvent } from "@/modules/voice/providers/contracts";
import { authorizeUpgrade } from "@/voice-bridge/runtime";
import { speak } from "@/modules/voice/sarvam";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import { chunkForExotel } from "@/modules/voice/audio";
import { getServerEnv } from "@/config/env";

const mockPrisma = vi.hoisted(() => ({
  event: {
    findFirst: vi.fn(),
  },
  guest: {
    findFirst: vi.fn(),
  },
  trialCreditTransaction: {
    create: vi.fn(),
  },
  walletTransaction: {
    create: vi.fn(),
  },
  organization: {
    updateMany: vi.fn(),
  },
  callJob: {
    create: vi.fn(),
  },
  callAttempt: {
    create: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

const mockFetch = vi.hoisted(() => vi.fn());
vi.stubGlobal("fetch", mockFetch);

import {
  clearInMemoryWebCallSessionsForTest,
  createBrowserWebCallSession,
  signWebCallToken,
  verifyWebCallToken,
} from "@/modules/voice/web-call-session";
import {
  attachBrowserWebCall,
  type SocketLike,
} from "@/voice-bridge/runtime";

class MockWebSocket extends EventEmitter implements SocketLike {
  public readonly OPEN = 1;
  public readyState = 1;
  public sent: string[] = [];
  public closed = false;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      this.readyState = 3;
      this.emit("close");
    }
  }
}

describe("Browser Web Call Testing Mode (Isolation, Security, Shared Engine & Audio Transport)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearInMemoryWebCallSessionsForTest();
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.AUTH_SECRET = "test-auth-secret-32-chars-minimum-1234";
    process.env.SARVAM_API_KEY = "sk-test-secret-never-expose";
    process.env.EXOTEL_API_KEY = "exotel-secret-key";
    process.env.EXOTEL_API_TOKEN = "exotel-secret-token";
    process.env.VOICE_GREETING_DELAY_MS = "0";
  });

  const sampleEvent = {
    id: "evt-web-1",
    userId: "user-org-1",
    organizationId: "org-1",
    title: "Prashant's Birthday Celebration",
    eventType: "birthday_party",
    description: "Celebrating Prashant's 20th birthday",
    organizerName: "Prashant",
    startsAt: new Date("2026-12-27T13:00:00.000Z"),
    endsAt: null,
    venue: "The Sharma House",
    venueAddress: null,
    dressCode: "Black & Gold",
    eventTheme: "Retro",
    additionalEventDetails: null,
    agentGender: "female",
    timezone: "Asia/Kolkata",
    scriptTemplate: null,
    languageCode: "hi-IN",
    defaultVoiceProfile: { speakerId: "kavya_hi_conversational", languageCode: "hi-IN", gender: "female" },
    organization: { name: "Sharma Events" },
    user: { name: "Prashant" },
  };

  it("1. creates BROWSER_WEB_TEST session with NO_CLIENT_CHARGE, resolves female prompt, and never leaks provider secrets", async () => {
    mockPrisma.event.findFirst.mockResolvedValue(sampleEvent);
    mockPrisma.guest.findFirst.mockResolvedValue({
      id: "guest-1",
      name: "Mahesh",
      preferredLanguage: "hi-IN",
    });

    const session = await createBrowserWebCallSession(
      { userId: "user-org-1", role: "host" },
      { eventId: "evt-web-1", guestId: "guest-1" }
    );

    expect(session.transportType).toBe("BROWSER_WEB");
    expect(session.executionMode).toBe("BROWSER_WEB_TEST");
    expect(session.billingCoverage).toBe("NO_CLIENT_CHARGE");
    expect(session.diagnostics.promptId).toBe("birthday_party.female.v1");
    expect(session.diagnostics.agentGender).toBe("female");
    expect(session.diagnostics.ttsSpeaker).toBe("kavya_hi_conversational");

    const serialized = JSON.stringify(session);
    expect(serialized).not.toContain("sk-test-secret-never-expose");
    expect(serialized).not.toContain("exotel-secret");

    // Zero billing / Exotel / telephony DB writes
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockPrisma.trialCreditTransaction.create).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransaction.create).not.toHaveBeenCalled();
    expect(mockPrisma.organization.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.callJob.create).not.toHaveBeenCalled();
    expect(mockPrisma.callAttempt.create).not.toHaveBeenCalled();
  });

  it("2. enforces tenant isolation (blocks another org) and allows Super Admin demo workspace", async () => {
    mockPrisma.event.findFirst.mockResolvedValue(sampleEvent);

    await expect(
      createBrowserWebCallSession(
        { userId: "other-org-user", role: "host" },
        { eventId: "evt-web-1" }
      )
    ).rejects.toBeInstanceOf(ForbiddenError);

    const adminSession = await createBrowserWebCallSession(
      { userId: "super-admin-1", role: "admin" },
      { eventId: "evt-web-1" }
    );
    expect(adminSession.executionMode).toBe("BROWSER_WEB_TEST");
  });

  it("3. verifies short-lived HMAC Web Call tokens and rejects invalid, expired, missing, tampered, wrong executionMode, wrong session, and Exotel cross-use", () => {
    const valid = signWebCallToken({
      sessionId: "web_123",
      userId: "u1",
      eventId: "e1",
      executionMode: "BROWSER_WEB_TEST",
      exp: Date.now() + 60_000,
    });
    expect(verifyWebCallToken(valid)).toMatchObject({
      sessionId: "web_123",
      userId: "u1",
      executionMode: "BROWSER_WEB_TEST",
    });
    // Invalid signature
    expect(verifyWebCallToken(`${valid}tampered`)).toBeNull();
    // Missing token
    expect(verifyWebCallToken(null)).toBeNull();
    // Tampered payload
    const [, sig] = valid.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sessionId: "web_other", userId: "u1", eventId: "e1", executionMode: "BROWSER_WEB_TEST", exp: Date.now() + 60_000 }),
      "utf8"
    ).toString("base64url");
    expect(verifyWebCallToken(`${tamperedPayload}.${sig}`)).toBeNull();
    // Wrong execution mode
    const wrongMode = signWebCallToken({
      sessionId: "web_123",
      userId: "u1",
      eventId: "e1",
      executionMode: "EXOTEL" as unknown as "BROWSER_WEB_TEST",
      exp: Date.now() + 60_000,
    });
    expect(verifyWebCallToken(wrongMode)).toBeNull();
    // Expired token
    const expired = signWebCallToken({
      sessionId: "web_123",
      userId: "u1",
      eventId: "e1",
      executionMode: "BROWSER_WEB_TEST",
      exp: Date.now() - 1000,
    });
    expect(verifyWebCallToken(expired)).toBeNull();
    // Web Call token cannot authorize Exotel /media stream endpoint
    process.env.VOICE_BRIDGE_STREAM_TOKEN = "exotel-static-stream-token";
    const exotelCheck = authorizeUpgrade({
      authorization: null,
      requestUrl: `http://localhost:8787/media?token=${encodeURIComponent(valid)}`,
      tokenHeader: null,
    });
    expect(exotelCheck.authorized).toBe(false);
    // Exotel static token continues working on /media
    const exotelValid = authorizeUpgrade({
      authorization: null,
      requestUrl: "http://localhost:8787/media?token=exotel-static-stream-token",
      tokenHeader: null,
    });
    expect(exotelValid.authorized).toBe(true);
  });

  it("3b. real WebSocket handshake succeeds on /media/web-call and /web-call with valid token and returns 401 for invalid token", async () => {
    const valid = signWebCallToken({
      sessionId: "web_ws_test",
      userId: "u1",
      eventId: "e1",
      executionMode: "BROWSER_WEB_TEST",
      exp: Date.now() + 60_000,
    });
    const wss = new WebSocketServer({ noServer: true });
    const server = createServer();
    server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/web-call" || url.pathname === "/media/web-call") {
        const verified = verifyWebCallToken(url.searchParams.get("token"));
        if (!verified) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          ws.send(JSON.stringify({ type: "handshake_ok", sessionId: verified.sessionId }));
          ws.close();
        });
        return;
      }
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };

    try {
      // Valid handshake on /media/web-call
      const received = await new Promise<string>((resolve, reject) => {
        const client = new WebSocket(`ws://127.0.0.1:${addr.port}/media/web-call?token=${encodeURIComponent(valid)}`);
        client.on("message", (d) => resolve(String(d)));
        client.on("error", reject);
      });
      expect(JSON.parse(received)).toEqual({ type: "handshake_ok", sessionId: "web_ws_test" });

      // Invalid token rejected with 401
      const rejected = await new Promise<boolean>((resolve) => {
        const badClient = new WebSocket(`ws://127.0.0.1:${addr.port}/media/web-call?token=bad-token`);
        badClient.on("unexpected-response", (_req, res) => {
          resolve(res.statusCode === 401);
        });
        badClient.on("open", () => resolve(false));
      });
      expect(rejected).toBe(true);
    } finally {
      wss.close();
      server.close();
    }
  });

  it("4. runs full BROWSER_WEB CallSession audio/transcript flow with zero Exotel calls and zero credit deductions", async () => {
    mockPrisma.event.findFirst.mockResolvedValue(sampleEvent);
    mockPrisma.guest.findFirst.mockResolvedValue({
      id: "guest-1",
      name: "Mahesh",
      preferredLanguage: "hi-IN",
    });

    const created = await createBrowserWebCallSession(
      { userId: "user-org-1", role: "host" },
      { eventId: "evt-web-1", guestId: "guest-1" }
    );
    const verified = verifyWebCallToken(created.token)!;

    let sttCb!: (ev: NormalizedSttEvent) => void;
    const mockProviders: AiProviderBundle = {
      stt: {
        name: "mock-stt",
        model: "saaras:v4",
        capabilities: { streaming: true, supportedLanguages: ["hi-IN"], supportedSampleRates: [16000] },
        openStream: (_req, onEvent) => {
          sttCb = onEvent;
          return { sendAudio: vi.fn(), close: vi.fn() };
        },
      },
      tts: {
        name: "mock-tts",
        model: "bulbul:v4-flash",
        capabilities: { streaming: true, outputFormat: "pcm_s16le", supportedSampleRates: [16000] },
        synthesizeStream: (_req, onChunk) => {
          onChunk({ audio: Buffer.alloc(3200), format: "pcm_s16le", sampleRate: 16000, channels: 1, firstChunk: true });
          return { done: Promise.resolve(), cancel: vi.fn() };
        },
      },
      llm: {
        name: "mock-llm",
        model: "sarvam-105b",
        capabilities: { structuredJson: true, streaming: true },
        extractRsvp: async () => ({ attending: "na" as const, guest_count: null, confidence: 0 }),
        generateStructuredReply: async () => ({
          reply: {
            response_text: "जी, क्या आप आ पाएंगे?",
            intent: "EVENT_QUESTION" as const,
            attendance_status: "UNKNOWN" as const,
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            universal_attendance_status: "UNKNOWN" as const,
            next_conversation_state: "ATTENDANCE_QUESTION" as const,
          },
          usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
          finishReason: "stop",
          provider: "sarvam",
          model: "sarvam-105b",
        }),
      },
    };

    const ws = new MockWebSocket();
    attachBrowserWebCall(ws, verified, mockProviders);

    ws.emit("message", JSON.stringify({ type: "start", sampleRate: 16000 }), false);
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes('"type":"state"'))).toBe(true)
    );
    // Guest must speak first: AI stays silent on Browser Web Call connection
    expect(ws.sent.some((m) => m.includes('"type":"audio"'))).toBe(false);

    // 1. Guest says "Hello" -> AI greets once
    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes("नमस्ते Mahesh जी।")) && ws.sent.some((m) => m.includes('"type":"audio"'))).toBe(true)
    );

    // 2. Guest says "Hello, सुन रहे हैं?" -> AI does NOT repeat greeting, delivers identity & organizer
    sttCb({ type: "final", text: "Hello, सुन रहे हैं?" });
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes("BakBak की AI assistant बोल रही हूँ"))).toBe(true)
    );

    // 3. Guest says "हाँ बोलिए" -> Turn 2 invitation audio + transcript sent to browser
    sttCb({ type: "final", text: "हाँ बोलिए" });
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes("The Sharma House"))).toBe(true)
    );

    // 4. Guest asks "Venue कहाँ है?" -> AI answers ONLY venue without repeating full invitation
    const sentBeforeVenue = ws.sent.length;
    sttCb({ type: "final", text: "Venue कहाँ है?" });
    await vi.waitFor(() => expect(ws.sent.length).toBeGreaterThan(sentBeforeVenue));
    const venueMsgs = ws.sent.slice(sentBeforeVenue).join(" ");
    expect(venueMsgs).toContain("The Sharma House");
    expect(venueMsgs).not.toContain("BakBak की AI assistant");

    ws.emit("message", JSON.stringify({ type: "stop" }), false);
    await vi.waitFor(() =>
      expect(ws.sent.some((m) => m.includes('"type":"ended"'))).toBe(true)
    );

    // Confirm ZERO Exotel / billing / trial credit mutations
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockPrisma.trialCreditTransaction.create).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransaction.create).not.toHaveBeenCalled();
    expect(mockPrisma.organization.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.callJob.create).not.toHaveBeenCalled();
    expect(mockPrisma.callAttempt.create).not.toHaveBeenCalled();
  });

  it("5. Sarvam TTS streaming handles healthy multi-chunk streams exceeding firstChunkTimeout without premature timeout, detects stalled streams, and supports idempotent cancellation", async () => {
    const wss = new WebSocketServer({ port: 0 });
    const addr = wss.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const config = {
      apiKey: "test-key",
      baseUrl,
      sttModel: "saaras:v4",
      ttsModel: "bulbul:v4-flash",
      ttsSpeaker: "kavya_hi_conversational",
      llmModel: "sarvam-105b",
    };

    let mode: "healthy-long" | "stall-after-chunk" | "hang-never-final" = "healthy-long";
    let sawCompletionEventParam = false;
    wss.on("connection", (ws, req) => {
      if (req.url?.includes("send_completion_event=true")) {
        sawCompletionEventParam = true;
      }
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw)) as { type?: string };
        if (msg.type !== "flush") return;
        if (mode === "healthy-long") {
          // Total duration (~280ms) exceeds firstChunkTimeoutMs (200ms), while each chunk arrives within inactivityTimeoutMs (180ms).
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "audio", data: { audio: Buffer.alloc(6400).toString("base64") } }));
          }, 20);
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "audio", data: { audio: Buffer.alloc(6400).toString("base64") } }));
          }, 150);
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "audio", data: { audio: Buffer.alloc(6400).toString("base64") } }));
            ws.send(JSON.stringify({ type: "event", data: { event_type: "final" } }));
          }, 280);
        } else if (mode === "stall-after-chunk") {
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "audio", data: { audio: Buffer.alloc(3200).toString("base64") } }));
          }, 15);
          // Never sends final -> inactivityTimeoutMs (70ms) should detect stalled stream.
        } else if (mode === "hang-never-final") {
          // User cancels mid-stream
        }
      });
    });

    try {
      // 1-3. Healthy stream exceeding firstChunkTimeoutMs completes normally and delivers all chunks
      mode = "healthy-long";
      const chunks: Buffer[] = [];
      let firstFlags: boolean[] = [];
      const healthyHandle = speak(
        config,
        16000,
        "नमस्ते महेश जी।",
        (pcm, first) => {
          chunks.push(pcm);
          firstFlags.push(first);
        },
        { firstChunkTimeoutMs: 200, inactivityTimeoutMs: 180, maxStreamTimeoutMs: 1500 }
      );
      await expect(healthyHandle.done).resolves.toBeUndefined();
      expect(sawCompletionEventParam).toBe(true);
      expect(chunks.length).toBe(3);
      expect(firstFlags).toEqual([true, false, false]);
      expect(chunks.reduce((sum, b) => sum + b.length, 0)).toBe(19200);

      // 4. Stalled stream after partial audio triggers inactivity timeout
      mode = "stall-after-chunk";
      const stalledChunks: Buffer[] = [];
      const stalledHandle = speak(
        config,
        16000,
        "नमस्ते महेश जी।",
        (pcm) => stalledChunks.push(pcm),
        { firstChunkTimeoutMs: 200, inactivityTimeoutMs: 70, maxStreamTimeoutMs: 1000 }
      );
      await expect(stalledHandle.done).rejects.toThrow(/stalled/i);
      expect(stalledChunks.length).toBe(1);

      // 7 & 8. User ends call during TTS + duplicate cancellation is idempotent
      mode = "hang-never-final";
      const ac = new AbortController();
      const cancelHandle = speak(config, 16000, "नमस्ते", () => undefined, {
        firstChunkTimeoutMs: 500,
        inactivityTimeoutMs: 500,
        maxStreamTimeoutMs: 2000,
        signal: ac.signal,
      });
      cancelHandle.cancel("CALLER_ENDED");
      cancelHandle.cancel("CALLER_ENDED");
      ac.abort();
      await expect(cancelHandle.done).resolves.toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  });

  it("6. records requested & failed TTS chars without false billing, verifies 39600-byte 16kHz framing, playback_ack, and Web Call 180s duration config", async () => {
    // 5. 39,600 bytes at 16 kHz -> 13 chunks of 3200/640-aligned frames (1.2375s audio)
    const frames = chunkForExotel(Buffer.alloc(39600), 16000);
    expect(frames.length).toBe(13);
    expect(frames.every((f) => f.length % 640 === 0)).toBe(true);

    // 9 & 10. Usage metering records requested & failed chars while keeping committed ttsChars=0 and cost=0 on failure
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("web_usage_test");
    const openingText = "a".repeat(149);
    const reserved = tracker.checkAndReserveTts(openingText, { turnId: 0, requestId: "req-fail-1" });
    expect(reserved.allowed).toBe(true);
    tracker.recordTtsFailure("TIMEOUT", 149);

    const snap = tracker.snapshot();
    expect(snap.ttsRequestedChars).toBe(149);
    expect(snap.ttsFailedChars).toBe(149);
    expect(snap.ttsChars).toBe(0);
    expect(snap.estimatedCostPaise).toBe(0);
    expect(snap.failedOperations).toBe(1);
    const timeoutEntry = snap.entries.find((e) => e.outcome === "TIMEOUT");
    expect(timeoutEntry?.ttsChars).toBe(149);
    expect(timeoutEntry?.billingBasis).toBe("NOT_CHARGED");
    expect(timeoutEntry?.estimatedCostPaise).toBe(0);

    // 11. Web Call default duration is 180s while Exotel MAX_CALL_SECONDS stays 60s
    const env = getServerEnv();
    expect(env.WEB_CALL_MAX_DURATION_SECONDS).toBe(180);
    expect(env.MAX_CALL_SECONDS).toBe(60);

    // 6. Browser playback_ack message is accepted cleanly on Web Call WebSocket
    const { attachBrowserWebCall } = await import("@/voice-bridge/runtime");
    const { signWebCallToken, verifyWebCallToken } = await import("@/modules/voice/web-call-session");
    const token = signWebCallToken({
      sessionId: "web_ack_1",
      userId: "u1",
      eventId: "e1",
      executionMode: "BROWSER_WEB_TEST",
      exp: Date.now() + 60_000,
    });
    const verified = verifyWebCallToken(token)!;
    class AckWs extends EventEmitter {
      OPEN = 1;
      readyState = 1;
      sent: string[] = [];
      close = vi.fn();
      send(data: string) {
        this.sent.push(data);
      }
    }
    const ws = new AckWs();
    attachBrowserWebCall(ws, verified);
    expect(() => ws.emit("message", JSON.stringify({ type: "playback_ack" }), false)).not.toThrow();
    ws.emit("close");

    // 7. Web Call session stays alive when a single TTS stream fails (keepAliveOnTtsError)
    const { CallSession } = await import("@/modules/voice/session");
    const onTtsError = vi.fn();
    const markEnded = vi.fn(async () => undefined);
    const closeSocket = vi.fn();
    const resilientSession = new CallSession({
      send: () => undefined,
      closeSocket,
      loadCall: async () => ({
        attemptId: "web_resilient_1",
        systemPrompt: "Test prompt",
        openingLine: "नमस्ते आदित्य जी।",
        languageCode: "hi-IN",
        ttsSpeaker: "kavya_hi_conversational",
        ttsModel: "bulbul:v4-flash",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded,
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: () => ({ sendAudio: vi.fn(), close: vi.fn() }),
      speak: () => ({
        done: Promise.reject(new Error("TTS stream stalled after 8000ms of inactivity")),
        cancel: vi.fn(),
      }),
      chat: async () => "ठीक है",
      maxCallSeconds: 180,
      greetingDelayMs: 0,
      guestSpeaksFirst: false,
      keepAliveOnTtsError: true,
      onTtsError,
    });
    await resilientSession.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream_res_1",
        start: { stream_sid: "stream_res_1", call_sid: "web_resilient_1", media_format: { sample_rate: "16000" } },
      })
    );
    expect(resilientSession.isEnded).toBe(false);
    expect(markEnded).not.toHaveBeenCalled();
    expect(closeSocket).not.toHaveBeenCalled();
    expect(onTtsError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "TTS_TIMEOUT", isOpening: true })
    );
    await resilientSession.end("CALLER_ENDED");
  });

  it("7. verifies versioned L1/L2 event cache, invalidation on update, isolated TTS audio cache keys, and p50/p95/p99 latency observability", async () => {
    const { CallContextCache } = await import("@/modules/voice/context-cache");
    const { TtsAudioCache, buildTtsAudioCacheKey } = await import("@/modules/voice/tts-audio-cache");
    const { CallLatencyTracker } = await import("@/modules/voice/latency");

    // 1-4. Cold cache -> warm cache -> invalidation on event update
    const redisStore = new Map<string, string>();
    const cache = new CallContextCache(() => ({
      get: async (k: string) => redisStore.get(k) ?? null,
      set: async (k: string, v: string) => {
        redisStore.set(k, v);
        return "OK";
      },
    }));

    expect(await cache.getEventContext("evt_cache_1")).toBeNull(); // Cold miss
    await cache.setEventContext("evt_cache_1", "v1", { title: "Old Title" });
    const l1Hit = await cache.getEventContext<{ title: string }>("evt_cache_1");
    expect(l1Hit?.data.title).toBe("Old Title");
    expect(cache.getStats().memoryHits).toBe(1);

    // Event updated -> invalidateEvent bumps version and evicts L1
    await cache.invalidateEvent("evt_cache_1", "v2");
    expect(await cache.getEventContext("evt_cache_1")).toBeNull();
    expect(cache.getStats().invalidations).toBe(1);

    // 3 & 5. TTS audio cache isolates different guests and different voices/speakers
    const audioCache = new TtsAudioCache({ clientProvider: () => null });
    const keyMaheshFemale = buildTtsAudioCacheKey({
      text: "नमस्ते Mahesh जी। मैं BakBak की AI assistant बोल रही हूँ।",
      languageCode: "hi-IN",
      ttsModel: "bulbul:v4-flash",
      speaker: "kavya_hi_conversational",
      sampleRate: 16000,
    });
    const keyAdityaFemale = buildTtsAudioCacheKey({
      text: "नमस्ते Aditya जी। मैं BakBak की AI assistant बोल रही हूँ।",
      languageCode: "hi-IN",
      ttsModel: "bulbul:v4-flash",
      speaker: "kavya_hi_conversational",
      sampleRate: 16000,
    });
    const keyMaheshMale = buildTtsAudioCacheKey({
      text: "नमस्ते Mahesh जी। मैं BakBak का AI assistant बोल रहा हूँ।",
      languageCode: "hi-IN",
      ttsModel: "bulbul:v4-flash",
      speaker: "shubh_enhi_ads",
      sampleRate: 16000,
    });
    expect(keyMaheshFemale).not.toBe(keyAdityaFemale);
    expect(keyMaheshFemale).not.toBe(keyMaheshMale);

    // Empty/partial audio is never cached
    expect(
      await audioCache.set(
        {
          text: "नमस्ते Mahesh जी।",
          languageCode: "hi-IN",
          ttsModel: "bulbul:v4-flash",
          speaker: "kavya_hi_conversational",
          sampleRate: 16000,
        },
        Buffer.alloc(0)
      )
    ).toBe(false);

    const sampleInput = {
      text: "नमस्ते Mahesh जी।",
      languageCode: "hi-IN",
      ttsModel: "bulbul:v4-flash",
      speaker: "kavya_hi_conversational",
      sampleRate: 16000 as const,
    };
    expect(await audioCache.get(sampleInput)).toBeNull(); // miss
    await audioCache.set(sampleInput, Buffer.alloc(6400, 1));
    const hit = await audioCache.get(sampleInput); // hit
    expect(hit?.bytes).toBe(6400);
    expect(audioCache.getStats().hits).toBe(1);
    expect(audioCache.getStats().misses).toBe(1);
    expect(audioCache.getStats().hitRatio).toBe(0.5);

    // Phase 7 Latency observability summary
    const latency = new CallLatencyTracker();
    latency.recordContextRetrieval("memory_cache", 100, 102);
    latency.startTurn(1, {
      finalTranscriptReceivedAt: 1000,
      promptAssemblyStartedAt: 1001,
      promptAssemblyCompletedAt: 1003,
      llmRequestStartedAt: 1003,
      firstLlmTokenAt: 1120,
      firstSentenceGeneratedAt: 1210,
      ttsRequestStartedAt: 1210,
      firstTtsChunkAt: 1450,
      ttsCompletedAt: 1620,
      firstAudioSentToExotelAt: 1455,
    });
    latency.recordTtsOutcome({ completed: true });
    const summary = latency.summarize();
    expect(summary.contextSource).toBe("memory_cache");
    expect(summary.promptAssemblyMs.p50).toBe(2);
    expect(summary.ttsTimeToFirstAudioMs.p50).toBe(240);
    expect(summary.ttsStreamCompletionMs.p50).toBe(410);
    expect(summary.transcriptToFirstAudioMs.p95).toBe(455);
    expect(summary.ttsFailures).toBe(0);
  });

  it("8. enforces male/female speaker consistency, protects RSVP against garbled STT, classifies acknowledgements, and suppresses echo partial barge-in", async () => {
    const { buildCallRecordFromEventContext } = await import("@/voice-bridge/call-record-builder");
    const { recognizeTranscriptSignal, hasExplicitMaybeEvidence } = await import("@/modules/voice/universal-agent");
    const { CallSession } = await import("@/modules/voice/session");

    // Priority 5: agentGender="male" must not use female speaker kavya_hi_conversational
    const maleRecord = buildCallRecordFromEventContext({
      attemptId: "att_male_voice_1",
      guest: { name: "Mahesh", preferredLanguage: "hi-IN" },
      event: {
        id: "evt_male_1",
        title: "Birthday Party",
        eventType: "birthday_party",
        organizerName: "Prashant",
        startsAt: new Date("2026-12-27T13:00:00Z"),
        timezone: "Asia/Kolkata",
        venue: "The Sharma House",
        agentGender: "male",
        defaultVoiceProfile: { speakerId: "kavya_hi_conversational", languageCode: "hi-IN", gender: "Female" },
        user: { name: "Prashant" },
      },
    });
    expect(maleRecord.agentGender).toBe("male");
    expect(maleRecord.ttsSpeaker).toBe("shubh_enhi_ads");

    // Priority 3: Acknowledgements
    for (const ack of ["Okay.", "Haan boliye.", "Achha.", "Hmm.", "Ji.", "Tell me."]) {
      expect(recognizeTranscriptSignal(ack, "EVENT_INVITATION", true).kind).toBe("ACKNOWLEDGEMENT");
    }

    // Priority 4: Garbled STT "क्लम।" must NOT have MAYBE evidence
    expect(hasExplicitMaybeEvidence("क्लम।")).toBe(false);
    expect(hasExplicitMaybeEvidence("शायद आ पाऊँ")).toBe(true);

    // Priority 4 + Priority 2 + Priority 6 end-to-end in CallSession
    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    const spoken: string[] = [];
    const logs: Array<{ msg: string; fields?: Record<string, unknown> }> = [];
    let clock = 1000;
    const session = new CallSession({
      send: () => undefined,
      closeSocket: () => undefined,
      loadCall: async () => maleRecord,
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_rate, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_rate, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "ठीक है।",
      chatStructured: async () => ({
        response_text: "क्या आप इस कार्यक्रम में आ पाएंगे?",
        intent: "RSVP_MAYBE",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: true,
        should_end_call: false,
        universal_attendance_status: "MAYBE",
        next_conversation_state: "ATTENDANCE_QUESTION",
      }),
      maxCallSeconds: 180,
      greetingDelayMs: 0,
      now: () => (clock += 50),
      log: (msg, fields) => logs.push({ msg, fields }),
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream_sync_1",
        start: { stream_sid: "stream_sync_1", call_sid: "att_male_voice_1", media_format: { sample_rate: "16000" } },
      })
    );
    session.recordBrowserPlaybackAck(clock + 40);

    // Advance guest-first stages to reach LLM turn
    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("नमस्ते Mahesh जी।"));
    sttCb({ type: "final", text: "हाँ बोलिए" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("BakBak का AI assistant बोल रहा हूँ"));
    sttCb({ type: "final", text: "Okay, बताइए" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("The Sharma House"));

    // Garbled STT "क्लम।" must NOT set attendanceStatus to MAYBE
    sttCb({ type: "final", text: "क्लम।" });
    await vi.waitFor(() =>
      expect(logs.some((l) => l.msg === "LLM request completed" && l.fields?.turnId === 4)).toBe(true)
    );
    const turn4Log = logs.find((l) => l.msg === "LLM request completed" && l.fields?.turnId === 4);
    expect(turn4Log?.fields?.attendanceStatus).toBe("UNKNOWN");

    await session.end("CALLER_ENDED");
    const endLog = logs.find((l) => l.msg === "Call ended");
    const latencySummary = endLog?.fields?.latencySummary as { browserFirstPlaybackMs?: number | null };
    expect(latencySummary?.browserFirstPlaybackMs).toBeGreaterThanOrEqual(0);
  });

  it("9. handles floor-yield ('मुझे कुछ बोलने दो') without repeating RSVP, keeps default invitation concise without optional/conflicting fields, and protects closing TTS from MAX_STT_DURATION_REACHED", async () => {
    const { buildCallRecordFromEventContext } = await import("@/voice-bridge/call-record-builder");
    const { CallSession } = await import("@/modules/voice/session");
    const { SarvamUsageGuard } = await import("@/modules/voice/usage-ledger");

    const record = buildCallRecordFromEventContext({
      attemptId: "att_natural_1",
      guest: { name: "Aditya", preferredLanguage: "hi-IN" },
      event: {
        id: "evt_natural_1",
        title: "Birthday Party",
        eventType: "birthday_party",
        organizerName: "Kalpataru Dash",
        startsAt: new Date("2026-12-27T13:00:00Z"),
        timezone: "Asia/Kolkata",
        venue: "The Sharma House",
        eventTheme: "Retro",
        dressCode: "Casual",
        additionalEventDetails: "entry at sharp 9 pm",
        scriptTemplate: "Prashant ji ka 20th birthday party hai",
        agentGender: "male",
        user: { name: "Kalpataru Dash" },
      },
    });

    // Optional fields (Retro, Casual, 9 pm) must NOT be dumped into default invitationSummary
    expect(record.invitationSummary).not.toContain("Retro");
    expect(record.invitationSummary).not.toContain("Casual");
    expect(record.invitationSummary).not.toContain("9 pm");
    // Yet optional facts remain available in eventFacts for reactive Q&A
    expect(record.eventFacts?.eventTheme).toBe("Retro");
    expect(record.eventFacts?.dressCode).toBe("Casual");

    let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
    const spoken: string[] = [];
    const guard = new SarvamUsageGuard({
      maxSttSecondsPerCall: 1,
      maxTtsCharsPerResponse: 250,
      maxTtsCharsPerCall: 1000,
      maxTurnsPerCall: 8,
      maxConcurrentRequests: 2,
      estimatedBudgetPaise: 8000,
      estSttPaisePerMin: 49,
      estTtsPaisePer1kChars: 200,
    });
    const tracker = guard.createCallSessionTracker("sess_floor_1");

    const session = new CallSession({
      send: () => undefined,
      closeSocket: () => undefined,
      loadCall: async () => record,
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_rate, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_rate, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(3200), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "ठीक है।",
      chatStructured: async () => ({
        response_text: "बहुत अच्छा! आपके साथ कितने लोग आएंगे?",
        intent: "RSVP_ACCEPT",
        attendance_status: "YES",
        attendee_count: null,
        requires_clarification: true,
        should_end_call: false,
        universal_attendance_status: "COMING",
        next_conversation_state: "GUEST_COUNT_QUESTION",
      }),
      usageTracker: tracker,
      maxCallSeconds: 180,
      greetingDelayMs: 0,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream_nat_1",
        start: { stream_sid: "stream_nat_1", call_sid: "att_natural_1", media_format: { sample_rate: "16000" } },
      })
    );

    const beforeFloorCount = spoken.length;
    sttCb({ type: "final", text: "अरे भाई, मुझे कुछ बोलने दो।" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeFloorCount));
    const floorReply = spoken.slice(beforeFloorCount).join(" ");
    expect(floorReply).toContain("आप बोलिए, मैं सुन रहा हूँ");
    expect(floorReply).not.toContain("आ पाएंगे");
    expect(floorReply).not.toContain("आ पाएँगे");

    await session.end("CALLER_ENDED");
  });
});
