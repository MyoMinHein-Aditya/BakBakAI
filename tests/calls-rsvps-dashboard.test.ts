import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import { resetAuthProvider, type AuthActor } from "@/modules/auth";
import {
  createCallsService,
  DEMO_MAX_CONCURRENT_CALLS,
  type CallsRepository,
} from "@/modules/calls";
import { createReportsService, type ReportsRepository } from "@/modules/reports";
import { createRsvpsService, type RsvpRecord, type RsvpsRepository } from "@/modules/rsvps";
import { createDemoTelephonyAdapter, type TelephonyAdapter } from "@/modules/telephony";
import {
  createWebhooksService,
  type WebhookCallAttemptRecord,
  type WebhookEventRecord,
  type WebhooksRepository,
} from "@/modules/webhooks";
import { GET as getCallsRoute } from "@/app/api/v1/calls/route";
import { GET as getDashboardSummaryRoute } from "@/app/api/v1/dashboard/summary/route";
import { GET as getRsvpsRoute } from "@/app/api/v1/rsvps/route";

const ACTOR_A: AuthActor = { userId: "user_a", role: "host" };
const ACTOR_B: AuthActor = { userId: "user_b", role: "host" };

function createInMemoryCallsRepo(guestCount = 6): {
  repo: CallsRepository;
  rsvps: Map<string, { status: string; source: string; latestCallAttemptId: string }>;
  attempts: Array<{ id: string; callJobId: string; attemptNo: number; status: string }>;
  jobs: Map<string, { id: string; status: string; attemptCount: number }>;
} {
  const guests = Array.from({ length: guestCount }, (_, i) => ({
    id: `guest_${i + 1}`,
    userId: ACTOR_A.userId,
    eventId: "evt_1",
    name: `Guest ${i + 1}`,
    // guest_1 triggers transient failure on attempt 1, guest_2 triggers BUSY
    phoneE164:
      i === 0 ? "+919999990001" : i === 1 ? "+919999990002" : `+91999999001${i}`,
    preferredLanguage: "hi-IN",
  }));

  const jobs = new Map<
    string,
    {
      id: string;
      userId: string;
      eventId: string;
      campaignId: string;
      guestId: string;
      idempotencyKey: string;
      status: "QUEUED" | "INITIATED" | "COMPLETED" | "FAILED" | "BUSY" | "NO_ANSWER";
      attemptCount: number;
      maxAttempts: number;
      lastErrorCode: string | null;
      lastErrorMessage: string | null;
      completedAt: Date | null;
    }
  >();
  const attempts: Array<{
    id: string;
    callJobId: string;
    attemptNo: number;
    status: string;
    providerCallSid: string | null;
  }> = [];
  const transcripts: Array<{ callAttemptId: string; rawText: string }> = [];
  const rsvps = new Map<
    string,
    { status: string; source: string; latestCallAttemptId: string }
  >();

  let jobSeq = 0;
  let attemptSeq = 0;

  const repo: CallsRepository = {
    async findCampaignById(campaignId) {
      if (campaignId !== "cmp_1") return null;
      return {
        id: "cmp_1",
        userId: ACTOR_A.userId,
        eventId: "evt_1",
        name: "Sangeet Invite",
        status: "DRAFT",
        scriptTemplate: "Namaste {{name}}",
        languageCode: "hi-IN",
        metadata: null,
        startedAt: null,
        voiceProfile: null,
        event: {
          id: "evt_1",
          title: "Sangeet",
          startsAt: new Date("2027-01-10T18:00:00.000Z"),
          venue: "Hall 2",
          timezone: "Asia/Kolkata",
          deletedAt: null,
          scriptTemplate: "Namaste",
          languageCode: "hi-IN",
          user: { name: "Asha" },
        },
      };
    },
    async saveCampaignMetadata() {},
    async findEligibleGuests({ limit }) {
      return guests.slice(0, limit);
    },
    async findOrCreateCallJob(data) {
      const existing = Array.from(jobs.values()).find(
        (j) => j.campaignId === data.campaignId && j.guestId === data.guestId
      );
      if (existing) {
        return { job: existing, created: false };
      }
      jobSeq += 1;
      const created = {
        id: `job_${jobSeq}`,
        userId: data.userId,
        eventId: data.eventId,
        campaignId: data.campaignId,
        guestId: data.guestId,
        idempotencyKey: data.idempotencyKey,
        status: "QUEUED" as const,
        attemptCount: 0,
        maxAttempts: data.maxAttempts,
        lastErrorCode: null,
        lastErrorMessage: null,
        completedAt: null,
      };
      jobs.set(created.id, created);
      return { job: created, created: true };
    },
    async markCampaignActive(campaignId, startedAt) {
      return {
        id: campaignId,
        eventId: "evt_1",
        name: "Sangeet Invite",
        status: "ACTIVE",
        startedAt,
      };
    },
    async createAttempt(data) {
      attemptSeq += 1;
      const attempt = {
        id: `att_${attemptSeq}`,
        callJobId: data.callJobId,
        attemptNo: data.attemptNo,
        status: "INITIATED",
        providerCallSid: null,
      };
      attempts.push(attempt);
      return { id: attempt.id };
    },
    async completeAttempt(attemptId, data) {
      const att = attempts.find((a) => a.id === attemptId);
      if (att) {
        att.status = data.status;
        att.providerCallSid = data.providerCallSid;
      }
    },
    async createTranscript(data) {
      transcripts.push({ callAttemptId: data.callAttemptId, rawText: data.rawText });
    },
    async ensurePendingRsvp(data) {
      const existing = rsvps.get(data.guestId);
      if (existing) {
        existing.latestCallAttemptId = data.callAttemptId;
        return;
      }
      rsvps.set(data.guestId, {
        status: "PENDING",
        source: "SYSTEM_DEFAULT",
        latestCallAttemptId: data.callAttemptId,
      });
    },
    async updateCallJob(callJobId, data) {
      const job = jobs.get(callJobId);
      if (job) {
        job.status = data.status;
        job.attemptCount = data.attemptCount;
        if (data.lastErrorCode !== undefined) job.lastErrorCode = data.lastErrorCode;
        if (data.lastErrorMessage !== undefined) job.lastErrorMessage = data.lastErrorMessage;
        if (data.completedAt !== undefined) job.completedAt = data.completedAt;
      }
    },
    async listCallJobs(userId, query) {
      const all = Array.from(jobs.values())
        .filter((j) => j.userId === userId)
        .filter((j) => (!query.campaignId ? true : j.campaignId === query.campaignId))
        .filter((j) => (!query.status ? true : j.status === query.status));
      const start = (query.page - 1) * query.limit;
      const items = all.slice(start, start + query.limit).map((j) => ({
        ...j,
        createdAt: new Date(),
        updatedAt: new Date(),
        guest: {
          id: j.guestId,
          name: "Guest",
          phoneE164: "+919999990010",
          rsvp: null,
        },
        campaign: { id: j.campaignId, name: "Sangeet Invite" },
        event: { id: j.eventId, title: "Wedding" },
        attempts: [],
      }));
      return { items, total: all.length };
    },
    async findCallJobById(callId) {
      const j = jobs.get(callId);
      if (!j) return null;
      return {
        ...j,
        createdAt: new Date(),
        updatedAt: new Date(),
        guest: {
          id: j.guestId,
          name: "Guest",
          phoneE164: "+919999990010",
          rsvp: null,
        },
        campaign: { id: j.campaignId, name: "Sangeet Invite" },
        event: { id: j.eventId, title: "Wedding" },
        attempts: [],
      };
    },
  };

  return { repo, rsvps, attempts, jobs };
}

