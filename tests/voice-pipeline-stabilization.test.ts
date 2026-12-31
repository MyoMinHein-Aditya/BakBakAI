import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/config/env";
import { hangupExotelCall } from "@/modules/telephony/exotel.adapter";
import {
  CanonicalSarvamConfigError,
  resolveCanonicalSarvamConfig,
} from "@/modules/voice/sarvam-config";
import { CallSession } from "@/modules/voice/session";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import { authorizeUpgrade, buildVoiceBridgeMediaUrl } from "@/voice-bridge/runtime";

const BASE_ENV = parseEnv({
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  AUTH_SECRET: "a-very-long-test-secret-that-is-32-chars-minimum",
  SARVAM_API_KEY: "sk_test_mock_key_only",
  LLM_PROVIDER: "sarvam",
  STT_PROVIDER: "sarvam",
  TTS_PROVIDER: "sarvam",
  SARVAM_STT_MODEL: "saaras:v4",
  SARVAM_TTS_MODEL: "bulbul:v4-flash",
  SARVAM_LLM_MODEL: "sarvam-105b",
  SARVAM_DEFAULT_SPEAKER: "shubh_enhi_ads",
  VOICE_BRIDGE_STREAM_TOKEN: "test-stream-token-1234567890",
  EXOTEL_API_KEY: "exo_key",
  EXOTEL_API_TOKEN: "exo_token",
});

describe("Canonical Sarvam Config Resolver", () => {
  it("enforces Agent > Organization > Platform precedence", () => {
    const platformOnly = resolveCanonicalSarvamConfig(BASE_ENV);
    expect(platformOnly.ttsSpeaker).toBe("shubh_enhi_ads");
    expect(platformOnly.speakerSource).toBe("platform");

    const orgOverride = resolveCanonicalSarvamConfig(BASE_ENV, {
      organizationDefaults: { ttsSpeaker: "shubh_enhi_ads", languageCode: "en-IN" },
    });
    expect(orgOverride.speakerSource).toBe("organization");
    expect(orgOverride.languageCode).toBe("en-IN");

    const agentOverride = resolveCanonicalSarvamConfig(BASE_ENV, {
      organizationDefaults: { ttsSpeaker: "shubh_enhi_ads", languageCode: "en-IN" },
      agentConfig: { ttsSpeaker: "shubh_enhi_ads", languageCode: "hi-IN" },
    });
    expect(agentOverride.speakerSource).toBe("agent");
    expect(agentOverride.languageCode).toBe("hi-IN");
  });

  it("rejects legacy bulbul:v3 short speakers (e.g. priya) without silent substitution", () => {
    expect(() =>
      resolveCanonicalSarvamConfig(BASE_ENV, {
        agentConfig: { ttsSpeaker: "priya", languageCode: "hi-IN" },
      })
    ).toThrow(CanonicalSarvamConfigError);

    try {
      resolveCanonicalSarvamConfig(BASE_ENV, {
        agentConfig: { ttsSpeaker: "priya", languageCode: "hi-IN" },
      });
    } catch (err) {
      expect((err as CanonicalSarvamConfigError).code).toBe("SPEAKER_INCOMPATIBLE");
    }
  });

  it("rejects unsupported language, format, sample rate, and provider mismatch", () => {
    expect(() =>
      resolveCanonicalSarvamConfig(BASE_ENV, { agentConfig: { languageCode: "fr-FR" } })
    ).toThrow(/LANGUAGE_UNSUPPORTED|Language/);

    expect(() =>
      resolveCanonicalSarvamConfig(BASE_ENV, { agentConfig: { outputFormat: "mp3" } })
    ).toThrow(CanonicalSarvamConfigError);

    expect(() =>
      resolveCanonicalSarvamConfig(BASE_ENV, { agentConfig: { sampleRate: 44100 } })
    ).toThrow(CanonicalSarvamConfigError);

    expect(() =>
      resolveCanonicalSarvamConfig(BASE_ENV, { agentConfig: { ttsProvider: "elevenlabs" } })
    ).toThrow(CanonicalSarvamConfigError);
  });
});

