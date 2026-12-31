import { describe, expect, it, vi } from "vitest";
import { buildOpeningLine, buildSystemPrompt, isClosingPhrase } from "@/modules/voice/prompt";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import { chatStructuredWithSarvam, parseSarvamReplyContent } from "@/modules/voice/sarvam";
import { CallSession, FALLBACK_LLM_LINE, type SessionDeps } from "@/modules/voice/session";

const SARVAM_CFG = {
  apiKey: "sk_test",
  baseUrl: "https://api.sarvam.ai",
  sttModel: "saaras:v4",
  ttsModel: "bulbul:v4-flash",
  ttsSpeaker: "shubh_enhi_ads",
  llmModel: "sarvam-105b",
};

function sarvamJson(payload: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
    }),
    { status: 200 }
  );
}

function makeHarness(
  sarvamReplies: Array<Record<string, unknown> | Error>,
  overrides: Partial<SessionDeps> = {}
) {
  let idx = 0;
  const fetchMock = vi.fn(async () => {
    const next = sarvamReplies[Math.min(idx, sarvamReplies.length - 1)];
    idx += 1;
    if (!next || next instanceof Error) throw next ?? new Error("no reply");
    return sarvamJson(next);
  });

  const adapter = new SarvamLLMAdapter(SARVAM_CFG, fetchMock as unknown as typeof fetch);
  const spoken: string[] = [];
  const hangupMock = vi.fn(async () => undefined);
  const finishMock = vi.fn(async () => undefined);
  let sttCb: (e: { type: "final" | "closed"; text?: string }) => void = () => undefined;

  const systemPrompt = buildSystemPrompt({
    context: {
      guestName: "Mahesh",
      hostName: "Aditya",
      eventTitle: "Birthday Party",
      date: "Sunday, 28 December",
      time: "7:00 PM",
      venue: "BakBak Hall",
    },
    userPrompt: "नमस्ते {{name}} जी! {{host}} की ओर से {{event}} का निमंत्रण है।",
  });
  const openingLine = buildOpeningLine({
    context: {
      guestName: "Mahesh",
      hostName: "Aditya",
      eventTitle: "Birthday Party",
      date: "Sunday, 28 December",
      time: "7:00 PM",
      venue: "BakBak Hall",
    },
    userPrompt: null,
  });

  const deps: SessionDeps = {
    send: vi.fn(),
    closeSocket: vi.fn(),
    loadCall: async () => ({
      attemptId: "att-intel-1",
      systemPrompt,
      openingLine,
      languageCode: "hi-IN",
      ttsSpeaker: "shubh_enhi_ads",
      campaignPromptLoaded: true,
      eventContextLoaded: true,
      llmProvider: "sarvam",
      llmModel: "sarvam-105b",
    }),
    markAnswered: vi.fn(async () => undefined),
    markEnded: vi.fn(async () => undefined),
    finish: finishMock,
    hangup: hangupMock,
    openStt: (_r, cb) => {
      sttCb = cb as typeof sttCb;
      return { sendAudio: vi.fn(), close: vi.fn() };
    },
    speak: (_r, text, onPcm) => {
      spoken.push(text);
      onPcm(Buffer.alloc(320), true);
      return { done: Promise.resolve(), cancel: vi.fn() };
    },
    chat: async () => "",
    chatStructured: async (msgs) => (await adapter.generateStructuredReply({ messages: msgs })).reply,
    maxCallSeconds: 50,
    guestSpeaksFirst: false,
    greetingDelayMs: 0,
    ...overrides,
  };

  const session = new CallSession(deps);
  return {
    session,
    fetchMock,
    spoken,
    hangupMock,
    finishMock,
    emitFinal: (text: string) => sttCb({ type: "final", text }),
    emitClosed: () => sttCb({ type: "closed" }),
    startCall: async () => {
      await session.onMessage(
        JSON.stringify({
          event: "start",
          stream_sid: "s1",
          start: { call_sid: "c1", media_format: { sample_rate: 16000 } },
        })
      );
    },
  };
}