describe("Calls, Webhooks, RSVPs & Dashboard Summary", () => {
  afterEach(() => {
    resetAuthProvider();
    delete process.env.EXOTEL_WEBHOOK_SECRET;
    vi.restoreAllMocks();
  });

  it("bounds demo calling to max 5 guests, <=2 concurrent, <=1 retry, and never auto-confirms RSVPs", async () => {
    const { repo, rsvps, attempts, jobs } = createInMemoryCallsRepo(8);
    const baseAdapter = createDemoTelephonyAdapter({ delayMs: 5 });

    let activeCalls = 0;
    let maxObservedConcurrency = 0;
    const trackedAdapter: TelephonyAdapter = {
      provider: baseAdapter.provider,
      mode: baseAdapter.mode,
      async initiateCall(input) {
        activeCalls += 1;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, activeCalls);
        try {
          return await baseAdapter.initiateCall(input);
        } finally {
          activeCalls -= 1;
        }
      },
    };

    const service = createCallsService({
      repository: repo,
      telephonyAdapter: trackedAdapter,
      enqueueFn: async () => "db-fallback",
    });

    const result = await service.startDemoCampaign(ACTOR_A, "cmp_1", { maxDemoGuests: 5 });

    expect(result.mode).toBe("DEMO_SIMULATION");
    expect(result.queueBackend).toBe("db-fallback");
    expect(result.jobsCreated).toBe(5); // capped at 5 even though 8 guests exist
    expect(result.jobsExecuted).toBe(5);
    expect(maxObservedConcurrency).toBeLessThanOrEqual(DEMO_MAX_CONCURRENT_CALLS);

    // Guest 1 (+919999990001) failed attempt 1 and succeeded on retry attempt 2
    const job1 = jobs.get("job_1");
    expect(job1?.status).toBe("COMPLETED");
    expect(job1?.attemptCount).toBe(2);

    // Guest 2 (+919999990002) exhausted 1 retry and ended BUSY
    const job2 = jobs.get("job_2");
    expect(job2?.status).toBe("BUSY");
    expect(job2?.attemptCount).toBe(2);

    // No RSVP was auto-marked CONFIRMED
    expect(rsvps.size).toBe(5);
    for (const rsvp of rsvps.values()) {
      expect(rsvp.status).toBe("PENDING");
      expect(rsvp.source).toBe("SYSTEM_DEFAULT");
    }

    expect(attempts.length).toBeGreaterThanOrEqual(7);
  });

  it("enforces campaign and call ownership on start and getCallById", async () => {
    const { repo } = createInMemoryCallsRepo(2);
    const service = createCallsService({
      repository: repo,
      telephonyAdapter: createDemoTelephonyAdapter({ delayMs: 0 }),
      enqueueFn: async () => "db-fallback",
    });

    await expect(service.startDemoCampaign(ACTOR_B, "cmp_1")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(service.startDemoCampaign(ACTOR_A, "cmp_missing")).rejects.toBeInstanceOf(
      NotFoundError
    );

    await service.startDemoCampaign(ACTOR_A, "cmp_1");
    await expect(service.getCallById(ACTOR_B, "job_1")).rejects.toBeInstanceOf(ForbiddenError);
    const owned = await service.getCallById(ACTOR_A, "job_1");
    expect(owned.id).toBe("job_1");
  });

  it("verifies EXOTEL_WEBHOOK_SECRET, deduplicates events, and applies monotonic status updates", async () => {
    process.env.EXOTEL_WEBHOOK_SECRET = "super-secret-token";

    const webhookEvents = new Map<string, WebhookEventRecord>();
    const attemptState: WebhookCallAttemptRecord = {
      id: "att_1",
      userId: ACTOR_A.userId,
      callJobId: "job_1",
      status: "INITIATED",
      durationSeconds: null,
      callJob: {
        id: "job_1",
        eventId: "evt_1",
        guestId: "gst_1",
        status: "INITIATED",
        completedAt: null,
      },
    };

    const repo: WebhooksRepository = {
      async recordCallOutcome() {},
      async findWebhookEvent(provider, providerEventId) {
        return webhookEvents.get(`${provider}:${providerEventId}`) ?? null;
      },
      async createWebhookEvent(data) {
        const rec: WebhookEventRecord = {
          id: `wh_${webhookEvents.size + 1}`,
          provider: data.provider,
          providerEventId: data.providerEventId,
          callAttemptId: null,
          processedAt: null,
        };
        webhookEvents.set(`${data.provider}:${data.providerEventId}`, rec);
        return rec;
      },
      async markWebhookEventProcessed(webhookEventId, data) {
        for (const rec of webhookEvents.values()) {
          if (rec.id === webhookEventId) {
            rec.callAttemptId = data.callAttemptId;
            rec.processedAt = data.processedAt;
          }
        }
      },
      async findCallAttemptBySid(sid) {
        return sid === "exo_sid_1" ? attemptState : null;
      },
      async updateCallAttemptAndJob(data) {
        if (data.updateAttempt) {
          attemptState.status = data.status;
          if (data.durationSeconds !== null) {
            attemptState.durationSeconds = data.durationSeconds;
          }
        }
        if (data.updateJob) {
          attemptState.callJob.status = data.status;
          if (data.isTerminal) {
            attemptState.callJob.completedAt = new Date();
          }
        }
      },
    };

    const charged: number[] = [];
    // Exotel calls are billed like Bolna calls now, so the test supplies a fake wallet.
    const service = createWebhooksService(repo, {
      async chargeCompletedCall(input) {
        charged.push(input.durationSeconds);
        return undefined as never;
      },
    });

    // Invalid secret rejected
    await expect(
      service.processExotelStatusWebhook(new Headers(), {
        CallSid: "exo_sid_1",
        Status: "completed",
      })
    ).rejects.toBeInstanceOf(UnauthorizedError);

    const validHeaders = new Headers({ "x-exotel-webhook-secret": "super-secret-token" });

    // Valid COMPLETED event updates attempt & job
    const first = await service.processExotelStatusWebhook(validHeaders, {
      EventId: "ev_1",
      CallSid: "exo_sid_1",
      Status: "completed",
      Duration: 24,
    });
    expect(first.duplicate).toBe(false);
    expect(first.resultingStatus).toBe("COMPLETED");
    expect(attemptState.status).toBe("COMPLETED");
    expect(attemptState.callJob.status).toBe("COMPLETED");

    // Duplicate EventId is idempotent
    const dup = await service.processExotelStatusWebhook(validHeaders, {
      EventId: "ev_1",
      CallSid: "exo_sid_1",
      Status: "completed",
    });
    expect(dup.duplicate).toBe(true);

    // Out-of-order RINGING event after COMPLETED is ignored monotonically
    const outOfOrder = await service.processExotelStatusWebhook(validHeaders, {
      EventId: "ev_2",
      CallSid: "exo_sid_1",
      Status: "ringing",
    });
    expect(outOfOrder.duplicate).toBe(false);
    expect(outOfOrder.ignoredOutOfOrder).toBe(true);
    expect(attemptState.status).toBe("COMPLETED");
    expect(attemptState.callJob.status).toBe("COMPLETED");
  });

  it("updates RSVP manually with HOST_MANUAL, reviewer metadata, and AuditLog", async () => {
    const auditEntries: Array<{ action: string; entityId: string; actorUserId: string }> = [];
    const rsvpStore = new Map<string, RsvpRecord>([
      [
        "rsvp_1",
        {
          id: "rsvp_1",
          userId: ACTOR_A.userId,
          eventId: "evt_1",
          guestId: "guest_1",
          latestCallAttemptId: "att_1",
          status: "UNCLEAR",
          source: "SYSTEM_DEFAULT",
          needsManualReview: true,
          headcount: null,
          notes: null,
          respondedAt: null,
          reviewedByUserId: null,
          reviewedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    ]);

    const repo: RsvpsRepository = {
      async listRsvps(userId, query) {
        const items = Array.from(rsvpStore.values()).filter(
          (r) =>
            r.userId === userId &&
            (!query.status || r.status === query.status) &&
            (query.needsManualReview === undefined ||
              r.needsManualReview === query.needsManualReview)
        );
        return { items, total: items.length };
      },
      async findRsvpById(rsvpId) {
        return rsvpStore.get(rsvpId) ?? null;
      },
      async updateRsvpWithAudit(params) {
        const existing = rsvpStore.get(params.rsvpId)!;
        const updated: RsvpRecord = {
          ...existing,
          status: params.newStatus,
          source: "HOST_MANUAL",
          needsManualReview: false,
          reviewedByUserId: params.actorUserId,
          reviewedAt: params.reviewedAt,
          respondedAt: params.respondedAt,
          headcount: params.headcount ?? existing.headcount,
          notes: params.notes ?? existing.notes,
        };
        rsvpStore.set(params.rsvpId, updated);
        auditEntries.push({
          action: "RSVP_MANUAL_UPDATE",
          entityId: params.rsvpId,
          actorUserId: params.actorUserId,
        });
        return updated;
      },
    };

    const service = createRsvpsService(repo);

    await expect(
      service.updateRsvp(ACTOR_B, "rsvp_1", { status: "CONFIRMED" })
    ).rejects.toBeInstanceOf(ForbiddenError);

    const updated = await service.updateRsvp(ACTOR_A, "rsvp_1", {
      status: "CONFIRMED",
      partySize: 3,
      notes: "Confirmed with family",
    });

    expect(updated.status).toBe("CONFIRMED");
    expect(updated.source).toBe("HOST_MANUAL");
    expect(updated.needsManualReview).toBe(false);
    expect(updated.headcount).toBe(3);
    expect(updated.reviewedByUserId).toBe(ACTOR_A.userId);
    expect(updated.reviewedAt).toBeInstanceOf(Date);
    expect(auditEntries).toEqual([
      {
        action: "RSVP_MANUAL_UPDATE",
        entityId: "rsvp_1",
        actorUserId: ACTOR_A.userId,
      },
    ]);
  });

  it("returns scoped dashboard summary counts", async () => {
    const repo: ReportsRepository = {
      async getDashboardSummary(userId) {
        expect(userId).toBe(ACTOR_A.userId);
        return {
          totalEvents: 2,
          totalGuests: 15,
          totalCampaigns: 1,
          totalCalls: 5,
          completedCalls: 4,
          failedCalls: 1,
          confirmedRsvps: 3,
          declinedRsvps: 1,
          pendingRsvps: 11,
        };
      },
    };

    const service = createReportsService(repo);
    const summary = await service.getDashboardSummary(ACTOR_A);

    expect(summary).toEqual({
      totalEvents: 2,
      totalGuests: 15,
      totalCampaigns: 1,
      totalCalls: 5,
      completedCalls: 4,
      failedCalls: 1,
      confirmedRsvps: 3,
      declinedRsvps: 1,
      pendingRsvps: 11,
    });
  });

  it("rejects unauthenticated requests on protected API routes with 401", async () => {
    resetAuthProvider();

    const callsRes = await getCallsRoute(
      new NextRequest("http://localhost:3000/api/v1/calls"),
      { params: Promise.resolve({}) }
    );
    const rsvpsRes = await getRsvpsRoute(
      new NextRequest("http://localhost:3000/api/v1/rsvps"),
      { params: Promise.resolve({}) }
    );
    const summaryRes = await getDashboardSummaryRoute(
      new NextRequest("http://localhost:3000/api/v1/dashboard/summary"),
      { params: Promise.resolve({}) }
    );

    expect(callsRes.status).toBe(401);
    expect(rsvpsRes.status).toBe(401);
    expect(summaryRes.status).toBe(401);
  });
});