describe("WebSocket Authentication Lifecycle", () => {
  it("validates /media/t/:token URLs, expiry, revocation, and failure reasons", () => {
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevAuthSecret = process.env.AUTH_SECRET;
    const prevEnv = process.env.VOICE_BRIDGE_STREAM_TOKEN;
    const prevExp = process.env.VOICE_BRIDGE_STREAM_TOKEN_EXPIRES_AT;
    const prevRev = process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS;
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.AUTH_SECRET = "a-very-long-test-secret-that-is-32-chars-minimum";
    process.env.VOICE_BRIDGE_STREAM_TOKEN = "test-stream-token-1234567890";

    try {
      const url = buildVoiceBridgeMediaUrl(
        "wss://example.trycloudflare.com/media",
        "test-stream-token-1234567890",
        16000
      );
      expect(url).toBe(
        "wss://example.trycloudflare.com/media/t/test-stream-token-1234567890?sample-rate=16000"
      );

      const ok = authorizeUpgrade({ requestUrl: "/media/t/test-stream-token-1234567890?sample-rate=16000" });
      expect(ok).toEqual({ authorized: true, method: "path_token" });

      const missing = authorizeUpgrade({ requestUrl: "/media?sample-rate=16000" });
      expect(missing).toEqual({ authorized: false, reason: "MISSING_CREDENTIALS" });

      const invalid = authorizeUpgrade({ requestUrl: "/media/t/wrong-token?sample-rate=16000" });
      expect(invalid).toEqual({ authorized: false, reason: "INVALID_STREAM_TOKEN" });

      process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS = "test-stream-token-1234567890";
      const revoked = authorizeUpgrade({ requestUrl: "/media/t/test-stream-token-1234567890?sample-rate=16000" });
      expect(revoked).toEqual({ authorized: false, reason: "TOKEN_REVOKED" });
      delete process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS;

      process.env.VOICE_BRIDGE_STREAM_TOKEN_EXPIRES_AT = "2020-01-01T00:00:00Z";
      const expired = authorizeUpgrade({ requestUrl: "/media/t/test-stream-token-1234567890?sample-rate=16000" });
      expect(expired).toEqual({ authorized: false, reason: "TOKEN_EXPIRED" });
    } finally {
      if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      if (prevAuthSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevAuthSecret;
      process.env.VOICE_BRIDGE_STREAM_TOKEN = prevEnv;
      if (prevExp === undefined) delete process.env.VOICE_BRIDGE_STREAM_TOKEN_EXPIRES_AT;
      else process.env.VOICE_BRIDGE_STREAM_TOKEN_EXPIRES_AT = prevExp;
      if (prevRev === undefined) delete process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS;
      else process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS = prevRev;
    }
  });
});

describe("Exotel ActiveLegs Hangup Classification", () => {
  it("classifies HTTP 401 as non-retryable EXOTEL_AUTH_FORBIDDEN without retrying", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    const res = await hangupExotelCall(
      {
        accountSid: "acc_1",
        apiKey: "key_1",
        apiToken: "tok_1",
        subdomain: "api.exotel.com",
        fetchFn: fetchMock as unknown as typeof fetch,
      },
      "call_sid_123"
    );
    expect(res.ok).toBe(false);
    expect(res.retryable).toBe(false);
    expect(res.errorCode).toBe("EXOTEL_AUTH_FORBIDDEN");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("CallSession & Usage Accounting (Mocked E2E + Failure Cases)", () => {
  it("records zero TTS cost when TTS fails or returns empty audio", async () => {
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-fail-1");
    const markEnded = vi.fn().mockResolvedValue(undefined);
    const hangup = vi.fn().mockResolvedValue(undefined);

    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-1",
        systemPrompt: "You are BakBak.ai.",
        openingLine: "Namaste! Aapko party mein aana hai.",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      markAnswered: vi.fn().mockResolvedValue(undefined),
      markEnded,
      finish: vi.fn().mockResolvedValue(undefined),
      hangup,
      openStt: () => ({ sendAudio: vi.fn(), close: vi.fn() }),
      speak: () => ({
        done: Promise.reject(new Error("TTS_VOICE_INCOMPATIBLE")),
        cancel: vi.fn(),
      }),
      chat: async () => "OK",
      usageTracker: tracker,
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      log: vi.fn(),
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream-1",
        start: { stream_sid: "stream-1", call_sid: "call-1", media_format: { sample_rate: "16000" } },
      })
    );

    const snap = tracker.snapshot();
    expect(snap.ttsChars).toBe(0);
    expect(snap.estimatedCostPaise).toBe(0);
    expect(snap.attemptedOperations).toBe(1);
    expect(snap.failedOperations).toBe(1);
    expect(snap.succeededOperations).toBe(0);
    expect(markEnded).toHaveBeenCalledWith("att-1", "BRIDGE_ERROR");
    expect(hangup).toHaveBeenCalledTimes(1);
  });

  it("completes full mocked multi-turn call with accurate usage and single cleanup", async () => {
    const guard = new SarvamUsageGuard();
    const tracker = guard.createCallSessionTracker("sess-ok-1");
    const sentFrames: string[] = [];
    let sttHandler: ((ev: { type: "final"; text: string } | { type: "speech_start" }) => void) | null = null;
    const hangup = vi.fn().mockResolvedValue(undefined);
    const finish = vi.fn().mockResolvedValue(undefined);
    const closeSocket = vi.fn();

    const session = new CallSession({
      send: (frame) => sentFrames.push(frame),
      closeSocket,
      loadCall: async () => ({
        attemptId: "att-2",
        systemPrompt: "You are BakBak.ai.",
        openingLine: "Namaste! Aapko birthday party mein aana hai.",
        languageCode: "hi-IN",
        ttsSpeaker: "shubh_enhi_ads",
      }),
      markAnswered: vi.fn().mockResolvedValue(undefined),
      markEnded: vi.fn().mockResolvedValue(undefined),
      finish,
      hangup,
      openStt: (_rate, onEvent) => {
        sttHandler = onEvent;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_rate, _text, onPcm) => {
        onPcm(Buffer.alloc(640), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "Bahut badhiya! Kitne log aayenge?",
      chatStructured: async () => ({
        response_text: "Bahut badhiya! Kitne log aayenge?",
        intent: "RSVP_ACCEPT",
        attendance_status: "YES",
        attendee_count: 2,
        requires_clarification: false,
        should_end_call: false,
      }),
      usageTracker: tracker,
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
      log: vi.fn(),
    });

    await session.onMessage(JSON.stringify({ event: "connected" }));
    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream-2",
        start: { stream_sid: "stream-2", call_sid: "call-2", media_format: { sample_rate: "16000" } },
      })
    );
    await session.onMessage(
      JSON.stringify({
        event: "media",
        media: { payload: Buffer.alloc(640).toString("base64") },
      })
    );

    expect(sttHandler).not.toBeNull();
    sttHandler!({ type: "final", text: "Haan main aaunga, 2 log" });
    await new Promise((r) => setTimeout(r, 30));

    // Duplicate stop events must only run cleanup/hangup once.
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));

    const snap = tracker.snapshot();
    expect(snap.ttsChars).toBeGreaterThan(0);
    expect(snap.estimatedCostPaise).toBeGreaterThan(0);
    expect(snap.succeededOperations).toBeGreaterThanOrEqual(2);
    expect(sentFrames.length).toBeGreaterThan(0);
    expect(hangup).toHaveBeenCalledTimes(0); // CALLER_ENDED does not need redundant ActiveLegs hangup
    expect(finish).toHaveBeenCalledTimes(1);
    expect(closeSocket).toHaveBeenCalledTimes(1);
  });
});
