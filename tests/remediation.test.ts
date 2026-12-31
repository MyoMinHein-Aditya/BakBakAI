import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/config/env";
import { tryEnqueueDemoCallJobs } from "@/modules/calls/demo-runner";
import { CallSession, type SessionDeps } from "@/modules/voice/session";
import type { SttEvent } from "@/modules/voice/sarvam";

describe("Production readiness remediation fixes", () => {
  it("parseEnv allows demo/bolna startup without REDIS_URL, SARVAM_API_KEY, or DATABASE_URL when BAKBAK_DB_POOLER_URL is set", () => {
    const env = parseEnv({
      NEXT_PUBLIC_APP_URL: "https://bakbak.vercel.app",
      AUTH_SECRET: "x".repeat(32),
      BAKBAK_DB_POOLER_URL: "postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
      VOICE_PROVIDER: "demo",
    });

    expect(env.REDIS_URL).toBeUndefined();
    expect(env.SARVAM_API_KEY).toBeUndefined();
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.BAKBAK_DB_POOLER_URL).toContain("pooler.supabase.com");
  });

  it("tryEnqueueDemoCallJobs falls back to db-fallback quickly when Redis is unreachable", async () => {
    const prevRedis = process.env.REDIS_URL;
    process.env.REDIS_URL = "redis://127.0.0.1:6399";
    try {
      const start = Date.now();
      const backend = await tryEnqueueDemoCallJobs([
        {
          callJobId: "job_1",
          userId: "user_1",
          eventId: "evt_1",
          campaignId: "cmp_1",
          guestId: "gst_1",
          guestName: "Guest",
          phoneE164: "+919876543210",
          preferredLanguage: "hi-IN",
          scriptTemplate: null,
          attemptCount: 0,
          context: {
            eventTitle: "Event",
            eventStartsAt: new Date(),
            eventVenue: "Venue",
            timezone: "Asia/Kolkata",
            hostName: "Host",
          },
        },
      ]);
      expect(backend).toBe("db-fallback");
      expect(Date.now() - start).toBeLessThan(2000);
    } finally {
      if (prevRedis === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = prevRedis;
    }
  });

  it("CallSession passes per-call languageCode and ttsSpeaker to STT/TTS and ends on unexpected STT close", async () => {
    let sttHandler: ((ev: SttEvent) => void) | null = null;
    const openStt = vi.fn((_rate, onEvent, _opts) => {
      sttHandler = onEvent;
      return { sendAudio: vi.fn(), close: vi.fn() };
    });
    const speak = vi.fn((_rate, _text, _onPcm, _opts) => ({
      done: Promise.resolve(),
      cancel: vi.fn(),
    }));
    const markEnded = vi.fn(async () => {});

    const deps: SessionDeps = {
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att_1",
        systemPrompt: "sys",
        openingLine: "Hello!",
        languageCode: "en-IN",
        ttsSpeaker: "meera",
      }),
      markAnswered: async () => {},
      markEnded,
      finish: async () => {},
      hangup: async () => {},
      openStt,
      speak,
      chat: async () => "Great!",
      maxCallSeconds: 60,
      guestSpeaksFirst: false,
    };

    const session = new CallSession(deps);
    await session.onMessage(
      JSON.stringify({
        event: "start",
        start: { call_sid: "cs_1", stream_sid: "ss_1", media_format: { sample_rate: 8000 } },
      })
    );

    expect(openStt).toHaveBeenCalledWith(8000, expect.any(Function), { languageCode: "en-IN" });
    expect(speak).toHaveBeenCalledWith(
      8000,
      "Hello!",
      expect.any(Function),
      expect.objectContaining({
        speaker: "meera",
        languageCode: "en-IN",
      })
    );

    sttHandler!({ type: "closed" });
    sttHandler!({ type: "closed" });
    sttHandler!({ type: "closed" });
    await new Promise((r) => setTimeout(r, 10));
    expect(markEnded).toHaveBeenCalledWith("att_1", "BRIDGE_ERROR");
  });
});
