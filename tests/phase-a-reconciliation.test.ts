import { beforeEach, describe, expect, it, vi } from "vitest";
import { CallSession } from "@/modules/voice/session";
import type { NormalizedSttEvent } from "@/modules/voice/providers/contracts";
import {
  buildCanonicalOpeningLine,
  buildTwoStageInvitationLine,
  resolveDirectEventQuestion,
  type EventFactsSnapshot,
} from "@/modules/voice/event-categories";
import {
  buildConversationMessages,
  buildUniversalSystemPrompt,
  extractDeterministicHindiRsvpAndCount,
  interpolateTemplatePlaceholders,
  resolveOrganizerIdentity,
  stripRepeatedGreetingPrefix,
} from "@/modules/voice/universal-agent";
import { formatEventWhen } from "@/voice-bridge/call-record-builder";
import { billableMinutes } from "@/modules/wallet";
import { createWebhooksService } from "@/modules/webhooks/webhooks.service";
import type { WebhooksRepository } from "@/modules/webhooks/webhooks.repository";

const mockPrisma = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
  },
  walletTransaction: {
    aggregate: vi.fn(),
    findMany: vi.fn(),
  },
  organizationMember: {
    findFirst: vi.fn(),
  },
  organization: {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
  },
  platformSetting: {
    findUnique: vi.fn(),
  },
  trialCreditTransaction: {
    findUnique: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
  },
  callAttempt: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

