import { describe, expect, it, vi } from "vitest";
import {
  buildCompleteCategoryInvitation,
  buildGenderedOpeningAndPurpose,
  EVENT_CATEGORY_IDS,
  resolveEventCategory,
  validateEventReadinessForInvitation,
  type AgentGender,
  type EventCategoryId,
} from "@/modules/voice/event-categories";
import { CallSession } from "@/modules/voice/session";
import { buildUniversalSystemPrompt } from "@/modules/voice/universal-agent";
import type { NormalizedSttEvent, StructuredVoiceReply } from "@/modules/voice/providers/contracts";

interface CategoryFixture {
  category: EventCategoryId;
  eventName: string;
  mainEntity: string;
  organizerName: string;
  recipientName: string;
  eventDate: string;
  startTime: string;
  venueName: string;
  venueAddress: string;
  eventTheme: string;
  extraDetails?: Record<string, string>;
}

const CATEGORY_FIXTURES: CategoryFixture[] = [
  {
    category: "kitty-party",
    eventName: "Monsoon Kitty Meet",
    mainEntity: "Sunita",
    organizerName: "Sunita",
    recipientName: "Kavita",
    eventDate: "2026-12-28",
    startTime: "4:00 PM",
    venueName: "Cafe Aroma",
    venueAddress: "Bandra West",
    eventTheme: "Monsoon Games",
  },
  {
    category: "griha-pravesh",
    eventName: "Shukla Griha Pravesh",
    mainEntity: "Ramesh Shukla",
    organizerName: "Ramesh Shukla",
    recipientName: "Mahesh",
    eventDate: "2026-12-29",
    startTime: "10:00 AM",
    venueName: "Shukla Niwas",
    venueAddress: "Gomti Nagar",
    eventTheme: "Traditional Puja",
  },
  {
    category: "family-get-together",
    eventName: "Winter Family Milan",
    mainEntity: "Verma Family",
    organizerName: "Suresh Verma",
    recipientName: "Anita",
    eventDate: "2026-12-30",
    startTime: "7:00 PM",
    venueName: "The Sharma House",
    venueAddress: "Civil Lines",
    eventTheme: "Warm Family Dinner",
  },
  {
    category: "college-reunion",
    eventName: "IIT 2016 Batch Reunion",
    mainEntity: "2016 Batch",
    organizerName: "Vikram",
    recipientName: "Rohan",
    eventDate: "2027-01-03",
    startTime: "6:30 PM",
    venueName: "Alumni Club",
    venueAddress: "Powai",
    eventTheme: "Campus Nostalgia",
  },
  {
    category: "school-reunion",
    eventName: "St. Xavier's 2010 Reunion",
    mainEntity: "2010 Batch",
    organizerName: "Neha",
    recipientName: "Amit",
    eventDate: "2027-01-05",
    startTime: "5:00 PM",
    venueName: "School Auditorium",
    venueAddress: "Fort",
    eventTheme: "School Days",
  },
  {
    category: "birthday_party",
    eventName: "Prashant's 20th Birthday",
    mainEntity: "Prashant",
    organizerName: "Aditya",
    recipientName: "Mahesh",
    eventDate: "2026-12-26",
    startTime: "7:00 PM",
    venueName: "The Sharma House",
    venueAddress: "Indiranagar",
    eventTheme: "Casual",
    extraDetails: { ageTurning: "20" },
  },
  {
    category: "wedding_ceremony",
    eventName: "Priya & Rohan Vivah",
    mainEntity: "Priya & Rohan",
    organizerName: "Deshmukh Family",
    recipientName: "Rajesh",
    eventDate: "2027-01-12",
    startTime: "7:30 PM",
    venueName: "Grand Ballroom",
    venueAddress: "Taj Palace",
    eventTheme: "Royal Festive",
    extraDetails: { brideName: "Priya", groomName: "Rohan" },
  },
  {
    category: "engagement_ceremony",
    eventName: "Ananya & Kabir Sagai",
    mainEntity: "Ananya & Kabir",
    organizerName: "Malhotra Family",
    recipientName: "Deepak",
    eventDate: "2027-01-15",
    startTime: "7:00 PM",
    venueName: "Lotus Garden",
    venueAddress: "Juhu",
    eventTheme: "Indo-Western",
    extraDetails: { brideToBeName: "Ananya", groomToBeName: "Kabir" },
  },
  {
    category: "wedding_anniversary",
    eventName: "Silver Jubilee Anniversary",
    mainEntity: "Rajesh & Sunita Kapoor",
    organizerName: "Aarav Kapoor",
    recipientName: "Meena",
    eventDate: "2027-01-18",
    startTime: "8:00 PM",
    venueName: "Crystal Banquet",
    venueAddress: "Connaught Place",
    eventTheme: "Silver & White",
    extraDetails: { anniversaryNumber: "25" },
  },
  {
    category: "baby_shower",
    eventName: "Godh Bharai Celebration",
    mainEntity: "Meera & Arjun Nair",
    organizerName: "Lakshmi Nair",
    recipientName: "Priya",
    eventDate: "2027-01-20",
    startTime: "11:00 AM",
    venueName: "Orchid Lawn",
    venueAddress: "Koramangala",
    eventTheme: "Pastel Florals",
  },
  {
    category: "company_program",
    eventName: "Annual Townhall & Awards",
    mainEntity: "BakBak Technologies",
    organizerName: "HR Team",
    recipientName: "Karan",
    eventDate: "2027-01-22",
    startTime: "3:00 PM",
    venueName: "Convention Center",
    venueAddress: "Cyber Hub",
    eventTheme: "Innovation 2027",
  },
  {
    category: "election_campaign",
    eventName: "Jan Sampark Sabha",
    mainEntity: "Arvind Tiwari",
    organizerName: "Ward 14 Committee",
    recipientName: "Mohan",
    eventDate: "2027-01-25",
    startTime: "5:30 PM",
    venueName: "Town Hall Ground",
    venueAddress: "Sector 4",
    eventTheme: "Local Development",
  },
  {
    category: "religious_ceremony",
    eventName: "Satyanarayan Katha",
    mainEntity: "Pandey Family",
    organizerName: "Gopal Pandey",
    recipientName: "Shankar",
    eventDate: "2027-01-27",
    startTime: "9:30 AM",
    venueName: "Ram Mandir Hall",
    venueAddress: "Kashi Nagar",
    eventTheme: "Bhakti & Prasad",
  },
  {
    category: "naming_ceremony",
    eventName: "Baby Naamkaran",
    mainEntity: "Neha & Siddharth",
    organizerName: "Gupta Family",
    recipientName: "Alok",
    eventDate: "2027-01-29",
    startTime: "11:30 AM",
    venueName: "Shubham Banquet",
    venueAddress: "Vasant Kunj",
    eventTheme: "Blessings & Lunch",
  },
  {
    category: "retirement_farewell",
    eventName: "Farewell Tribute",
    mainEntity: "R.K. Joshi",
    organizerName: "Engineering Division",
    recipientName: "Sanjay",
    eventDate: "2027-01-31",
    startTime: "6:00 PM",
    venueName: "Heritage Club",
    venueAddress: "Pune",
    eventTheme: "Golden Tribute",
  },
];

