import { afterEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { createEventService, type EventRepository } from "@/modules/events";
import {
  createVoiceService,
  isSpeakerAvailableForProvider,
  type VoiceProfileRecord,
  type VoiceProfileRepository,
} from "@/modules/voices";

const actor: AuthActor = {
  userId: "user-1",
  role: "host",
};

function makeVoice(id: string, speakerId: string): VoiceProfileRecord {
  const now = new Date("2026-12-25T00:00:00Z");
  return {
    id,
    userId: actor.userId,
    type: "CUSTOM",
    name: speakerId,
    provider: "sarvam",
    speakerId,
    languageCode: "hi-IN",
    gender: null,
    sampleAudioKey: null,
    isPreset: false,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

function makeMockVoiceRepo(voices: VoiceProfileRecord[]): VoiceProfileRepository {
  return {
    async listAccessible() {
      return { items: voices, total: voices.length };
    },
    async findById(id) {
      return voices.find((v) => v.id === id) ?? null;
    },
    async create(userId, data) {
      return makeVoice("voice-new", data.speakerId);
    },
    async updateById(id, data) {
      const existing = voices.find((v) => v.id === id)!;
      return { ...existing, ...data };
    },
    async softDeleteById() {},
  };
}

function makeMockEventRepo(speakerByVoiceId: Record<string, string>): EventRepository {
  const now = new Date("2026-12-26T18:00:00Z");
  const baseEvent = {
    id: "evt-1",
    userId: actor.userId,
    title: "Test Event",
    eventType: null,
    description: null,
    venue: "Mumbai",
    venueAddress: null,
    startsAt: now,
    endsAt: null,
    timezone: "Asia/Kolkata",
    languageCode: "hi-IN",
    scriptTemplate: null,
    status: "DRAFT" as const,
    defaultVoiceProfileId: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  return {
    async create(_userId, input) {
      return { ...baseEvent, ...input };
    },
    async findById() {
      return baseEvent;
    },
    async findByIdWithCounts() {
      return baseEvent;
    },
    async listByUser() {
      return { items: [baseEvent], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } };
    },
    async updateById(_id, input) {
      return { ...baseEvent, ...input };
    },
    async softDeleteById() {
      return baseEvent;
    },
    async isVoiceProfileAccessible(_userId, voiceId) {
      return Boolean(speakerByVoiceId[voiceId]);
    },
    async findAccessibleVoiceSpeaker(_userId, voiceId) {
      return speakerByVoiceId[voiceId] ?? null;
    },
  };
}

describe("provider-aware voice availability", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("marks only the 5 Bolna-verified speakers available when VOICE_PROVIDER=bolna", () => {
    for (const speaker of ["priya", "amit", "ritu", "rahul", "kavya"]) {
      expect(isSpeakerAvailableForProvider(speaker, "bolna")).toEqual({
        available: true,
        unavailableReason: null,
      });
    }

    for (const unsupported of ["aditya", "shubh", "neha"]) {
      const result = isSpeakerAvailableForProvider(unsupported, "bolna");
      expect(result.available).toBe(false);
      expect(result.unavailableReason).toBeTruthy();
      expect(result.unavailableReason).toContain("Bolna");
    }
  });

  it("marks aditya and all Sarvam speakers available for exotel and demo", () => {
    for (const provider of ["exotel", "demo"] as const) {
      for (const speaker of ["aditya", "shubh", "neha", "priya", "amit", "ritu", "rahul", "kavya"]) {
        expect(isSpeakerAvailableForProvider(speaker, provider)).toEqual({
          available: true,
          unavailableReason: null,
        });
      }
    }
  });

  it("annotates and sorts available voices before unavailable voices in listVoices", async () => {
    vi.stubEnv("VOICE_PROVIDER", "bolna");
    const service = createVoiceService(
      makeMockVoiceRepo([
        makeVoice("v-aditya", "aditya"),
        makeVoice("v-priya", "priya"),
        makeVoice("v-shubh", "shubh"),
        makeVoice("v-rahul", "rahul"),
      ])
    );

    const result = await service.listVoices(actor, { page: 1, limit: 20, languageCode: "hi-IN" });
    expect(result.meta.voiceProvider).toBe("bolna");
    expect(result.items.map((v) => v.speakerId)).toEqual(["priya", "rahul", "aditya", "shubh"]);
    expect(result.items.map((v) => v.available)).toEqual([true, true, false, false]);
    expect(result.items[2]?.unavailableReason).toContain("Bolna");

    vi.stubEnv("VOICE_PROVIDER", "exotel");
    const exotelResult = await service.listVoices(actor, { page: 1, limit: 20, languageCode: "hi-IN" });
    expect(exotelResult.meta.voiceProvider).toBe("exotel");
    expect(exotelResult.items.every((v) => v.available === true && v.unavailableReason === null)).toBe(
      true
    );
  });

  it("blocks assigning an unavailable voice to an event when VOICE_PROVIDER=bolna", async () => {
    vi.stubEnv("VOICE_PROVIDER", "bolna");
    const eventService = createEventService(
      makeMockEventRepo({
        "v-aditya": "aditya",
        "v-priya": "priya",
      })
    );

    await expect(
      eventService.createEvent(actor, {
        title: "Corporate Event",
        startsAt: new Date("2026-12-26T18:00:00Z"),
        timezone: "Asia/Kolkata",
        defaultVoiceProfileId: "v-aditya",
      })
    ).rejects.toThrow(ValidationError);

    await expect(
      eventService.updateEvent(actor, "evt-1", {
        defaultVoiceProfileId: "v-aditya",
      })
    ).rejects.toThrow(ValidationError);

    const okEvent = await eventService.updateEvent(actor, "evt-1", {
      defaultVoiceProfileId: "v-priya",
    });
    expect(okEvent.defaultVoiceProfileId).toBe("v-priya");
  });
});