describe("Sarvam Parser & Prompt Robustness", () => {
  it("strips <think> tags and markdown fences and falls back gracefully on plain spoken text", () => {
    const withThink = parseSarvamReplyContent(
      '<think>reasoning here</think>\n```json\n{"response_text":"Main Aditya ki taraf se bol raha hoon.","intent":"EVENT_QUESTION","attendance_status":"UNKNOWN","attendee_count":null,"requires_clarification":false,"should_end_call":false}\n```'
    );
    expect(withThink.response_text).toBe("Main Aditya ki taraf se bol raha hoon.");
    expect(withThink.intent).toBe("EVENT_QUESTION");

    const plainText = parseSarvamReplyContent("Main BakBak AI assistant hoon, Aditya ji ki taraf se call kiya hai.");
    expect(plainText.response_text).toContain("BakBak AI assistant");
    expect(plainText.should_end_call).toBe(false);
  });

  it("retries without response_format if Sarvam returns HTTP 400 and sends reasoning_effort=null for sarvam-105b", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.reasoning_effort).toBeNull();
      if (calls === 1) {
        expect(body.response_format).toEqual({ type: "json_object" });
        return new Response("unsupported response_format", { status: 400 });
      }
      expect(body.response_format).toBeUndefined();
      return sarvamJson({
        response_text: "Ji haan, Aditya ji ki Birthday Party Sunday 7 PM par hai.",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      });
    });

    const res = await chatStructuredWithSarvam(
      SARVAM_CFG,
      [
        { role: "system", content: "System" },
        { role: "user", content: "Haan boliye" },
      ],
      { fetchFn: fetchMock as unknown as typeof fetch }
    );
    expect(calls).toBe(2);
    expect(res.reply.intent).toBe("EVENT_QUESTION");
  });

  it("does not treat 'ठीक है बताइए' or 'बट कॉल आपने किया है' as closing phrases", () => {
    expect(isClosingPhrase("ठीक है बताइए")).toBe(false);
    expect(isClosingPhrase("बट कॉल आपने किया है")).toBe(false);
    expect(isClosingPhrase("धन्यवाद")).toBe(true);
    expect(isClosingPhrase("bye")).toBe(true);
  });
});

