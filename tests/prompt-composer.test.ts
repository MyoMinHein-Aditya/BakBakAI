import { describe, expect, it } from "vitest";
import {
  composeInvitationPrompt,
  resolveEventDateString,
} from "@/modules/voice-providers/prompt-composer";

describe("Two-Layer Prompt Architecture", () => {
  it("preserves Base System Prompt verbatim and composes Birthday event + guest context", () => {
    const result = composeInvitationPrompt({
      event: {
        eventType: "Birthday Party",
        eventTitle: "Aditya's Birthday Party",
        celebratedPerson: "Aditya",
        hostName: "Sharma Family",
        eventDate: "tomorrow",
        eventTime: "7:00 PM",
        timezone: "Asia/Kolkata",
        venue: "Grand Park Hotel",
        customerScript: "नमस्ते {guest_name} जी! {event_name} में आपका स्वागत है।",
      },
      guest: { guestName: "Mahesh" },
      voiceLabel: "Shubh",
      voiceCategory: "Male",
      now: new Date("2026-12-23T06:00:00Z"),
    });

    // Layer 1 preserved with Global Base System Prompt & Male Gender
    expect(result.baseSystemPrompt).toContain("# GLOBAL BASE SYSTEM PROMPT (GLOBAL_INVITATION_BASE_V1)");
    expect(result.baseSystemPrompt).toContain("agentGender = male");
    expect(result.baseSystemPrompt).toContain("मैं एक AI असिस्टेंट बोल रहा हूँ।");

    // Layer 2 event details
    expect(result.eventPrompt).toContain("Event Type: Birthday Party");
    expect(result.eventPrompt).toContain("Aditya's Birthday Party");
    expect(result.eventPrompt).toContain("Sharma Family");
    expect(result.eventPrompt).toContain("24 December 2026");
    expect(result.eventPrompt).toContain("7:00 PM");
    expect(result.eventPrompt).toContain("Grand Park Hotel");

    // Layer 3 guest resolution without leaking phone number
    expect(result.guestContext).toContain("Guest Name: Mahesh");
    expect(result.guestContext).toContain("नमस्कार Mahesh जी।");
    expect(result.guestContext).not.toMatch(/\+91\d{10}/);

    // Zero unresolved placeholders in final composed prompt
    expect(result.finalPrompt).not.toMatch(/\{\{?\w+\}?\}/);
  });

  it("supports Wedding events without leaking Birthday instructions and switches grammar by voice", () => {
    const result = composeInvitationPrompt({
      event: {
        eventType: "Wedding",
        eventTitle: "Priya & Rohan Wedding",
        hostName: "Patel Family",
        eventDate: "2027-01-15T12:30:00.000Z",
        timezone: "Asia/Kolkata",
        venue: "Royal Palace",
      },
      guest: { guestName: "Sunita" },
      voiceLabel: "Ritu",
      voiceCategory: "Female",
    });

    expect(result.baseSystemPrompt).toContain("agentGender = female");
    expect(result.baseSystemPrompt).toContain("मैं एक AI असिस्टेंट बोल रही हूँ।");
    expect(result.eventPrompt).toContain("Event Type: Wedding");
    expect(result.eventPrompt).toContain("Priya & Rohan Wedding");
    expect(result.eventPrompt.toLowerCase()).not.toContain("birthday");
    expect(result.guestContext).toContain("नमस्कार Sunita जी।");
    expect(result.finalPrompt).not.toMatch(/\{\{?\w+\}?\}/);
  });

  it("resolves relative date 'tomorrow' in Asia/Kolkata timezone", () => {
    const resolved = resolveEventDateString(
      "tomorrow",
      "Asia/Kolkata",
      new Date("2026-12-23T06:00:00Z")
    );
    expect(resolved).toBe("24 December 2026");
  });
});