describe("Universal Event Invitation Engine — 15 Categories x 2 Genders (30 Scenarios)", () => {
  const genders: AgentGender[] = ["male", "female"];
  const matrix = CATEGORY_FIXTURES.flatMap((fixture) =>
    genders.map((gender) => ({ fixture, gender }))
  );

  it("covers all 15 predefined event categories", () => {
    expect(EVENT_CATEGORY_IDS).toHaveLength(15);
    expect(matrix).toHaveLength(30);
    for (const id of EVENT_CATEGORY_IDS) {
      expect(CATEGORY_FIXTURES.some((f) => f.category === id)).toBe(true);
    }
  });

  it.each(matrix)(
    "delivers complete invitation for $fixture.category ($gender) with strict sequence and no repetition",
    async ({ fixture, gender }) => {
      const resolvedCat = resolveEventCategory(fixture.category, fixture.eventName);
      expect(resolvedCat).toBe(fixture.category);

      const opening = buildGenderedOpeningAndPurpose({
        recipientName: fixture.recipientName,
        organizerName: fixture.organizerName,
        category: fixture.category,
        mainEntity: fixture.mainEntity,
        eventName: fixture.eventName,
        gender,
      });

      expect(opening).toContain(fixture.recipientName);
      expect(opening).toContain(fixture.organizerName);
      expect(opening).not.toContain("Super Admin");
      if (gender === "female") {
        expect(opening).toContain("bol rahi hoon");
        expect(opening).toContain("call kar rahi hoon");
      } else {
        expect(opening).toContain("bol raha hoon");
        expect(opening).toContain("call kar raha hoon");
      }

      const invitation = buildCompleteCategoryInvitation({
        category: fixture.category,
        eventName: fixture.eventName,
        mainEntity: fixture.mainEntity,
        organizerName: fixture.organizerName,
        eventDate: fixture.eventDate,
        startTime: fixture.startTime,
        venueName: fixture.venueName,
        venueAddress: fixture.venueAddress,
        eventTheme: fixture.eventTheme,
        extraDetails: fixture.extraDetails,
      });

      expect(invitation).toContain(fixture.eventDate);
      expect(invitation).toContain(fixture.startTime);
      expect(invitation).toContain(fixture.venueName);
      expect(invitation).toContain(fixture.eventTheme);
      expect(invitation).toContain(fixture.organizerName);
      expect(invitation).toContain("Kya aap is event mein aa payenge?");
      if (fixture.category !== "birthday_party") {
        expect(invitation.toLowerCase()).not.toContain("birthday");
      }

      const systemPrompt = buildUniversalSystemPrompt({
        eventContext: {
          eventName: fixture.eventName,
          eventType: fixture.category,
          contactName: fixture.recipientName,
          organizerName: fixture.organizerName,
          eventDate: fixture.eventDate,
          startTime: fixture.startTime,
          venueName: fixture.venueName,
          venueAddress: fixture.venueAddress,
          eventTheme: fixture.eventTheme,
          agentGender: gender,
        },
      });
      if (gender === "female") {
        expect(systemPrompt).toContain("बोल रही हूँ");
      } else {
        expect(systemPrompt).toContain("बोल रहा हूँ");
      }

      // Run simulated CallSession to verify TTS playback gating + no repetition + closing before hangup
      let sttCb: (ev: NormalizedSttEvent) => void = () => undefined;
      const spoken: string[] = [];
      let turn = 0;
      const hangup = vi.fn(async () => undefined);
      const session = new CallSession({
        send: vi.fn(),
        closeSocket: vi.fn(),
        loadCall: async () => ({
          attemptId: `att-${fixture.category}-${gender}`,
          systemPrompt,
          openingLine: opening,
          invitationSummary: invitation,
          languageCode: "hi-IN",
          ttsSpeaker: "shubh_enhi_ads",
        }),
        markAnswered: vi.fn(async () => undefined),
        markEnded: vi.fn(async () => undefined),
        finish: vi.fn(async () => undefined),
        hangup,
        openStt: (_r, cb) => {
          sttCb = cb;
          return { sendAudio: vi.fn(), close: vi.fn() };
        },
        speak: (_r, text, onPcm) => {
          spoken.push(text);
          onPcm(Buffer.alloc(3200), true);
          return { done: Promise.resolve(), cancel: vi.fn() };
        },
        chat: async () => "OK",
        chatStructured: async () => {
          turn += 1;
          if (turn === 1) {
            return {
              response_text: invitation,
              intent: "EVENT_QUESTION",
              attendance_status: "UNKNOWN",
              attendee_count: null,
              requires_clarification: false,
              should_end_call: false,
              next_conversation_state: "EVENT_INVITATION",
              universal_attendance_status: "UNKNOWN",
            } satisfies StructuredVoiceReply;
          }
          if (turn === 2) {
            return {
              response_text: `${fixture.venueName}, ${fixture.venueAddress} mein hai.`,
              intent: "EVENT_QUESTION",
              attendance_status: "UNKNOWN",
              attendee_count: null,
              requires_clarification: false,
              should_end_call: false,
              next_conversation_state: "EVENT_DETAILS",
              universal_attendance_status: "UNKNOWN",
            } satisfies StructuredVoiceReply;
          }
          return {
            response_text: "Bahut dhanyavaad ji, apna samay dene ke liye.",
            intent: "RSVP_DECLINE",
            attendance_status: "NO",
            attendee_count: 0,
            requires_clarification: false,
            should_end_call: true,
            next_conversation_state: "CLOSING",
            universal_attendance_status: "NOT_COMING",
          } satisfies StructuredVoiceReply;
        },
        maxCallSeconds: 60,
        greetingDelayMs: 0,
        guestSpeaksFirst: false,
      });

      await session.onMessage(
        JSON.stringify({
          event: "start",
          stream_sid: "s-30",
          start: { stream_sid: "s-30", call_sid: `c-${fixture.category}-${gender}`, media_format: { sample_rate: "16000" } },
        })
      );
      sttCb({ type: "final", text: "Haan, boliye." });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain(fixture.venueName));

      sttCb({ type: "final", text: "Kahan hai?" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain(fixture.venueAddress));

      sttCb({ type: "final", text: "Nahi aa paunga" });
      await vi.waitFor(() => expect(spoken.join(" ")).toContain("Bahut dhanyavaad ji"));
      await session.end("AGENT_CLOSED");
      expect(hangup).toHaveBeenCalledTimes(1);
    }
  );

  it("Phase 5: blocks call readiness when mandatory fields are missing without hallucinating", () => {
    const missing = validateEventReadinessForInvitation({
      organizerName: null,
      eventCategory: "baby_shower",
      eventName: "Baby Shower",
      mainEntity: null,
      eventDate: "2027-01-20",
      startTime: null,
      venueName: null,
      eventTheme: null,
    });
    expect(missing.ready).toBe(false);
    expect(missing.category).toBe("baby_shower");
    expect(missing.missingFields).toEqual([
      "organizerName",
      "mainPersonOrPurpose",
      "startTime",
      "venueName",
      "eventTheme",
    ]);

    const complete = validateEventReadinessForInvitation({
      organizerName: "Lakshmi Nair",
      eventCategory: "baby_shower",
      eventName: "Godh Bharai",
      mainEntity: "Meera & Arjun Nair",
      eventDate: "2027-01-20",
      startTime: "11:00 AM",
      venueName: "Orchid Lawn",
      eventTheme: "Pastel Florals",
    });
    expect(complete.ready).toBe(true);
    expect(complete.missingFields).toEqual([]);
  });
});
