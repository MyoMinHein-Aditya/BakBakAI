import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import {
  GET as getSequentialRoute,
  POST as startSequentialRoute,
} from "@/app/api/v1/calls/sequential/route";
import { POST as stopSequentialRoute } from "@/app/api/v1/calls/sequential/stop/route";
import { POST as controlSequentialRoute } from "@/app/api/v1/calls/sequential/control/route";

// In-memory state store simulating PostgreSQL Campaign/Guest/CallAttempt rows
type CampaignRow = {
  id: string;
  userId: string;
  eventId: string;
  status: string;
  metadata: Record<string, unknown>;
  completedAt?: Date | null;
};

const dbState = {
  campaigns: new Map<string, CampaignRow>(),
  guests: new Map<string, { id: string; name: string; eventId: string; userId: string; deletedAt: Date | null; isEligible: boolean }>(),
  callAttempts: new Map<string, { callJobId: string; providerCallSid: string | null }>(),
};

vi.mock("@/infrastructure/cache/redis", () => ({
  getRedisConnection: () => ({
    set: vi.fn().mockResolvedValue("OK"),
    del: vi.fn().mockResolvedValue(1),
  }),
  createRedisConnection: vi.fn(),
  pingRedis: vi.fn(),
  closeRedisConnections: vi.fn(),
}));

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: {
    campaign: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const c = dbState.campaigns.get(where.id);
        return c ? { ...c, metadata: structuredClone(c.metadata) } : null;
      }),
      findMany: vi.fn(async ({ where }: { where?: { status?: string } }) => {
        return Array.from(dbState.campaigns.values())
          .filter((c) => !where?.status || c.status === where.status)
          .map((c) => ({ ...c, metadata: structuredClone(c.metadata) }));
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<CampaignRow> }) => {
        const existing = dbState.campaigns.get(where.id);
        if (!existing) throw new Error(`Campaign ${where.id} not found`);
        const updated: CampaignRow = {
          ...existing,
          ...(data.status ? { status: data.status } : {}),
          ...(data.metadata ? { metadata: structuredClone(data.metadata) } : {}),
          ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
        };
        dbState.campaigns.set(where.id, updated);
        return updated;
      }),
    },
    guest: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; eventId: string } }) => {
        const g = dbState.guests.get(where.id);
        if (!g || g.eventId !== where.eventId || g.deletedAt !== null) return null;
        return g;
      }),
    },
    callAttempt: {
      findFirst: vi.fn(async ({ where }: { where: { callJobId: string } }) => {
        return dbState.callAttempts.get(where.callJobId) ?? null;
      }),
    },
  },
}));

import {
  handleSequentialCallTerminal,
  parseSequentialMeta,
  processSequentialDispatchJob,
  processSequentialPollJob,
  recoverActiveSequentialBatches,
  type SequentialJobData,
  type StoredSequentialMetadata,
} from "@/modules/calls/sequential-call.service";
import { WORKER_CONCURRENCY } from "@/workers/index";

function seedBatch(guestCount: number, campaignId = "camp_seq_1") {
  const guestIds: string[] = [];
  for (let i = 1; i <= guestCount; i++) {
    const id = `guest_${i}`;
    guestIds.push(id);
    dbState.guests.set(id, {
      id,
      name: `Guest ${i}`,
      eventId: "evt_1",
      userId: "user_a",
      deletedAt: null,
      isEligible: true,
    });
  }
  const nowIso = new Date().toISOString();
  const meta: StoredSequentialMetadata = {
    mode: "sequential",
    sequentialStatus: "CREATED",
    ownerUserId: "user_a",
    ownerRole: "host",
    guestIds,
    processedGuestIds: [],
    nextIndex: 0,
    currentIndex: 1,
    totalGuests: guestCount,
    processedGuests: 0,
    successfulCalls: 0,
    failedCalls: 0,
    currentGuestId: guestIds[0] ?? null,
    currentGuestName: guestCount > 0 ? "Guest 1" : null,
    nextGuestId: guestIds[1] ?? null,
    nextGuestName: guestCount > 1 ? "Guest 2" : null,
    activeCallJobId: null,
    activeExecutionId: null,
    callStartedAt: null,
    stopRequested: false,
    pauseRequested: false,
    lastError: null,
    startedAt: nowIso,
    completedAt: null,
    lastUpdatedAt: nowIso,
  };
  dbState.campaigns.set(campaignId, {
    id: campaignId,
    userId: "user_a",
    eventId: "evt_1",
    status: "ACTIVE",
    metadata: meta as unknown as Record<string, unknown>,
  });
  return { campaignId, guestIds };
}

