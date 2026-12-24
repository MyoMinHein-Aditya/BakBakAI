import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "@/shared/errors/errors";
import {
  createVoiceService,
  type VoiceProfileRecord,
  type VoiceProfileRepository,
} from "@/modules/voices";
import {
  createCampaignService,
  type CampaignEventRef,
  type CampaignRecord,
  type CampaignRepository,
  type CampaignVoiceRef,
} from "@/modules/campaigns";

const ACTOR_A = { userId: "user_a", role: "host" as const };
const ACTOR_B = { userId: "user_b", role: "host" as const };

// ---------------------------------------------------------------------------
// In-memory fake repositories for service + route handler tests
// ---------------------------------------------------------------------------
function createInMemoryVoiceStore() {
  const now = new Date("2026-01-01T00:00:00Z");
  const voices = new Map<string, VoiceProfileRecord>([
    [
      "voice_sys_1",
      {
        id: "voice_sys_1",
        userId: null,
        type: "SYSTEM",
        name: "Ananya (System)",
        provider: "sarvam",
        speakerId: "ananya",
        languageCode: "hi-IN",
        gender: "female",
        sampleAudioKey: "presets/ananya.wav",
        isPreset: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      "voice_b_1",
      {
        id: "voice_b_1",
        userId: ACTOR_B.userId,
        type: "CUSTOM",
        name: "User B Custom Voice",
        provider: "sarvam",
        speakerId: "custom_b1",
        languageCode: "ta-IN",
        gender: null,
        sampleAudioKey: null,
        isPreset: false,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  let seq = 1;
  const repo: VoiceProfileRepository = {
    async listAccessible(actorUserId, query) {
      const all = Array.from(voices.values()).filter((v) => {
        if (!v.isActive) return false;
        if (query.type === "SYSTEM") return v.isPreset || v.userId === null;
        if (query.type === "CUSTOM" || query.type === "CLONED") {
          return !v.isPreset && v.userId === actorUserId;
        }
        return v.isPreset || v.userId === null || v.userId === actorUserId;
      });
      const filtered = all.filter((v) => {
        if (query.languageCode && v.languageCode !== query.languageCode) return false;
        if (query.search && !v.name.toLowerCase().includes(query.search.toLowerCase())) {
          return false;
        }
        return true;
      });
      const start = (query.page - 1) * query.limit;
      return {
        items: filtered.slice(start, start + query.limit),
        total: filtered.length,
      };
    },
    async findById(voiceId) {
      const voice = voices.get(voiceId);
      return voice && voice.isActive ? voice : null;
    },
    async create(userId, data) {
      const id = `voice_custom_${seq++}`;
      const record: VoiceProfileRecord = {
        id,
        userId,
        type: "CUSTOM",
        name: data.name,
        provider: data.provider,
        speakerId: data.speakerId,
        languageCode: data.languageCode,
        gender: data.gender,
        sampleAudioKey: data.sampleAudioKey,
        isPreset: false,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      voices.set(id, record);
      return record;
    },
    async updateById(voiceId, data) {
      const existing = voices.get(voiceId)!;
      const updated: VoiceProfileRecord = {
        ...existing,
        ...data,
        updatedAt: new Date(),
      };
      voices.set(voiceId, updated);
      return updated;
    },
    async softDeleteById(voiceId) {
      const existing = voices.get(voiceId)!;
      voices.set(voiceId, { ...existing, isActive: false, updatedAt: new Date() });
    },
  };

  return { voices, repo };
}

function createInMemoryCampaignStore(voiceStore: ReturnType<typeof createInMemoryVoiceStore>) {
  const events = new Map<string, CampaignEventRef>([
    ["evt_a_1", { id: "evt_a_1", userId: ACTOR_A.userId, status: "ACTIVE", deletedAt: null }],
    ["evt_a_empty", { id: "evt_a_empty", userId: ACTOR_A.userId, status: "DRAFT", deletedAt: null }],
    ["evt_a_archived", { id: "evt_a_archived", userId: ACTOR_A.userId, status: "ARCHIVED", deletedAt: null }],
    ["evt_b_1", { id: "evt_b_1", userId: ACTOR_B.userId, status: "ACTIVE", deletedAt: null }],
  ]);
  const guestCounts = new Map<string, number>([
    ["evt_a_1", 5],
    ["evt_a_empty", 0],
    ["evt_a_archived", 2],
    ["evt_b_1", 3],
  ]);
  const campaigns = new Map<string, CampaignRecord>();
  const callJobs = new Map<string, Array<{ id: string; status: string }>>();

  let seq = 1;
  const repo: CampaignRepository = {
    async findEventById(eventId) {
      return events.get(eventId) ?? null;
    },
    async countEligibleGuests(eventId) {
      return guestCounts.get(eventId) ?? 0;
    },
    async findVoiceById(voiceId): Promise<CampaignVoiceRef | null> {
      const v = await voiceStore.repo.findById(voiceId);
      if (!v) return null;
      return { id: v.id, userId: v.userId, isPreset: v.isPreset, isActive: v.isActive };
    },
    async listByUser(userId, query) {
      const filtered = Array.from(campaigns.values()).filter((c) => {
        if (c.userId !== userId) return false;
        if (query.eventId && c.eventId !== query.eventId) return false;
        if (query.status && c.status !== query.status) return false;
        if (query.search && !c.name.toLowerCase().includes(query.search.toLowerCase())) {
          return false;
        }
        return true;
      });
      const start = (query.page - 1) * query.limit;
      return {
        items: filtered.slice(start, start + query.limit),
        total: filtered.length,
      };
    },
    async findById(campaignId) {
      return campaigns.get(campaignId) ?? null;
    },
    async create(userId, data) {
      const id = `cmp_${seq++}`;
      const record: CampaignRecord = {
        id,
        userId,
        eventId: data.eventId,
        voiceProfileId: data.voiceProfileId,
        name: data.name,
        scriptTemplate: data.scriptTemplate,
        status: data.status,
        scheduledAt: data.scheduledAt,
        startedAt: null,
        completedAt: null,
        maxAttempts: data.maxAttempts,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      campaigns.set(id, record);
      callJobs.set(id, []);
      return record;
    },
    async updateById(campaignId, data) {
      const existing = campaigns.get(campaignId)!;
      const updated: CampaignRecord = {
        ...existing,
        ...data,
        updatedAt: new Date(),
      };
      campaigns.set(campaignId, updated);
      return updated;
    },
    async updateStatusById(campaignId, status) {
      const existing = campaigns.get(campaignId)!;
      const updated: CampaignRecord = {
        ...existing,
        status,
        updatedAt: new Date(),
      };
      campaigns.set(campaignId, updated);
      return updated;
    },
    async cancelCampaignAndQueuedJobs(campaignId) {
      const existing = campaigns.get(campaignId)!;
      const jobs = callJobs.get(campaignId) ?? [];
      let cancelledJobsCount = 0;
      for (const job of jobs) {
        if (job.status === "QUEUED") {
          job.status = "CANCELLED";
          cancelledJobsCount += 1;
        }
      }
      const updated: CampaignRecord = {
        ...existing,
        status: "CANCELLED",
        completedAt: new Date(),
        updatedAt: new Date(),
      };
      campaigns.set(campaignId, updated);
      return { campaign: updated, cancelledJobsCount };
    },
  };

  return { campaigns, callJobs, repo };
}

// ---------------------------------------------------------------------------
// Service-level tests
// ---------------------------------------------------------------------------
describe("VoiceProfile & Campaign Domain Services", () => {
  let voiceStore: ReturnType<typeof createInMemoryVoiceStore>;
  let campaignStore: ReturnType<typeof createInMemoryCampaignStore>;
  let voiceService: ReturnType<typeof createVoiceService>;
  let campaignService: ReturnType<typeof createCampaignService>;

  beforeEach(() => {
    voiceStore = createInMemoryVoiceStore();
    campaignStore = createInMemoryCampaignStore(voiceStore);
    voiceService = createVoiceService(voiceStore.repo);
    campaignService = createCampaignService(campaignStore.repo);
  });

  it("supports VoiceProfile CRUD, SYSTEM+custom listing, and cross-user isolation", async () => {
    // Create custom voice for Actor A
    const created = await voiceService.createVoice(ACTOR_A, {
      name: "Kailash Custom",
      languageCode: "hi-IN",
      speakerId: "kailash_1",
      sampleAudioKey: "voices/kailash.wav",
    });
    expect(created.userId).toBe(ACTOR_A.userId);
    expect(created.isPreset).toBe(false);
    expect(created.type).toBe("CUSTOM");

    // List for Actor A returns SYSTEM + Actor A custom, never Actor B custom
    const listA = await voiceService.listVoices(ACTOR_A, { page: 1, limit: 20 });
    expect(listA.items.map((v) => v.id)).toEqual(
      expect.arrayContaining(["voice_sys_1", created.id])
    );
    expect(listA.items.some((v) => v.id === "voice_b_1")).toBe(false);
    expect(listA.meta.total).toBe(2);

    // Actor A can read SYSTEM voice, cannot read Actor B custom voice
    const sysVoice = await voiceService.getVoiceById(ACTOR_A, "voice_sys_1");
    expect(sysVoice.type).toBe("SYSTEM");
    await expect(voiceService.getVoiceById(ACTOR_A, "voice_b_1")).rejects.toThrow(
      /permission/i
    );

    // Actor A cannot modify or delete SYSTEM voice or Actor B voice
    await expect(
      voiceService.updateVoice(ACTOR_A, "voice_sys_1", { name: "Hacked" })
    ).rejects.toThrow(/System voice/i);
    await expect(voiceService.deleteVoice(ACTOR_A, "voice_sys_1")).rejects.toThrow(
      /System voice/i
    );
    await expect(
      voiceService.updateVoice(ACTOR_A, "voice_b_1", { name: "Hacked" })
    ).rejects.toThrow(/permission/i);

    // Actor A can update & soft-delete own custom voice
    const updated = await voiceService.updateVoice(ACTOR_A, created.id, {
      name: "Kailash Updated",
    });
    expect(updated.name).toBe("Kailash Updated");

    const deleted = await voiceService.deleteVoice(ACTOR_A, created.id);
    expect(deleted).toEqual({ id: created.id, deleted: true });
    await expect(voiceService.getVoiceById(ACTOR_A, created.id)).rejects.toThrow(
      /not found/i
    );
  });

  it("validates Campaign creation (event ownership, voice access, eligible guests, never COMPLETED)", async () => {
    // Missing event -> NotFound
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_missing",
        voiceProfileId: "voice_sys_1",
        name: "Bad Event",
      })
    ).rejects.toThrow(/Event not found/i);

    // Other user's event -> Forbidden
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_b_1",
        voiceProfileId: "voice_sys_1",
        name: "Cross-user Event",
      })
    ).rejects.toThrow(/permission/i);

    // Archived event -> ValidationError
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_a_archived",
        voiceProfileId: "voice_sys_1",
        name: "Archived Event",
      })
    ).rejects.toThrow(/archived/i);

    // Event with 0 eligible guests -> ValidationError
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_a_empty",
        voiceProfileId: "voice_sys_1",
        name: "No Guests",
      })
    ).rejects.toThrow(/eligible guest/i);

    // Missing voice -> NotFound
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_a_1",
        voiceProfileId: "voice_missing",
        name: "Bad Voice",
      })
    ).rejects.toThrow(/Voice profile not found/i);

    // Other user's custom voice -> Forbidden
    await expect(
      campaignService.createCampaign(ACTOR_A, {
        eventId: "evt_a_1",
        voiceProfileId: "voice_b_1",
        name: "Other Voice",
      })
    ).rejects.toThrow(/permission/i);

    // Valid creation without scheduledAt -> DRAFT, never COMPLETED
    const draftCampaign = await campaignService.createCampaign(ACTOR_A, {
      eventId: "evt_a_1",
      voiceProfileId: "voice_sys_1",
      name: "Mehendi RSVP",
    });
    expect(draftCampaign.status).toBe("DRAFT");
    expect(draftCampaign.completedAt).toBeNull();

    // Valid creation with scheduledAt -> SCHEDULED, never COMPLETED
    const scheduledCampaign = await campaignService.createCampaign(ACTOR_A, {
      eventId: "evt_a_1",
      voiceProfileId: "voice_sys_1",
      name: "Sangeet RSVP",
      scheduledAt: new Date("2026-12-25T10:00:00Z"),
    });
    expect(scheduledCampaign.status).toBe("SCHEDULED");
    expect(scheduledCampaign.completedAt).toBeNull();
  });

  it("enforces Campaign PATCH restrictions and lifecycle transitions (ACTIVE <-> PAUSED, CANCELLED)", async () => {
    const campaign = await campaignService.createCampaign(ACTOR_A, {
      eventId: "evt_a_1",
      voiceProfileId: "voice_sys_1",
      name: "Reception Outreach",
    });

    // PATCH allowed in DRAFT
    const patchedDraft = await campaignService.updateCampaign(ACTOR_A, campaign.id, {
      name: "Reception Outreach v2",
    });
    expect(patchedDraft.name).toBe("Reception Outreach v2");

    // Cross-user GET/PATCH/lifecycle forbidden
    await expect(campaignService.getCampaignById(ACTOR_B, campaign.id)).rejects.toThrow(
      /permission/i
    );
    await expect(
      campaignService.updateCampaign(ACTOR_B, campaign.id, { name: "Hijack" })
    ).rejects.toThrow(/permission/i);
    await expect(campaignService.pauseCampaign(ACTOR_B, campaign.id)).rejects.toThrow(
      /permission/i
    );

    // Invalid transitions from DRAFT
    await expect(campaignService.pauseCampaign(ACTOR_A, campaign.id)).rejects.toThrow(
      /must be ACTIVE/i
    );
    await expect(campaignService.resumeCampaign(ACTOR_A, campaign.id)).rejects.toThrow(
      /must be PAUSED/i
    );

    // Simulate campaign entering ACTIVE (as start/route.ts would do)
    await campaignStore.repo.updateStatusById(campaign.id, "ACTIVE");

    // PATCH disallowed in ACTIVE
    await expect(
      campaignService.updateCampaign(ACTOR_A, campaign.id, { name: "While Running" })
    ).rejects.toThrow(/DRAFT or PAUSED/i);

    // Pause ACTIVE -> PAUSED
    const paused = await campaignService.pauseCampaign(ACTOR_A, campaign.id);
    expect(paused.status).toBe("PAUSED");

    // PATCH allowed in PAUSED
    const patchedPaused = await campaignService.updateCampaign(ACTOR_A, campaign.id, {
      maxAttempts: 2,
    });
    expect(patchedPaused.maxAttempts).toBe(2);

    // Resume PAUSED -> ACTIVE
    const resumed = await campaignService.resumeCampaign(ACTOR_A, campaign.id);
    expect(resumed.status).toBe("ACTIVE");

    // Cancel transitions to CANCELLED and cancels QUEUED CallJobs
    campaignStore.callJobs.set(campaign.id, [
      { id: "job_1", status: "QUEUED" },
      { id: "job_2", status: "QUEUED" },
      { id: "job_3", status: "COMPLETED" },
    ]);
    const cancelled = await campaignService.cancelCampaign(ACTOR_A, campaign.id);
    expect(cancelled.campaign.status).toBe("CANCELLED");
    expect(cancelled.cancelledJobsCount).toBe(2);
    expect(campaignStore.callJobs.get(campaign.id)).toEqual([
      { id: "job_1", status: "CANCELLED" },
      { id: "job_2", status: "CANCELLED" },
      { id: "job_3", status: "COMPLETED" },
    ]);

    // Cannot cancel again once CANCELLED
    await expect(campaignService.cancelCampaign(ACTOR_A, campaign.id)).rejects.toThrow(
      /CANCELLED/i
    );
  });
});

