import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedSttEvent } from "@/modules/voice/providers/contracts";
import type { AiProviderBundle } from "@/modules/voice/providers/registry";
import { createExotelTelephonyAdapter } from "@/modules/telephony/exotel.adapter";
import { frameBytes, normalizeAudioToPcm16 } from "@/modules/voice/audio";
import { parseExotelMessage } from "@/modules/voice/exotel-protocol";
import { CallSession } from "@/modules/voice/session";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import { buildCallRecordFromEventContext } from "@/voice-bridge/call-record-builder";
import { attachCall, type SocketLike } from "@/voice-bridge/runtime";

const mockPrisma = vi.hoisted(() => ({
  callAttempt: {
    findFirst: vi.fn(),
    update: vi.fn(),
    count: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

class MockExotelSocket extends EventEmitter implements SocketLike {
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

describe("Phase 2: Exotel Connected to Shared CallSession Conversation Engine (Mocked E2E)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.AUTH_SECRET = "test-auth-secret-32-chars-minimum-1234";
    process.env.SARVAM_API_KEY = "sk-test-secret";
    process.env.EXOTEL_ACCOUNT_SID = "acc_test";
    process.env.EXOTEL_API_KEY = "key_test";
    process.env.EXOTEL_API_TOKEN = "tok_test";
    process.env.EXOTEL_CALLER_ID = "09513886363";
    process.env.EXOTEL_APP_ID = "1428912";
    process.env.VOICE_GREETING_DELAY_MS = "0";
  });

  const sampleEvent = {
    id: "evt-exo-1",
    organizationId: "org-1",
    updatedAt: new Date("2026-12-26T10:00:00.000Z"),
    title: "Prashant's Birthday Celebration",
    eventType: "birthday_party",
    description: "Celebrating Prashant's 28th birthday",
    organizerName: "Aditya",
    startsAt: new Date("2026-12-27T13:00:00.000Z"),
    endsAt: null,
    venue: "The Sharma House",
    venueAddress: "14 MG Road, Bengaluru",
    dressCode: "Royal Gold",
    eventTheme: "Royal Gold",
    additionalEventDetails: "Valet parking available",
    agentGender: "male",
    timezone: "Asia/Kolkata",
    scriptTemplate: null,
    languageCode: "hi-IN",
    defaultVoiceProfile: {
      speakerId: "shubh_enhi_ads",
      languageCode: "hi-IN",
      gender: "male",
    },
    organization: { name: "Sharma Events" },
    user: { name: "Aditya" },
  };

  function makeSharedCallRecord(attemptId = "att-exo-1") {
    return buildCallRecordFromEventContext({
      attemptId,
      guest: { name: "Mahesh", preferredLanguage: "hi-IN" },
      campaign: {
        scriptTemplate: null,
        languageCode: "hi-IN",
        voiceProfile: { speakerId: "shubh_enhi_ads", languageCode: "hi-IN" },
      },
      event: sampleEvent,
    });
  }

  function createMockProviders(
    onSttOpen: (cb: (e: NormalizedSttEvent) => void) => void,
    spokenTexts: string[],
    llmReplies: Array<{
      response_text: string;
      attendance_status?: "YES" | "NO" | "UNKNOWN";
      guest_count?: number | null;
      should_end_call?: boolean;
    }>
  ): AiProviderBundle {
    let replyIdx = 0;
    return {
      stt: {
        name: "sarvam",
        model: "saaras:v3",
        capabilities: {
          streaming: true,
          supportedSampleRates: [8000, 16000],
          supportedLanguages: ["hi-IN", "en-IN"],
        },
        openStream(_opts, onEvent) {
          onSttOpen(onEvent);
          return {
            sendAudio: vi.fn(),
            close: vi.fn(),
          };
        },
      },
      tts: {
        name: "sarvam",
        model: "bulbul:v4-flash",
        capabilities: {
          streaming: true,
          supportedSampleRates: [8000, 16000],
          outputFormat: "pcm_s16le",
        },
        synthesizeStream(input, onChunk) {
          spokenTexts.push(input.text);
          // Emit 100ms of PCM16 at requested rate (8kHz or 16kHz)
          const samples = Math.round(input.sampleRate * 0.1);
          onChunk({
            audio: Buffer.alloc(samples * 2, 1),
            format: "pcm_s16le",
            sampleRate: input.sampleRate,
            channels: 1,
            firstChunk: true,
          });
          return {
            done: Promise.resolve(),
            cancel: vi.fn(),
          };
        },
      },
      llm: {
        name: "sarvam",
        model: "sarvam-m",
        capabilities: {
          streaming: false,
          structuredJson: true,
        },
        async extractRsvp() {
          return {
            attending: "maybe" as const,
            guest_count: null,
            notes: null,
          };
        },
        async generateStructuredReply() {
          const next = llmReplies[Math.min(replyIdx, llmReplies.length - 1)] ?? {
            response_text: "धन्यवाद जी।",
            attendance_status: "UNKNOWN" as const,
            guest_count: null,
            should_end_call: false,
          };
          replyIdx += 1;
          return {
            reply: {
              intent: "EVENT_QUESTION" as const,
              response_text: next.response_text,
              attendance_status: next.attendance_status ?? "UNKNOWN",
              guest_count: next.guest_count ?? null,
              attendee_count: next.guest_count ?? null,
              requires_clarification: false,
              notes: null,
              should_end_call: next.should_end_call ?? false,
            },
            usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
            finishReason: "stop",
            provider: "sarvam",
            model: "sarvam-m",
          };
        },
      },
    };
  }

  it("1. initializes an Exotel call cleanly via POST /Calls/connect.json with zero auto-retries", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ Call: { Sid: "exotel-sid-123" } }), { status: 200 })
    );
    const adapter = createExotelTelephonyAdapter({
      accountSid: "acc_test",
      apiKey: "key_test",
      apiToken: "tok_test",
      subdomain: "api.in.exotel.com",
      callerId: "09513886363",
      appId: "1428912",
      statusCallbackUrl: "https://app.bakbak.ai/api/v1/webhooks/exotel/status?token=sec",
      timeLimitSeconds: 180,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const result = await adapter.initiateCall({
      callJobId: "job-1",
      attemptNo: 1,
      toPhoneE164: "+919876543210",
      guestName: "Mahesh",
      scriptTemplate: null,
      languageCode: "hi-IN",
      mode: "LIVE_PROVIDER",
      idempotencyKey: "idem-1",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      provider: "exotel",
      providerCallSid: "exotel-sid-123",
      status: "INITIATED",
      durationSeconds: null,
    });
  });

  it("2-9 & 12. runs full Exotel CallSession lifecycle: media setup, guest-first, identity, event info, RSVP, headcount, closing & cleanup", async () => {
    const record = makeSharedCallRecord("att-exo-full");
    let sttCb!: (e: NormalizedSttEvent) => void;
    const sttClose = vi.fn();
    const spoken: string[] = [];
    const sentFrames: string[] = [];
    const markAnswered = vi.fn().mockResolvedValue(undefined);
    const markEnded = vi.fn().mockResolvedValue(undefined);
    const finish = vi.fn().mockResolvedValue(undefined);
    const hangup = vi.fn().mockResolvedValue(undefined);
    const closeSocket = vi.fn();

    const providers = createMockProviders(
      (cb) => {
        sttCb = cb;
      },
      spoken,
      [
        {
          response_text: "कार्यक्रम रविवार को The Sharma House में शाम 6:30 बजे है। क्या आप आ पाएँगे?",
          attendance_status: "UNKNOWN",
          guest_count: null,
          should_end_call: false,
        },
        {
          response_text: "बहुत बढ़िया Mahesh जी! कितने लोग आएँगे?",
          attendance_status: "YES",
          guest_count: null,
          should_end_call: false,
        },
        {
          response_text: "बहुत अच्छा, 3 लोगों का RSVP नोट कर लिया है। धन्यवाद, नमस्ते!",
          attendance_status: "YES",
          guest_count: 3,
          should_end_call: true,
        },
      ]
    );

    const session = new CallSession({
      send: (text) => sentFrames.push(text),
      closeSocket,
      loadCall: async () => record,
      markAnswered,
      markEnded,
      finish,
      hangup,
      openStt: (rate, onEvent) => {
        const h = providers.stt.openStream({ sampleRate: rate }, onEvent);
        return { sendAudio: h.sendAudio, close: sttClose };
      },
      speak: (rate, text, onPcm, opts) =>
        providers.tts.synthesizeStream(
          { text, sampleRate: rate, languageCode: opts?.languageCode, speaker: opts?.speaker },
          (chunk) => onPcm(normalizeAudioToPcm16(chunk.audio, chunk.format, chunk.sampleRate, rate), chunk.firstChunk)
        ),
      chat: async (msgs, opts) => (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320, signal: opts?.signal })).reply.response_text,
      chatStructured: async (msgs, opts) => (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320, signal: opts?.signal })).reply,
      usageTracker: new SarvamUsageGuard().createCallSessionTracker("exo-e2e"),
      maxCallSeconds: 180,
      greetingDelayMs: 0,
      log: () => undefined,
    });

    // 2. Exotel connected + start (8000 Hz PCM)
    await session.onMessage(JSON.stringify({ event: "connected" }));
    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "stream_exo_1",
        start: {
          stream_sid: "stream_exo_1",
          call_sid: "exo-call-1",
          media_format: { encoding: "pcm", sample_rate: "8000" },
        },
      })
    );

    expect(markAnswered).toHaveBeenCalledTimes(1);
    // 3. Guest-first: AI remains silent before guest speaks
    expect(spoken.length).toBe(0);

    // Incoming 8kHz audio frame from Exotel
    await session.onMessage(
      JSON.stringify({
        event: "media",
        stream_sid: "stream_exo_1",
        media: { payload: Buffer.alloc(320, 0).toString("base64") },
      })
    );

    // 4. Guest says Hello -> AI introduces itself & invites
    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThanOrEqual(1));

    // Verify outgoing Exotel media frames are 20ms-aligned (320 bytes at 8kHz)
    const mediaFrames = sentFrames
      .map((f) => JSON.parse(f) as { event: string; media?: { payload: string } })
      .filter((f) => f.event === "media" && f.media?.payload);
    expect(mediaFrames.length).toBeGreaterThan(0);
    for (const mf of mediaFrames) {
      const buf = Buffer.from(mf.media!.payload, "base64");
      expect(buf.length % frameBytes(8000)).toBe(0);
    }

    // 5. Event information question
    sttCb({ type: "final", text: "कहाँ और कितने बजे है?" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("The Sharma House"));

    // 6. RSVP acceptance
    sttCb({ type: "final", text: "हाँ मैं आऊँगा" });
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("क्या आप अकेले आएँगे"));

    // 7. Attendee-count collection -> closing
    const beforeHeadcountCount = spoken.length;
    sttCb({ type: "final", text: "हम 3 लोग आएँगे" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeHeadcountCount), { timeout: 3000 });
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));

    const finishArg = finish.mock.calls[0]?.[0] as {
      rsvp: { status: string; headcount: number | null } | null;
      endReason: string;
    };
    expect(finishArg.rsvp?.status).toBe("CONFIRMED");
    expect(finishArg.rsvp?.headcount).toBe(3);
    expect(markEnded).toHaveBeenCalledTimes(1);
    expect(sttClose).toHaveBeenCalled();

    // 12. Calling stop again is idempotent
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));
    expect(markEnded).toHaveBeenCalledTimes(1);
  });

  it("8. handles unknown or ambiguous attendee count without fabricating a number", async () => {
    const record = makeSharedCallRecord("att-exo-ambig");
    let sttCb!: (e: NormalizedSttEvent) => void;
    const spoken: string[] = [];
    const finish = vi.fn().mockResolvedValue(undefined);

    const providers = createMockProviders(
      (cb) => {
        sttCb = cb;
      },
      spoken,
      [
        {
          response_text: "जी, आप आ पाएँगे?",
          attendance_status: "UNKNOWN",
          guest_count: null,
          should_end_call: false,
        },
        {
          response_text: "कोई बात नहीं, मैंने आपकी उपस्थिति नोट कर ली है।",
          attendance_status: "YES",
          guest_count: null,
          should_end_call: true,
        },
      ]
    );

    const session = new CallSession({
      send: () => undefined,
      closeSocket: () => undefined,
      loadCall: async () => record,
      markAnswered: async () => undefined,
      markEnded: async () => undefined,
      finish,
      hangup: async () => undefined,
      openStt: (rate, onEvent) => providers.stt.openStream({ sampleRate: rate }, onEvent),
      speak: (rate, text, onPcm) =>
        providers.tts.synthesizeStream({ text, sampleRate: rate }, (c) => onPcm(c.audio, c.firstChunk)),
      chat: async (msgs) => (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320 })).reply.response_text,
      chatStructured: async (msgs) => (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320 })).reply,
      usageTracker: new SarvamUsageGuard().createCallSessionTracker("exo-ambig"),
      maxCallSeconds: 180,
      greetingDelayMs: 0,
      log: () => undefined,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s-ambig",
        start: { stream_sid: "s-ambig", call_sid: "exo-ambig", media_format: { sample_rate: "16000" } },
      })
    );

    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThanOrEqual(1));

    sttCb({ type: "final", text: "हाँ बोलिए" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThanOrEqual(2));

    const beforeRsvpCount = spoken.length;
    sttCb({ type: "final", text: "हाँ मैं आऊँगा" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeRsvpCount));

    const beforeHeadcountCount = spoken.length;
    sttCb({ type: "final", text: "अभी पता नहीं कितने लोग होंगे" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeHeadcountCount));
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));

    const finishArg = finish.mock.calls[0]?.[0] as {
      rsvp: { status: string; headcount: number | null } | null;
    };
    expect(finishArg.rsvp?.status).toBe("CONFIRMED");
    expect(finishArg.rsvp?.headcount).toBeNull();
  });

  it("10-11. parses Exotel stop frames and cleans up gracefully on unexpected WebSocket close", async () => {
    expect(parseExotelMessage(JSON.stringify({ event: "stop", stop: { reason: "hangup" } }))).toEqual({
      kind: "stop",
      reason: "hangup",
    });

    mockPrisma.callAttempt.findFirst.mockResolvedValue(null);
    const ws = new MockExotelSocket();
    attachCall(ws);

    // Unexpected disconnect before start completes -> cleans up cleanly
    ws.emit("close");
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.closed).toBe(true);
  });

  it("13. prevents duplicate AI identity/invitation on consecutive acknowledgements and counts 'दो जन और आएंगे' as 3 total attendees", async () => {
    const record = makeSharedCallRecord("att-exo-no-dup");
    let sttCb!: (e: NormalizedSttEvent) => void;
    const spoken: string[] = [];
    const finish = vi.fn().mockResolvedValue(undefined);

    const providers = createMockProviders(
      (cb) => {
        sttCb = cb;
      },
      spoken,
      [
        {
          // Even if the LLM attempts to repeat identity/invitation on a post-intro acknowledgement,
          // CallSession must normalize it and never speak identity twice.
          response_text:
            "मैं BakBak का AI Assistant बोल रहा हूँ। मैं Aditya जी की ओर से आपको Family Get-Together में आमंत्रित करने के लिए कॉल कर रहा हूँ।",
          attendance_status: "UNKNOWN",
          guest_count: null,
          should_end_call: false,
        },
        {
          response_text: "बहुत अच्छा! आपकी उपस्थिति नोट कर ली है। क्या आप अकेले आएँगे या आपके साथ कोई और भी होगा?",
          attendance_status: "YES",
          guest_count: null,
          should_end_call: false,
        },
        {
          response_text: "बहुत अच्छा, 3 लोगों का RSVP नोट कर लिया है। धन्यवाद, नमस्ते!",
          attendance_status: "YES",
          guest_count: 3,
          should_end_call: true,
        },
      ]
    );

    const session = new CallSession({
      send: () => undefined,
      closeSocket: () => undefined,
      loadCall: async () => record,
      markAnswered: async () => undefined,
      markEnded: async () => undefined,
      finish,
      hangup: async () => undefined,
      openStt: (rate, onEvent) => providers.stt.openStream({ sampleRate: rate }, onEvent),
      speak: (rate, text, onPcm) =>
        providers.tts.synthesizeStream({ text, sampleRate: rate }, (c) => onPcm(c.audio, c.firstChunk)),
      chat: async (msgs) =>
        (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320 })).reply
          .response_text,
      chatStructured: async (msgs) =>
        (await providers.llm.generateStructuredReply({ messages: msgs, maxTtsCharsPerResponse: 320 })).reply,
      usageTracker: new SarvamUsageGuard().createCallSessionTracker("exo-no-dup"),
      maxCallSeconds: 180,
      greetingDelayMs: 0,
      log: () => undefined,
    });

    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s-nodup",
        start: { stream_sid: "s-nodup", call_sid: "exo-nodup", media_format: { sample_rate: "16000" } },
      })
    );

    // 1. Guest initiates
    sttCb({ type: "final", text: "Hello" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThanOrEqual(1));

    // 2. Guest says "हाँ बोलिए" -> AI delivers identity & invitation once
    const afterGreeting = spoken.length;
    sttCb({ type: "final", text: "हाँ बोलिए" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(afterGreeting));

    // 3. Guest says "जी, बताइए" -> AI must NOT repeat identity/invitation
    const afterIntro = spoken.length;
    sttCb({ type: "final", text: "जी, बताइए" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(afterIntro));

    const identityOccurrences = spoken.filter((line) =>
      /BakBak\s*(?:की|का)\s*AI\s*assistant/i.test(line)
    ).length;
    expect(identityOccurrences).toBe(1);

    // 4. RSVP acceptance + "दो जन और आएंगे" -> 3 total attendees
    const beforeYes = spoken.length;
    sttCb({ type: "final", text: "हाँ मैं आऊँगा" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeYes));

    const beforeAdditional = spoken.length;
    sttCb({ type: "final", text: "दो जन और आएंगे" });
    await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(beforeAdditional));
    await session.onMessage(JSON.stringify({ event: "stop", stop: { reason: "completed" } }));
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));

    const finishArg = finish.mock.calls[0]?.[0] as {
      rsvp: { status: string; headcount: number | null } | null;
    };
    expect(finishArg.rsvp?.status).toBe("CONFIRMED");
    expect(finishArg.rsvp?.headcount).toBe(3);
  });
});