describe("Backend-driven sequential calling APIs & auth", () => {
  afterEach(() => {
    resetAuthProvider();
  });

  it("enforces strict worker concurrency = 1 for campaign-dispatch queue", () => {
    expect(WORKER_CONCURRENCY["campaign-dispatch"]).toBe(1);
  });

  it("rejects unauthenticated access to sequential status, start, stop, and control routes", async () => {
    setAuthProvider({ name: "test", authenticateRequest: async () => null });

    expect(
      (
        await getSequentialRoute(
          new NextRequest("http://localhost:3000/api/v1/calls/sequential?eventId=evt_1"),
          { params: Promise.resolve({}) }
        )
      ).status
    ).toBe(401);

    expect(
      (
        await startSequentialRoute(
          new NextRequest("http://localhost:3000/api/v1/calls/sequential", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ eventId: "evt_1" }),
          }),
          { params: Promise.resolve({}) }
        )
      ).status
    ).toBe(401);

    expect(
      (
        await stopSequentialRoute(
          new NextRequest("http://localhost:3000/api/v1/calls/sequential/stop", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ eventId: "evt_1" }),
          }),
          { params: Promise.resolve({}) }
        )
      ).status
    ).toBe(401);

    expect(
      (
        await controlSequentialRoute(
          new NextRequest("http://localhost:3000/api/v1/calls/sequential/control", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ eventId: "evt_1", action: "pause" }),
          }),
          { params: Promise.resolve({}) }
        )
      ).status
    ).toBe(401);
  });

  it("requires eventId query param on GET sequential status", async () => {
    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "user_a", role: "host" }),
    });

    const res = await getSequentialRoute(
      new NextRequest("http://localhost:3000/api/v1/calls/sequential"),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(400);
  });
});

