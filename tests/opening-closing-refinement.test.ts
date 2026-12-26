import { describe, expect, it, vi } from "vitest";
import { buildGenderedOpeningAndPurpose } from "@/modules/voice/event-categories";
import { CallSession } from "@/modules/voice/session";
import type { NormalizedSttEvent, StructuredVoiceReply } from "@/modules/voice/providers/contracts";
import { buildNaturalClosingLine } from "@/modules/voice/universal-agent";

function makeStartFrame(callSid = "call-oc-1") {
  return JSON.stringify({
    event: "start",
    stream_sid: "stream-oc-1",
    start: { stream_sid: "stream-oc-1", call_sid: callSid, media_format: { sample_rate: "16000" } },
  });
}

describe("Opening & Closing Refinement (Preserving Middle Conversation)", () => {
  it("1, 2, 3 & 4. builds gendered opening with AI identity, actual organizer, purpose, and never fabricates missing organizer", () => {
    const maleOpening = buildGenderedOpeningAndPurpose({
      recipientName: "Mahesh",
      organizerName: "Aditya",
      category: "birthday_party",
      mainEntity: "Prashant",
      eventName: "Birthday Party",
      ageTurning: 28,
      gender: "male",
    });
    expect(maleOpening).toContain("Namaste Mahesh ji.");
    expect(maleOpening).toContain("Main ek AI assistant bol raha hoon.");
    expect(maleOpening).toContain("Main Aditya ji ki taraf se aapko call kar raha hoon.");
    expect(maleOpening).toContain("Prashant ji ke 28th birthday celebration ke liye aapko invite karne ke liye call kiya hai.");
    expect(maleOpening).toContain("Kya aap is celebration mein aa payenge?");

    const femaleOpening = buildGenderedOpeningAndPurpose({
      recipientName: "Mahesh",
      organizerName: "Aditya",
      category: "birthday_party",
      mainEntity: "Prashant",
      eventName: "Birthday Party",
      ageTurning: 28,
      gender: "female",
    });
    expect(femaleOpening).toContain("Main ek AI assistant bol rahi hoon.");
    expect(femaleOpening).toContain("Main Aditya ji ki taraf se aapko call kar rahi hoon.");

    const missingOrgOpening = buildGenderedOpeningAndPurpose({
      recipientName: "Mahesh",
      organizerName: null,
      category: "birthday_party",
      mainEntity: "Prashant",
      eventName: "Birthday Party",
      ageTurning: 28,
      gender: "male",
    });
    expect(missingOrgOpening).toContain("event organizer ki taraf se");
    expect(missingOrgOpening).not.toContain("Super Admin");
  });

  it("5, 6, 7, 8 & 9. confirms RSVP + guest count naturally, never says samay kam hai, completes closing TTS before single hangup, and persists RSVP", async () => {
    vi.useFakeTimers();
    let sttCb!: (e: NormalizedSttEvent) => void;
    const spoken: string[] = [];
    const hangup = vi.fn(async () => undefined);
    const finish = vi.fn(async () => undefined);
    const markEnded = vi.fn(async () => undefined);

    const openingLine = buildGenderedOpeningAndPurpose({
      recipientName: "Mahesh",
      organizerName: "Aditya",
      category: "birthday_party",
      mainEntity: "Prashant",
      eventName: "Birthday Party",
      ageTurning: 28,
      gender: "male",
    });

    const session = new CallSession({
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-oc-1",
        systemPrompt: "System",
        openingLine,
        recipientName: "Mahesh",
        agentGender: "male",
        invitationSummary: "Prashant ji ka 28th birthday celebration hai.",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded,
      finish,
      hangup,
      openStt: (_r, cb) => {
        sttCb = cb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(32000), true); // 1000ms audio per sentence
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "OK",
      chatStructured: async () =>
        ({
          // Simulate LLM returning "samay kam hai" + should_end_call=false to prove app guard normalizes closing & triggers hangup
          response_text:
            "Prashant ji ka 28th birthday celebration hai. Samay ki kami ke karan main aapki baat note kar leta hoon.",
          intent: "RSVP_ACCEPT",
          attendance_status: "YES",
          attendee_count: 2,
          requires_clarification: false,
          should_end_call: false,
          next_conversation_state: "CLOSING",
          universal_attendance_status: "COMING",
        }) satisfies StructuredVoiceReply,
      maxCallSeconds: 60,
      greetingDelayMs: 0,
      guestSpeaksFirst: false,
    });

    await session.onMessage(makeStartFrame());
    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Kya aap is celebration mein aa payenge?"));

    sttCb({
      type: "final",
      text: "Main aur mere saath do member aayenge. Aap ye baat note kar lijiye.",
    });

    await vi.waitFor(() => expect(spoken.join(" ")).toContain("Namaste!"));
    const closingText = spoken.slice(5).join(" ");
    expect(closingText).toContain("2 members");
    expect(closingText.toLowerCase()).not.toContain("samay");
    expect(closingText).not.toContain("28th birthday");
    expect(closingText).not.toContain("?");

    // Hangup must NOT happen before closing audio playout completes
    await vi.advanceTimersByTimeAsync(1000);
    expect(hangup).not.toHaveBeenCalled();

    // After closing playout delay completes, hangup fires exactly once and RSVP/headcount persist
    await vi.advanceTimersByTimeAsync(7500);
    expect(hangup).toHaveBeenCalledTimes(1);
    expect(markEnded).toHaveBeenCalledWith("att-oc-1", "AGENT_CLOSED");
    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({
        endReason: "AGENT_CLOSED",
        rsvp: { status: "CONFIRMED", headcount: 2 },
      })
    );

    expect(
      buildNaturalClosingLine({
        recipientName: "Mahesh",
        attendanceStatus: "COMING",
        guestCount: 2,
        gender: "female",
      })
    ).toContain("note kar rahi hoon");

    vi.useRealTimers();
  });
});