describe("Conversation Intelligence, Intent Handling & Hangup Safety (12 Scenarios)", () => {
  it("1-4 & 9. handles Haan boliye, who is calling, why calling, event details across multi-turn conversation", async () => {
    const h = makeHarness([
      {
        response_text: "Namaste Mahesh ji, main BakBak AI hoon. Aditya ne Birthday Party ke liye call karwaya hai. Kya aap aayenge?",
        intent: "GREETING",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      },
      {
        response_text: "Main BakBak AI assistant hoon, Aditya ji ki taraf se bol raha hoon.",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      },
      {
        response_text: "Aditya ji ki Birthday Party Sunday 7 PM BakBak Hall mein hai. Kya aap aa payenge?",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      },
      {
        response_text: "Sunday 7 PM, BakBak Hall. Kya aap shaamil honge?",
        intent: "EVENT_QUESTION",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      },
    ]);

    await h.startCall();
    h.emitFinal("Haan boliye");
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(1));
    const firstBody = JSON.parse(String((h.fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(firstBody.messages[0]?.content).toContain("Birthday Party");
    expect(firstBody.messages[0]?.content).toContain("BakBak Hall");
    expect(h.session.isEnded).toBe(false);

    h.emitFinal("Kaun bol raha hai?");
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(2));
    expect(h.session.isEnded).toBe(false);

    h.emitFinal("Kyon call kiya?");
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(3));
    expect(h.session.isEnded).toBe(false);

    h.emitFinal("Event kab aur kahan hai?");
    await vi.waitFor(() => expect(h.fetchMock).toHaveBeenCalledTimes(4));
    expect(h.session.isEnded).toBe(false);
    expect(h.hangupMock).not.toHaveBeenCalled();
  });

  it("5 & 12. captures positive RSVP (YES + headcount) and sends exactly one hangup after final confirmation", async () => {
    vi.useFakeTimers();
    const h = makeHarness([
      {
        response_text: "Dhanyavaad! Maine 3 logon ke liye confirm kar diya hai. Namaste!",
        intent: "RSVP_ACCEPT",
        attendance_status: "YES",
        attendee_count: 3,
        requires_clarification: false,
        should_end_call: true,
      },
    ]);

    await h.startCall();
    h.emitFinal("Haan hum 3 log aayenge");
    await vi.waitFor(() =>
      expect(h.spoken.join(" ")).toContain("Maine 3 logon ke liye confirm kar diya hai.")
    );
    await vi.advanceTimersByTimeAsync(1600);
    expect(h.session.isEnded).toBe(true);
    expect(h.hangupMock).toHaveBeenCalledTimes(1);
    expect(h.finishMock).toHaveBeenCalledWith(
      expect.objectContaining({ rsvp: { status: "CONFIRMED", headcount: 3 } })
    );
    vi.useRealTimers();
  });

  it("6. captures negative RSVP (NO, headcount=0) and closes politely once", async () => {
    vi.useFakeTimers();
    const h = makeHarness([
      {
        response_text: "Koi baat nahi, batane ke liye dhanyavaad. Namaste!",
        intent: "RSVP_DECLINE",
        attendance_status: "NO",
        attendee_count: 0,
        requires_clarification: false,
        should_end_call: true,
      },
    ]);
    await h.startCall();
    h.emitFinal("Nahi aa paunga");
    await vi.waitFor(() => expect(h.spoken.join(" ")).toContain("Koi baat nahi"));
    await vi.advanceTimersByTimeAsync(1600);
    expect(h.hangupMock).toHaveBeenCalledTimes(1);
    expect(h.finishMock).toHaveBeenCalledWith(
      expect.objectContaining({ rsvp: { status: "DECLINED", headcount: 0 } })
    );
    vi.useRealTimers();
  });

  it("7 & 8. handles Maybe RSVP and unclear speech with clarification without hanging up", async () => {
    const h = makeHarness([
      {
        response_text: "Theek hai, main tentatively note kar leta hoon.",
        intent: "RSVP_MAYBE",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: true,
        should_end_call: false,
      },
      {
        response_text: "Kya aap dobara bata sakte hain ki aap aayenge ya nahi?",
        intent: "UNKNOWN",
        attendance_status: "UNKNOWN",
        attendee_count: null,
        requires_clarification: true,
        should_end_call: false,
      },
    ]);
    await h.startCall();
    h.emitFinal("Dekhte hain");
    await vi.waitFor(() => expect(h.spoken.join(" ")).toContain("tentatively"));
    expect(h.session.isEnded).toBe(false);

    h.emitFinal("hmm...");
    await vi.waitFor(() => expect(h.spoken.join(" ")).toContain("अनिश्चित दर्ज कर दूँ"));
    expect(h.session.isEnded).toBe(false);
    expect(h.hangupMock).not.toHaveBeenCalled();
  });

  it("10. handles LLM error without immediate hangup and reopens STT on unexpected close", async () => {
    const h = makeHarness([new Error("Sarvam temporary error")]);
    await h.startCall();
    h.emitClosed(); // unexpected STT close must reopen, not kill call
    expect(h.session.isEnded).toBe(false);

    h.emitFinal("Haan");
    await vi.waitFor(() => expect(h.spoken.join(" ")).toContain(FALLBACK_LLM_LINE));
    expect(h.session.isEnded).toBe(false);
    expect(h.hangupMock).not.toHaveBeenCalled();
  });

  it("11. TTS error triggers clean end with at most one hangup (never duplicate)", async () => {
    let speakCalls = 0;
    const h = makeHarness([], {
      speak: (_r, _t, _onPcm) => {
        speakCalls += 1;
        return {
          done: Promise.reject(new Error("TTS failed")),
          cancel: vi.fn(),
        };
      },
    });
    await h.startCall();
    expect(speakCalls).toBe(1);
    expect(h.session.isEnded).toBe(true);
    expect(h.hangupMock).toHaveBeenCalledTimes(1);
    await h.session.end("BRIDGE_ERROR");
    expect(h.hangupMock).toHaveBeenCalledTimes(1);
  });
});