describe("Fully Automated Sequential Outbound Calling Engine (Acceptance)", () => {
  beforeEach(() => {
    dbState.campaigns.clear();
    dbState.guests.clear();
    dbState.callAttempts.clear();
  });

  it("runs a full 200-guest batch strictly one call at a time, handling failures, no-answer, and duplicate webhooks", async () => {
    const { campaignId } = seedBatch(200);
    const queued: Array<{ name: string; data: SequentialJobData; jobId: string }> = [];
    const enqueueJob = async (name: string, data: SequentialJobData, jobId: string) => {
      queued.push({ name, data, jobId });
    };

    let activeCalls = 0;
    let maxConcurrentCalls = 0;
    const dispatchedGuests: string[] = [];

    const initiateCall = async (_actor: unknown, params: { guestId: string }) => {
      activeCalls += 1;
      maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls);
      dispatchedGuests.push(params.guestId);
      const callJobId = `job_${params.guestId}`;
      dbState.callAttempts.set(callJobId, { callJobId, providerCallSid: `exec_${params.guestId}` });

      // Simulate permanent provider failure on guest 50 (e.g. trial verified-number restriction)
      if (params.guestId === "guest_50") {
        activeCalls -= 1;
        return {
          callJobId,
          guestId: params.guestId,
          guestName: "Guest 50",
          status: "FAILED" as const,
          duplicate: false,
          isPermanentError: true,
          errorMessage: "Trial accounts can only make calls to verified phone numbers",
        };
      }

      return {
        callJobId,
        guestId: params.guestId,
        guestName: params.guestId,
        status: "INITIATED" as const,
        duplicate: false,
        isPermanentError: false,
        errorMessage: null,
      };
    };

    // Single manual start -> dispatch first guest
    let res = await processSequentialDispatchJob(campaignId, { enqueueJob, initiateCall });
    expect(res.action).toBe("dispatched_waiting");

    // Attempt a duplicate dispatch while guest 1 is STILL ACTIVE -> must NOT dial guest 2!
    const blockedRes = await processSequentialDispatchJob(campaignId, { enqueueJob, initiateCall });
    expect(blockedRes.action).toBe("waiting_for_active_call");
    expect(dispatchedGuests).toEqual(["guest_1"]);

    // Drive the entire 200-guest queue strictly sequentially
    for (let i = 1; i <= 200; i++) {
      const guestId = `guest_${i}`;
      const callJobId = `job_${guestId}`;

      if (i === 50) {
        // Guest 50 already failed immediately and queued guest 51
        const nextDispatch = queued.filter((j) => j.name === "sequential-dispatch").pop();
        expect(nextDispatch?.data.type).toBe("sequential-dispatch");
        await processSequentialDispatchJob(campaignId, { enqueueJob, initiateCall });
        continue;
      }

      // Simulate no-answer on guest 25, completed on all others
      const terminalStatus = i === 25 ? "NO_ANSWER" : "COMPLETED";
      const term = await handleSequentialCallTerminal(
        { campaignId, callJobId, status: terminalStatus, source: "webhook" },
        { enqueueJob }
      );
      expect(term.advanced).toBe(true);
      activeCalls -= 1;

      // Duplicate webhook for the same callJobId -> MUST be ignored idempotently!
      const dupTerm = await handleSequentialCallTerminal(
        { campaignId, callJobId, status: terminalStatus, source: "webhook" },
        { enqueueJob }
      );
      expect(dupTerm.advanced).toBe(false);
      expect(dupTerm.reason).toBe("already_processed");

      if (i < 200) {
        res = await processSequentialDispatchJob(campaignId, { enqueueJob, initiateCall });
        expect(res.action).toBe(i === 49 ? "immediate_terminal_continued" : "dispatched_waiting");
      }
    }

    const finalCampaign = dbState.campaigns.get(campaignId)!;
    const finalMeta = parseSequentialMeta(finalCampaign.metadata)!;
    expect(maxConcurrentCalls).toBe(1);
    expect(dispatchedGuests.length).toBe(200);
    expect(new Set(dispatchedGuests).size).toBe(200);
    expect(finalCampaign.status).toBe("COMPLETED");
    expect(finalMeta.sequentialStatus).toBe("COMPLETED");
    expect(finalMeta.processedGuests).toBe(200);
    expect(finalMeta.successfulCalls).toBe(198); // 200 - guest_25 (NO_ANSWER) - guest_50 (FAILED)
    expect(finalMeta.failedCalls).toBe(2);
  });

  it("handles delayed webhook via polling fallback and recovers active batches after worker restart", async () => {
    const { campaignId } = seedBatch(2);
    const queued: Array<{ name: string; data: SequentialJobData; jobId: string }> = [];
    const enqueueJob = async (name: string, data: SequentialJobData, jobId: string) => {
      queued.push({ name, data, jobId });
    };

    const initiateCall = async (_actor: unknown, params: { guestId: string }) => {
      const callJobId = `job_${params.guestId}`;
      dbState.callAttempts.set(callJobId, { callJobId, providerCallSid: `exec_${params.guestId}` });
      return {
        callJobId,
        guestId: params.guestId,
        guestName: params.guestId,
        status: "INITIATED" as const,
        duplicate: false,
        isPermanentError: false,
        errorMessage: null,
      };
    };

    // Start guest 1
    await processSequentialDispatchJob(campaignId, { enqueueJob, initiateCall });

    // Worker restarts -> recovery re-enqueues poll for guest 1 without re-dialing!
    queued.length = 0;
    const recoveredCount = await recoverActiveSequentialBatches({ enqueueJob });
    expect(recoveredCount).toBe(1);
    expect(queued[0]?.name).toBe("sequential-poll");

    // Polling detects guest 1 completed when webhook was delayed
    const pollRes = await processSequentialPollJob(
      {
        type: "sequential-poll",
        campaignId,
        eventId: "evt_1",
        callJobId: "job_guest_1",
        pollAttempt: 1,
      },
      {
        enqueueJob,
        syncCall: async () => ({
          guestId: "guest_1",
          guestName: "Guest 1",
          phoneE164: "+919999999999",
          callJobId: "job_guest_1",
          status: "COMPLETED",
          isTerminal: true,
          isProcessingTranscript: false,
          rsvpStatus: "ATTENDING",
          recordingUrl: null,
          errorMessage: null,
          isPermanentError: false,
        }),
      }
    );
    expect(pollRes.status).toBe("terminal_advanced");

    const afterMeta = parseSequentialMeta(dbState.campaigns.get(campaignId)!.metadata)!;
    expect(afterMeta.processedGuests).toBe(1);
    expect(afterMeta.successfulCalls).toBe(1);
    expect(afterMeta.nextIndex).toBe(1);
    expect(afterMeta.sequentialStatus).toBe("RUNNING");
  });
});