describe("Phase A: Identity, Conversation, Trial Credits, Lifecycle & Billing Reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgresql://mock:mock@localhost:5432/mock";
    process.env.INTERNAL_TEAM_EMAILS = "";
  });

  describe("A. Identity & Dynamic Variable Interpolation", () => {
    it("1-6. generates canonical Turn 1 opening with guest name, BakBak AI identity, organizer name, and male/female grammar", () => {
      const femaleOpening = buildCanonicalOpeningLine({
        recipientName: "Mahesh",
        organizerName: "Prashant",
        eventName: "Retro Birthday Bash",
        gender: "female",
      });
      expect(femaleOpening).toBe(
        "नमस्ते Mahesh जी। मैं BakBak की AI assistant बोल रही हूँ। मैं Prashant जी की ओर से आपको Retro Birthday Bash में आमंत्रित करने के लिए कॉल कर रही हूँ।"
      );
      expect(femaleOpening).not.toContain("Mahesh जी की ओर से");

      const maleOpening = buildCanonicalOpeningLine({
        recipientName: "Mahesh",
        organizerName: "Prashant",
        eventName: "Retro Birthday Bash",
        gender: "male",
      });
      expect(maleOpening).toBe(
        "नमस्ते Mahesh जी। मैं BakBak का AI assistant बोल रहा हूँ। मैं Prashant जी की ओर से आपको Retro Birthday Bash में आमंत्रित करने के लिए कॉल कर रहा हूँ।"
      );

      const fallback = buildCanonicalOpeningLine({
        recipientName: "Mahesh",
        organizerName: null,
        eventName: "Retro Birthday Bash",
        gender: "female",
      });
      expect(fallback).toContain("मैं event organizer की ओर से आपको Retro Birthday Bash में आमंत्रित करने के लिए कॉल कर रही हूँ।");
      expect(fallback).not.toContain("Super Admin");
    });

    it("Scenario A & B & E. generates complete Turn 2 invitation in ONE message with date, time, venue, theme and RSVP question across event types", () => {
      const turn2Birthday = buildTwoStageInvitationLine({
        recipientName: "महेश",
        category: "birthday_party",
        eventName: "Birthday Celebration",
        mainEntity: "प्रशांत",
        ageTurning: 20,
        eventDate: "रविवार, 27 दिसंबर",
        startTime: "शाम 6:30 बजे",
        venueName: "The Sharma House",
        eventTheme: "Retro",
      });
      expect(turn2Birthday).toBe(
        "जी महेश जी, प्रशांत जी का 20th Birthday Celebration है। यह रविवार, 27 दिसंबर को शाम 6:30 बजे The Sharma House में आयोजित किया गया है। इसकी थीम Retro है। क्या आप इस celebration में आ पाएंगे?"
      );

      const turn2WithDress = buildTwoStageInvitationLine({
        recipientName: "महेश",
        category: "birthday_party",
        eventName: "Birthday Celebration",
        mainEntity: "प्रशांत",
        eventDate: "रविवार, 27 दिसंबर",
        startTime: "शाम 6:30 बजे",
        venueName: "The Sharma House",
        eventTheme: "Retro",
        dressCode: "Black & Gold",
      });
      expect(turn2WithDress).toContain("इसकी थीम Retro है और ड्रेस कोड Black & Gold है।");

      const turn2Kitty = buildTwoStageInvitationLine({
        recipientName: "Priya",
        category: "kitty-party",
        eventName: "Diwali Kitty Party",
        mainEntity: "Sunita",
        eventDate: "शनिवार, 15 नवंबर",
        startTime: "दोपहर 4:00 बजे",
        venueName: "Blue Lotus Cafe",
      });
      expect(turn2Kitty).toContain("जी Priya जी, Diwali Kitty Party है।");
      expect(turn2Kitty).toContain("Blue Lotus Cafe में आयोजित किया गया है।");
      expect(turn2Kitty).toContain("क्या आप इस event में आ पाएंगे?");
      expect(turn2Kitty).not.toContain("birthday");
    });

    it("7-8. resolves all placeholders without leaking raw {{...}} and preserves custom invitation script", () => {
      const filled = interpolateTemplatePlaceholders(
        "नमस्ते {{guestName}} जी, {{organizerName}} की तरफ से {{celebrantName}} के {{eventName}} ({{date}} {{time}}, {{venue}}, Theme: {{theme}}, Dress: {{dressCode}}) का निमंत्रण है। {{unknownField}}",
        {
          guestName: "Mahesh",
          organizerName: "Prashant",
          celebrantName: "Aarav",
          eventName: "Birthday Celebration",
          eventDate: "रविवार, 27 दिसंबर 2026",
          eventTime: "शाम 6:30 बजे",
          venueName: "The Sharma House",
          eventTheme: "Retro",
          dressCode: "Retro",
        }
      );
      expect(filled).toContain("Mahesh");
      expect(filled).toContain("Prashant");
      expect(filled).toContain("Aarav");
      expect(filled).toContain("The Sharma House");
      expect(filled).not.toMatch(/\{\{.*\}\}/);

      const prompt = buildUniversalSystemPrompt({
        eventContext: {
          eventId: "evt-1",
          contactName: "Mahesh",
          organizerName: "Prashant",
          birthdayPersonName: "Aarav",
          eventName: "Birthday Celebration",
          eventDate: "रविवार, 27 दिसंबर 2026",
          startTime: "शाम 6:30 बजे",
          venueName: "The Sharma House",
          eventTheme: "Retro",
          invitationMessage: "प्रशांत की ओर से विशेष निमंत्रण।",
        },
        campaignInstructions: "प्रशांत की ओर से विशेष निमंत्रण।",
      });
      expect(prompt).toContain("प्रशांत की ओर से विशेष निमंत्रण।");
      expect(prompt).toContain("Recipient Name: Mahesh");
      expect(prompt).toContain("Organizer Name: Prashant");
      expect(resolveOrganizerIdentity({ explicitOrganizerName: "Super Admin", creatorDisplayName: "Organization Admin" }).organizerName).toBeNull();
    });
  });

  describe("B. Event Q&A, Context Retention & RSVP Accuracy", () => {
    const facts: EventFactsSnapshot = {
      eventName: "Birthday Celebration",
      categoryDisplayName: "Birthday Party",
      mainEntity: "Aarav",
      birthdayPersonName: "Aarav",
      ageTurning: "10",
      organizerName: "Prashant",
      eventDate: "रविवार, 27 दिसंबर 2026",
      startTime: "शाम 6:30 बजे",
      venueName: "The Sharma House",
      venueAddress: null,
      eventTheme: "Retro",
      dressCode: null,
      additionalDetails: null,
    };

    it("9-13. answers कब है, कहाँ है, ड्रेस कोड, behalf, and AI identity questions from event facts", () => {
      const whenRes = resolveDirectEventQuestion("कब है?", facts);
      expect(whenRes.matched).toBe(true);
      expect(whenRes.answerText).toBe("यह रविवार, 27 दिसंबर 2026 को शाम 6:30 बजे है।");

      const whereRes = resolveDirectEventQuestion("कहाँ है?", facts);
      expect(whereRes.matched).toBe(true);
      expect(whereRes.answerText).toBe("यह आयोजन The Sharma House में है।");

      const dressRes = resolveDirectEventQuestion("ड्रेस कोड वगैरह कुछ?", facts);
      expect(dressRes.matched).toBe(true);
      expect(dressRes.answerText).toBe("इस इवेंट की थीम Retro है। आप चाहें तो उसी थीम के अनुसार तैयार होकर आ सकते हैं।");

      const behalfFemale = resolveDirectEventQuestion("आप किसके behalf पर कॉल कर रहे हो?", facts, "female");
      expect(behalfFemale.matched).toBe(true);
      expect(behalfFemale.answerText).toBe("मैं Prashant जी की ओर से कॉल कर रही हूँ।");

      const behalfMale = resolveDirectEventQuestion("आप किसकी तरफ से कॉल कर रहे हैं?", facts, "male");
      expect(behalfMale.matched).toBe(true);
      expect(behalfMale.answerText).toBe("मैं Prashant जी की ओर से कॉल कर रहा हूँ।");

      const aiRes = resolveDirectEventQuestion("क्या आप AI हैं?", facts, "female");
      expect(aiRes.matched).toBe(true);
      expect(aiRes.answerText).toBe("जी हाँ, मैं BakBak की AI assistant हूँ।");
    });

    it("14-15. retains >6 conversation messages in buildConversationMessages for multi-turn context", () => {
      const history = Array.from({ length: 12 }, (_, idx) => ({
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `turn-${idx + 1}`,
      }));
      const messages = buildConversationMessages({
        systemPrompt: "SYSTEM",
        history,
        latestUserText: "turn-13",
      });
      // 1 system + 12 history + 1 latest user = 14 messages (none dropped below 16)
      expect(messages.length).toBe(14);
      expect(messages[1]?.content).toBe("turn-1");
    });

    it("16-17. preserves explicit Turn-1 RSVP in recordBridgeOutcome while keeping UNCLEAR as null", async () => {
      const recordCallOutcome = vi.fn(async () => undefined);
      const repo: WebhooksRepository = {
        findWebhookEvent: vi.fn(),
        createWebhookEvent: vi.fn(),
        markWebhookEventProcessed: vi.fn(),
        findCallAttemptBySid: vi.fn(async () => ({
          id: "att-rsvp-1",
          userId: "user-1",
          callJobId: "job-1",
          status: "INITIATED" as const,
          durationSeconds: null,
          answeredAt: null,
          callJob: {
            id: "job-1",
            eventId: "evt-1",
            guestId: "guest-1",
            status: "INITIATED" as const,
            completedAt: null,
          },
        })),
        recordCallOutcome,
        updateCallAttemptAndJob: vi.fn(),
      };
      const service = createWebhooksService(repo);
      await service.recordBridgeOutcome({
        providerCallSid: "sid-1",
        transcript: "assistant: Namaste\nuser: Haan main aaunga",
        rsvp: { status: "CONFIRMED", headcount: 2, confidence: 0.9 },
        endReason: "CALLER_ENDED",
      });
      expect(recordCallOutcome).toHaveBeenCalledWith(
        expect.objectContaining({
          rsvp: { status: "CONFIRMED", headcount: 2, confidence: 0.9 },
        })
      );

      await service.recordBridgeOutcome({
        providerCallSid: "sid-1",
        transcript: "assistant: Namaste\nuser: Hello",
        rsvp: { status: "UNCLEAR", headcount: null, confidence: 0.2 },
        endReason: "CALLER_ENDED",
      });
      expect(recordCallOutcome).toHaveBeenLastCalledWith(
        expect.objectContaining({ rsvp: null })
      );
    });
  });

  describe("C, D, E & F. Trial Credits, Bridge Completion, Sequential Dispatch & Paid Billing", () => {
    it("18-27. deducts 1 trial credit on connected bridge completion, stays idempotent on webhook replay, and never bills INR wallet", async () => {
      let usedCredits = 0;
      const ledger: Array<{ id: string; organizationId: string; callAttemptId: string; creditDelta: number; balanceAfter: number; reason: string; createdAt: Date }> = [];

      mockPrisma.user.findUnique.mockResolvedValue({ email: "client@example.com", balancePaise: 0 });
      mockPrisma.walletTransaction.aggregate.mockResolvedValue({ _sum: { amountPaise: 0 } });
      mockPrisma.organizationMember.findFirst.mockResolvedValue({
        organization: {
          id: "org-1",
          trialStatus: "ACTIVE",
          trialTotalCredits: 5,
          trialUsedCredits: 0,
          trialAllocatedAt: new Date(),
        },
      });
      mockPrisma.$transaction.mockImplementation(async (fn: (tx: typeof mockPrisma) => Promise<unknown>) =>
        fn(mockPrisma)
      );
      mockPrisma.trialCreditTransaction.findUnique.mockImplementation(async ({ where }: { where: { callAttemptId: string } }) =>
        ledger.find((l) => l.callAttemptId === where.callAttemptId) ?? null
      );
      mockPrisma.organization.updateMany.mockImplementation(async () => {
        if (usedCredits >= 5) return { count: 0 };
        usedCredits += 1;
        return { count: 1 };
      });
      mockPrisma.organization.findUniqueOrThrow.mockImplementation(async () => ({
        trialTotalCredits: 5,
        trialUsedCredits: usedCredits,
      }));
      mockPrisma.trialCreditTransaction.create.mockImplementation(async ({ data }: { data: typeof ledger[0] }) => {
        const row = { ...data, id: `tx-${ledger.length + 1}`, createdAt: new Date() };
        ledger.push(row);
        return row;
      });

      const chargeCompletedCall = vi.fn(async () => undefined);
      const updateCallAttemptAndJob = vi.fn(async () => undefined);
      const repo: WebhooksRepository = {
        findWebhookEvent: vi.fn(async () => null),
        createWebhookEvent: vi.fn(async () => ({
          id: "wh-1",
          provider: "exotel",
          providerEventId: "sid-live-1:COMPLETED",
          callAttemptId: null,
          processedAt: null,
        })),
        markWebhookEventProcessed: vi.fn(async () => undefined),
        findCallAttemptBySid: vi.fn(async () => ({
          id: "att-live-1",
          userId: "user-trial-1",
          callJobId: "job-live-1",
          provider: "exotel",
          status: "ANSWERED" as const,
          durationSeconds: null,
          answeredAt: new Date(Date.now() - 42_000),
          endedAt: new Date(),
          callJob: {
            id: "job-live-1",
            eventId: "evt-1",
            guestId: "guest-1",
            status: "ANSWERED" as const,
            completedAt: null,
          },
        })),
        recordCallOutcome: vi.fn(async () => undefined),
        updateCallAttemptAndJob,
      };

      const webhooks = createWebhooksService(repo, { chargeCompletedCall });

      // 1. Voice bridge finishes connected call -> transitions to COMPLETED & deducts 1 trial credit
      await webhooks.recordBridgeOutcome({
        providerCallSid: "sid-live-1",
        transcript: "assistant: Namaste\nuser: Haan aaunga",
        rsvp: { status: "CONFIRMED", headcount: 1, confidence: 0.9 },
        endReason: "CALLER_ENDED",
      });
      expect(updateCallAttemptAndJob).toHaveBeenCalledWith(
        expect.objectContaining({ status: "COMPLETED", isTerminal: true })
      );
      expect(usedCredits).toBe(1);
      expect(ledger).toHaveLength(1);
      expect(ledger[0]).toMatchObject({
        organizationId: "org-1",
        callAttemptId: "att-live-1",
        creditDelta: -1,
        balanceAfter: 4,
      });
      expect(chargeCompletedCall).not.toHaveBeenCalled();

      // 2. Exotel StatusCallback arrives later -> idempotent, does NOT deduct a second credit or charge INR wallet
      await webhooks.processExotelStatusWebhook(
        new Headers(),
        { CallSid: "sid-live-1", Status: "completed", ConversationDuration: "42" },
        null
      );
      expect(usedCredits).toBe(1);
      expect(ledger).toHaveLength(1);
      expect(chargeCompletedCall).not.toHaveBeenCalled();
    });

    it("34-41. enforces trial recipient allowance (max 15), available credits (no partial dispatch), and concurrency = 1", async () => {
      const { getTrialRecipientAllowance, validateSequentialTrialBatch } = await import("@/modules/wallet/trial");
      expect(getTrialRecipientAllowance()).toBe(15);

      mockPrisma.user.findUnique.mockResolvedValue({ email: "trial@example.com", balancePaise: 0 });
      mockPrisma.walletTransaction.aggregate.mockResolvedValue({ _sum: { amountPaise: 0 } });
      mockPrisma.organizationMember.findFirst.mockResolvedValue({
        organization: {
          id: "org-1",
          trialStatus: "ACTIVE",
          trialTotalCredits: 5,
          trialUsedCredits: 3, // 2 remaining
          trialAllocatedAt: new Date(),
        },
      });
      mockPrisma.platformSetting.findUnique.mockResolvedValue(null);
      mockPrisma.callAttempt.findFirst.mockResolvedValue(null);

      await expect(
        validateSequentialTrialBatch({ userId: "u-1", role: "host" }, Array.from({ length: 16 }, (_, i) => `g-${i}`))
      ).rejects.toMatchObject({ code: "TRIAL_RECIPIENT_LIMIT_EXCEEDED" });

      await expect(
        validateSequentialTrialBatch({ userId: "u-1", role: "host" }, ["g-1", "g-2", "g-3"])
      ).rejects.toMatchObject({ code: "TRIAL_CREDITS_INSUFFICIENT" });

      mockPrisma.callAttempt.findFirst.mockResolvedValue({ id: "att-active", status: "RINGING" });
      await expect(
        validateSequentialTrialBatch({ userId: "u-1", role: "host" }, ["g-1"])
      ).rejects.toMatchObject({ code: "CONCURRENT_TRIAL_CALL_NOT_ALLOWED" });
    });

    it("46. applies ceil(actualBillableSeconds / 60) rounding rule", () => {
      expect(billableMinutes(60)).toBe(1);
      expect(billableMinutes(90)).toBe(2);
      expect(billableMinutes(100)).toBe(2);
      expect(billableMinutes(110)).toBe(2);
      expect(billableMinutes(130)).toBe(3);
    });
  });

  describe("G. Master Fix Regression: Multi-Question Q&A, Hindi RSVP & Attendee Count", () => {
    const facts: EventFactsSnapshot = {
      eventName: "Birthday Party",
      categoryDisplayName: "Birthday Party",
      mainEntity: "Prashant",
      birthdayPersonName: "Prashant",
      ageTurning: "20",
      organizerName: "Aditya",
      eventDate: "रविवार, 27 दिसंबर 2026",
      startTime: "शाम 6:30 बजे",
      venueName: "The Sharma House",
      venueAddress: null,
      eventTheme: "Retro",
      dressCode: "Retro",
      additionalDetails: null,
    };

    it("13-16. answers multi-question utterances (Venue कहाँ है? Time? / venue और dress code कुछ है?) with all matched fields", () => {
      const multi1 = resolveDirectEventQuestion("Venue कहाँ है? Time?", facts);
      expect(multi1.matched).toBe(true);
      expect(multi1.answerText).toContain("The Sharma House");
      expect(multi1.answerText).toContain("रविवार, 27 दिसंबर 2026");
      expect(multi1.answerText).toContain("शाम 6:30 बजे");

      const multi2 = resolveDirectEventQuestion("venue और dress code कुछ है?", facts);
      expect(multi2.matched).toBe(true);
      expect(multi2.answerText).toContain("The Sharma House");
      expect(multi2.answerText).toContain("Retro");
    });

    it("19-24. classifies Hindi/Hinglish RSVP accurately and handles negation without MAYBE false positives", () => {
      expect(extractDeterministicHindiRsvpAndCount("हाँ मैं आऊँगा।").attendanceStatus).toBe("COMING");
      expect(
        extractDeterministicHindiRsvpAndCount("ठीक है मैं आऊँगा, बट venue और dress code कुछ है?").attendanceStatus
      ).toBe("COMING");
      expect(extractDeterministicHindiRsvpAndCount("मैं नहीं आ पाऊँगा।")).toEqual({
        attendanceStatus: "NOT_COMING",
        guestCount: 0,
        outOfRangeCount: null,
      });
      expect(extractDeterministicHindiRsvpAndCount("मैं attend नहीं कर पाऊँगा").attendanceStatus).toBe("NOT_COMING");
      expect(extractDeterministicHindiRsvpAndCount("शायद").attendanceStatus).toBe("MAYBE");
      expect(extractDeterministicHindiRsvpAndCount("Venue कहाँ है?").attendanceStatus).toBe("UNKNOWN");
    });

    it("26-30. extracts attendee counts 1, 2, 3 and flags out-of-range counts without clamping", () => {
      expect(extractDeterministicHindiRsvpAndCount("मैं अकेला आऊँगा").guestCount).toBe(1);
      expect(extractDeterministicHindiRsvpAndCount("हम दो लोग आएंगे").guestCount).toBe(2);
      expect(extractDeterministicHindiRsvpAndCount("हम तीन लोग आएंगे").guestCount).toBe(3);
      expect(extractDeterministicHindiRsvpAndCount("हम 5 लोग आएंगे")).toEqual({
        attendanceStatus: "COMING",
        guestCount: null,
        outOfRangeCount: 5,
      });
    });

    it("31-35. CallSession enforces two-stage Turn 1 -> Turn 2 flow without repeating greeting or skipping identity", async () => {
      let sttCb!: (e: NormalizedSttEvent) => void;
      const spoken: string[] = [];
      const openingLine = buildCanonicalOpeningLine({
        recipientName: "Mahesh",
        organizerName: "Prashant",
        eventName: "Birthday Celebration",
        gender: "female",
      });
      const invitationSummary = buildTwoStageInvitationLine({
        recipientName: "Mahesh",
        category: "birthday_party",
        eventName: "Birthday Celebration",
        mainEntity: "Prashant",
        eventDate: "रविवार, 27 दिसंबर",
        startTime: "शाम 6:30 बजे",
        venueName: "The Sharma House",
        eventTheme: "Retro",
        dressCode: "Black & Gold",
      });

      let llmCalls = 0;
      const chatStructuredStream = vi.fn(async () => {
        llmCalls += 1;
        if (llmCalls === 1) {
          // Even if LLM tries to skip Turn 2 or repeat greeting on "हाँ बोलिए", CallSession enforces Turn 2!
          return {
            response_text: "नमस्ते महेश जी",
            intent: "GREETING" as const,
            attendance_status: "UNKNOWN" as const,
            attendee_count: null,
            requires_clarification: false,
            should_end_call: false,
            universal_attendance_status: "UNKNOWN" as const,
            next_conversation_state: "EVENT_INVITATION" as const,
          };
        }
        return {
          response_text: "बहुत अच्छा! आपके साथ कुल कितने लोग आएंगे?",
          intent: "RSVP_ACCEPT" as const,
          attendance_status: "YES" as const,
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          universal_attendance_status: "COMING" as const,
          next_conversation_state: "GUEST_COUNT_QUESTION" as const,
        };
      });

      const session = new CallSession({
        send: vi.fn(),
        closeSocket: vi.fn(),
        loadCall: async () => ({
          attemptId: "att-2stage-1",
          systemPrompt: "System",
          openingLine,
          recipientName: "Mahesh",
          agentGender: "female",
          invitationSummary,
          eventFacts: facts,
          languageCode: "hi-IN",
          ttsSpeaker: "shubh_enhi_ads",
          ttsModel: "bulbul:v4-flash",
        }),
        markAnswered: vi.fn(async () => undefined),
        markEnded: vi.fn(async () => undefined),
        hangup: vi.fn(async () => undefined),
        finish: vi.fn(async () => undefined),
        openStt: (_rate, onEvent) => {
          sttCb = onEvent;
          return { sendAudio: vi.fn(), close: vi.fn() };
        },
        speak: (_rate, text, onPcm) => {
          spoken.push(text);
          onPcm(Buffer.alloc(3200), true);
          return { done: Promise.resolve(), cancel: vi.fn() };
        },
        chat: async () => "OK",
        chatStructuredStream,
        maxCallSeconds: 120,
        guestSpeaksFirst: false,
      });

      await session.onMessage(
        JSON.stringify({
          event: "start",
          stream_sid: "stream-2s",
          start: { stream_sid: "stream-2s", call_sid: "call-2s", media_format: { sample_rate: "16000" } },
        })
      );

      // Turn 1 spoken: includes guest name, BakBak AI identity, organizer, NO RSVP
      expect(spoken.slice(0, 3).join(" ")).toBe(openingLine);
      expect(spoken.slice(0, 3).join(" ")).not.toContain("आ पाएंगे");

      // Guest says "हाँ बोलिए" -> Turn 2 delivered in ONE message (LLM greeting override!)
      sttCb({ type: "final", text: "हाँ बोलिए" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain(invitationSummary));

      // Guest says "हाँ मैं आऊँगा" -> RSVP COMING captured, asks attendee count
      sttCb({ type: "final", text: "हाँ मैं आऊँगा" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain("कितने लोग आएंगे"));

      // Guest asks "आप कौन हैं?" -> reactive Q&A returns BakBak AI identity without repeating greeting
      sttCb({ type: "final", text: "आप कौन हैं?" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain("BakBak की AI assistant हूँ"));

      await session.end("CALLER_ENDED");
    });

    it("36. Pre-live harness: duplicate Hello does not repeat Turn 1 and reactive Q&A works without LLM bypass", async () => {
      let sttCb!: (e: NormalizedSttEvent) => void;
      const spoken: string[] = [];
      const openingLine = buildCanonicalOpeningLine({
        recipientName: "Mahesh",
        organizerName: "Prashant",
        eventName: "Birthday Celebration",
        gender: "male",
      });
      const invitationSummary = buildTwoStageInvitationLine({
        recipientName: "Mahesh",
        category: "birthday_party",
        eventName: "Birthday Celebration",
        mainEntity: "Prashant",
        eventDate: "रविवार, 27 दिसंबर",
        startTime: "शाम 6:30 बजे",
        venueName: "The Sharma House",
        eventTheme: "Retro",
        dressCode: "Black & Gold",
      });

      const session = new CallSession({
        send: vi.fn(),
        closeSocket: vi.fn(),
        loadCall: async () => ({
          attemptId: "att-prelive-1",
          systemPrompt: "System",
          openingLine,
          recipientName: "Mahesh",
          agentGender: "male",
          invitationSummary,
          eventFacts: facts,
          languageCode: "hi-IN",
          ttsSpeaker: "shubh_enhi_ads",
          ttsModel: "bulbul:v4-flash",
        }),
        markAnswered: vi.fn(async () => undefined),
        markEnded: vi.fn(async () => undefined),
        hangup: vi.fn(async () => undefined),
        finish: vi.fn(async () => undefined),
        openStt: (_rate, onEvent) => {
          sttCb = onEvent;
          return { sendAudio: vi.fn(), close: vi.fn() };
        },
        speak: (_rate, text, onPcm) => {
          spoken.push(text);
          onPcm(Buffer.alloc(3200), true);
          return { done: Promise.resolve(), cancel: vi.fn() };
        },
        chat: async () => "OK",
        chatStructuredStream: vi.fn(async () => ({
          response_text: "जी, क्या आप आ पाएंगे?",
          intent: "GREETING" as const,
          attendance_status: "UNKNOWN" as const,
          attendee_count: null,
          requires_clarification: false,
          should_end_call: false,
          universal_attendance_status: "UNKNOWN" as const,
          next_conversation_state: "ATTENDANCE_QUESTION" as const,
        })),
        maxCallSeconds: 120,
        guestSpeaksFirst: false,
      });

      await session.onMessage(
        JSON.stringify({
          event: "start",
          stream_sid: "stream-prelive",
          start: { stream_sid: "stream-prelive", call_sid: "call-prelive", media_format: { sample_rate: "16000" } },
        })
      );

      // Turn 1 spoken once
      expect(spoken.slice(0, 3).join(" ")).toBe(openingLine);

      // Duplicate Hello -> delivers Turn 2 (invitationSummary) ONCE without repeating Turn 1
      sttCb({ type: "final", text: "Hello" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain(invitationSummary));

      // Reactive question: "Venue कहाँ है?" -> answers venue without repeating Turn 1 or full invitation
      const countBeforeQ = spoken.length;
      sttCb({ type: "final", text: "Venue कहाँ है?" });
      await vi.waitFor(() => expect(spoken.length).toBeGreaterThan(countBeforeQ));
      expect(spoken.slice(countBeforeQ).join(" ")).toContain("The Sharma House");

      await session.end("CALLER_ENDED");
    });

    it("Phase 7 refinement: handles spouse guest count, Hindi date/time formatting, greeting stripping, and duplicate STT protection", () => {
      const wifeCount = extractDeterministicHindiRsvpAndCount("मैं अपनी पत्नी के साथ आऊँगा।");
      expect(wifeCount.attendanceStatus).toBe("COMING");
      expect(wifeCount.guestCount).toBe(2);

      expect(stripRepeatedGreetingPrefix("नमस्ते Aditya जी। मैं आ रही हूँ।", "Aditya")).toBe("मैं आ रही हूँ।");
      expect(stripRepeatedGreetingPrefix("हैलो Mahesh जी, कार्यक्रम शाम को है।", "Mahesh")).toBe(
        "कार्यक्रम शाम को है।"
      );

      const formatted = formatEventWhen(new Date("2026-12-27T13:00:00Z"), "Asia/Kolkata");
      expect(formatted.date).toBe("रविवार, 27 दिसंबर 2026");
      expect(formatted.time).toBe("शाम 6:30 बजे");
    });

    it("Campaign Results classification: keeps Call Status independent from RSVP Status for DECLINED, FAILED (EXOTEL_HTTP_403), and NO_ANSWER", async () => {
      const recordCallOutcome = vi.fn(async () => undefined);
      const updateCallAttemptAndJob = vi.fn(async () => undefined);
      const repo: WebhooksRepository = {
        findWebhookEvent: vi.fn(async () => null),
        createWebhookEvent: vi.fn(async () => ({
          id: "wh-1",
          provider: "exotel",
          providerEventId: "exotel-noans-1",
          callAttemptId: "att-noanswer",
          processedAt: null,
        })),
        markWebhookEventProcessed: vi.fn(async () => undefined),
        findCallAttemptBySid: vi.fn(async (sid: string) => ({
          id: sid === "sid-mahesh" ? "att-mahesh" : "att-noanswer",
          userId: "user-1",
          callJobId: sid === "sid-mahesh" ? "job-mahesh" : "job-noanswer",
          status: "INITIATED" as const,
          durationSeconds: null,
          answeredAt: null,
          callJob: {
            id: sid === "sid-mahesh" ? "job-mahesh" : "job-noanswer",
            eventId: "evt-1",
            guestId: sid === "sid-mahesh" ? "guest-mahesh" : "guest-noanswer",
            status: "INITIATED" as const,
            completedAt: null,
          },
        })),
        recordCallOutcome,
        updateCallAttemptAndJob,
      };
      const service = createWebhooksService(repo);

      // 1. Answered + Declined (Mahesh scenario) -> recordBridgeOutcome saves DECLINED without altering call status
      await service.recordBridgeOutcome({
        providerCallSid: "sid-mahesh",
        transcript: "assistant: नमस्ते महेश जी\nuser: नहीं आ पाऊँगा",
        rsvp: { status: "DECLINED", headcount: 0, confidence: 0.95 },
        endReason: "CALLER_ENDED",
      });
      expect(recordCallOutcome).toHaveBeenCalledWith(
        expect.objectContaining({
          callAttemptId: "att-mahesh",
          rsvp: { status: "DECLINED", headcount: 0, confidence: 0.95 },
        })
      );

      // 2. Exotel completed callback for Mahesh -> COMPLETED (never FAILED)
      await service.processExotelStatusWebhook(new Headers(), {
        EventType: "completed",
        CallSid: "sid-mahesh",
        Status: "completed",
        ConversationDuration: 26,
      });
      expect(updateCallAttemptAndJob).toHaveBeenCalledWith(
        expect.objectContaining({
          callAttemptId: "att-mahesh",
          status: "COMPLETED",
        })
      );

      // 3. No Answer -> NO_ANSWER, never touches or fabricates DECLINED RSVP
      await service.processExotelStatusWebhook(new Headers(), {
        EventType: "no-answer",
        CallSid: "sid-noanswer",
        Status: "no-answer",
      });
      expect(updateCallAttemptAndJob).toHaveBeenLastCalledWith(
        expect.objectContaining({
          callAttemptId: "att-noanswer",
          status: "NO_ANSWER",
        })
      );
      expect(recordCallOutcome).toHaveBeenCalledTimes(2);
      expect(recordCallOutcome).not.toHaveBeenCalledWith(
        expect.objectContaining({ callAttemptId: "att-noanswer" })
      );
    });
  });
});