// ---------------------------------------------------------------------------
// API Route Handler Contract Tests
// ---------------------------------------------------------------------------
const mockRequireAuth = vi.fn();
vi.mock("@/modules/auth", async () => {
  const actual = await vi.importActual<typeof import("@/modules/auth")>("@/modules/auth");
  return {
    ...actual,
    requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  };
});

const mockPrisma = {
  voiceProfile: {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  event: {
    findFirst: vi.fn(),
  },
  guest: {
    count: vi.fn(),
  },
  campaign: {
    findMany: vi.fn(),
    count: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  callJob: {
    updateMany: vi.fn(),
  },
  $transaction: vi.fn(),
};

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: mockPrisma,
}));

describe("API Routes: /api/v1/voices & /api/v1/campaigns", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated on voices and campaigns routes", async () => {
    mockRequireAuth.mockRejectedValue(new UnauthorizedError());

    const voicesRoute = await import("@/app/api/v1/voices/route");
    const campaignsRoute = await import("@/app/api/v1/campaigns/route");

    const res1 = await voicesRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/voices"),
      { params: Promise.resolve({}) }
    );
    expect(res1.status).toBe(401);

    const res2 = await campaignsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify({ eventId: "evt_1", name: "Test" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(res2.status).toBe(401);
  });

  it("POST /api/v1/voices returns 201 and strips unknown secret fields", async () => {
    mockRequireAuth.mockResolvedValue(ACTOR_A);
    const now = new Date();
    mockPrisma.voiceProfile.create.mockResolvedValue({
      id: "voice_new",
      userId: ACTOR_A.userId,
      name: "Host Voice",
      provider: "sarvam",
      speakerId: "spk_123",
      languageCode: "hi-IN",
      gender: null,
      sampleAudioKey: null,
      isPreset: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const voicesRoute = await import("@/app/api/v1/voices/route");
    const response = await voicesRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/voices", {
        method: "POST",
        body: JSON.stringify({
          name: "Host Voice",
          languageCode: "hi-IN",
          speakerId: "spk_123",
          apiKey: "should-never-be-stored",
        }),
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.id).toBe("voice_new");
    expect(body.data.apiKey).toBeUndefined();
    expect(mockPrisma.voiceProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ apiKey: expect.anything() }),
      })
    );
  });

  it("POST /api/v1/campaigns returns 201 and POST .../pause returns 409 on DRAFT", async () => {
    mockRequireAuth.mockResolvedValue(ACTOR_A);
    const now = new Date();
    mockPrisma.event.findFirst.mockResolvedValue({
      id: "evt_a_1",
      userId: ACTOR_A.userId,
      status: "ACTIVE",
      deletedAt: null,
    });
    mockPrisma.voiceProfile.findFirst.mockResolvedValue({
      id: "voice_sys_1",
      userId: null,
      isPreset: true,
      isActive: true,
    });
    mockPrisma.guest.count.mockResolvedValue(3);
    mockPrisma.campaign.create.mockResolvedValue({
      id: "cmp_1",
      userId: ACTOR_A.userId,
      eventId: "evt_a_1",
      voiceProfileId: "voice_sys_1",
      name: "Diwali Invite",
      scriptTemplate: null,
      status: "DRAFT",
      scheduledAt: null,
      startedAt: null,
      completedAt: null,
      maxAttempts: 3,
      createdAt: now,
      updatedAt: now,
    });

    const campaignsRoute = await import("@/app/api/v1/campaigns/route");
    const createRes = await campaignsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/campaigns", {
        method: "POST",
        body: JSON.stringify({
          eventId: "evt_a_1",
          voiceProfileId: "voice_sys_1",
          name: "Diwali Invite",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(createRes.status).toBe(201);
    const createBody = await createRes.json();
    expect(createBody.data.status).toBe("DRAFT");

    mockPrisma.campaign.findUnique.mockResolvedValue({
      id: "cmp_1",
      userId: ACTOR_A.userId,
      eventId: "evt_a_1",
      voiceProfileId: "voice_sys_1",
      name: "Diwali Invite",
      scriptTemplate: null,
      status: "DRAFT",
      scheduledAt: null,
      startedAt: null,
      completedAt: null,
      maxAttempts: 3,
      createdAt: now,
      updatedAt: now,
    });

    const pauseRoute = await import("@/app/api/v1/campaigns/[campaignId]/pause/route");
    const pauseRes = await pauseRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/campaigns/cmp_1/pause", {
        method: "POST",
      }),
      { params: Promise.resolve({ campaignId: "cmp_1" }) }
    );
    expect(pauseRes.status).toBe(409);
  });
});
