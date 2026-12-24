import type { Prisma } from "@prisma/client";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import { getRedisConnection } from "@/infrastructure/cache/redis";
import type { AuthActor } from "@/modules/auth";
import {
  initiateIndividualCall,
  syncCallExecution,
} from "@/modules/calls/direct-call.service";
import type { CallStatus } from "@/shared/types/common";
import { buildJobId, getQueue } from "@/infrastructure/queue/queues";

export type SequentialBatchStatus =
  | "IDLE"
  | "CREATED"
  | "RUNNING"
  | "WAITING_FOR_CALL"
  | "PROCESSING_RESULT"
  | "PAUSED"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export const ACTIVE_SEQUENTIAL_STATUSES = new Set<SequentialBatchStatus>([
  "CREATED",
  "RUNNING",
  "WAITING_FOR_CALL",
  "PROCESSING_RESULT",
]);

export interface SequentialBatchState {
  batchId: string | null;
  eventId: string;
  status: SequentialBatchStatus;
  currentIndex: number; // 1-based while running/completed
  totalGuests: number;
  processedGuests: number;
  remainingGuests: number;
  successfulCalls: number;
  failedCalls: number;
  /** Backwards-compatible aliases */
  completedCount: number;
  failedCount: number;
  currentGuestId: string | null;
  currentGuestName: string | null;
  nextGuestId: string | null;
  nextGuestName: string | null;
  activeCallJobId: string | null;
  activeExecutionId: string | null;
  stopRequested: boolean;
  pauseRequested: boolean;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  lastUpdatedAt: string | null;
}

export interface StoredSequentialMetadata {
  mode: "sequential";
  sequentialStatus: SequentialBatchStatus;
  ownerUserId: string;
  ownerRole: AuthActor["role"];
  guestIds: string[];
  processedGuestIds: string[];
  nextIndex: number; // 0-based pointer to next guest to dispatch
  currentIndex: number; // 1-based display index
  totalGuests: number;
  processedGuests: number;
  successfulCalls: number;
  failedCalls: number;
  currentGuestId: string | null;
  currentGuestName: string | null;
  nextGuestId: string | null;
  nextGuestName: string | null;
  activeCallJobId: string | null;
  activeExecutionId: string | null;
  callStartedAt: string | null;
  stopRequested: boolean;
  pauseRequested: boolean;
  lastError: string | null;
  startedAt: string;
  completedAt: string | null;
  lastUpdatedAt: string;
}

export const SEQUENTIAL_JOB_NAMES = {
  DISPATCH: "sequential-dispatch",
  POLL: "sequential-poll",
  ADVANCE: "sequential-advance",
} as const;

export interface SequentialDispatchJobData {
  type: "sequential-dispatch";
  campaignId: string;
  eventId: string;
  index: number;
}

export interface SequentialPollJobData {
  type: "sequential-poll";
  campaignId: string;
  eventId: string;
  callJobId: string;
  pollAttempt: number;
}

export interface SequentialAdvanceJobData {
  type: "sequential-advance";
  campaignId: string;
  eventId: string;
  callJobId: string;
  status: CallStatus;
  errorMessage?: string | null;
  source: "webhook" | "poll" | "timeout";
}

export type SequentialJobData =
  | SequentialDispatchJobData
  | SequentialPollJobData
  | SequentialAdvanceJobData;

export function getPollIntervalMs(): number {
  const raw = Number(process.env.SEQUENTIAL_POLL_INTERVAL_MS);
  return Number.isFinite(raw) && raw >= 500 ? Math.round(raw) : 3_000;
}

export function getCallTimeoutMs(): number {
  const raw = Number(process.env.SEQUENTIAL_CALL_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 5_000 ? Math.round(raw) : 4 * 60 * 1_000;
}

const START_LOCK_TTL_SECONDS = 15;
const STEP_LOCK_TTL_SECONDS = 30;

// In-process guards complement Redis leases inside the same Node runtime.
const activeStepLocks = new Set<string>();
const activeStartLocks = new Set<string>();

function startLockKey(eventId: string): string {
  return `bakbak:seq:start-lock:${eventId}`;
}

function stepLockKey(campaignId: string): string {
  return `bakbak:seq:step-lock:${campaignId}`;
}

async function acquireLock(
  key: string,
  localSet: Set<string>,
  localId: string,
  ttlSeconds: number
): Promise<boolean> {
  if (localSet.has(localId)) return false;
  try {
    const redis = getRedisConnection();
    const res = await redis.set(key, `${process.pid}:${Date.now()}`, "EX", ttlSeconds, "NX");
    if (res !== "OK") return false;
  } catch (err) {
    logger.warn("Redis unavailable for sequential lock; using in-process lock", {
      key,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  localSet.add(localId);
  return true;
}

async function releaseLock(key: string, localSet: Set<string>, localId: string): Promise<void> {
  localSet.delete(localId);
  try {
    const redis = getRedisConnection();
    await redis.del(key);
  } catch {
    // Non-fatal; TTL expires automatically.
  }
}

export function parseSequentialMeta(raw: unknown): StoredSequentialMetadata | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.mode !== "sequential") return null;
  const guestIds = Array.isArray(obj.guestIds) ? (obj.guestIds as string[]) : [];
  const processedGuestIds = Array.isArray(obj.processedGuestIds)
    ? (obj.processedGuestIds as string[])
    : [];
  const totalGuests = typeof obj.totalGuests === "number" ? obj.totalGuests : guestIds.length;
  const successfulCalls =
    typeof obj.successfulCalls === "number"
      ? obj.successfulCalls
      : typeof obj.completedCount === "number"
        ? obj.completedCount
        : 0;
  const failedCalls =
    typeof obj.failedCalls === "number"
      ? obj.failedCalls
      : typeof obj.failedCount === "number"
        ? obj.failedCount
        : 0;
  const processedGuests =
    typeof obj.processedGuests === "number"
      ? obj.processedGuests
      : processedGuestIds.length || successfulCalls + failedCalls;
  const rawStatus = String(obj.sequentialStatus ?? "IDLE");
  const normalizedStatus: SequentialBatchStatus =
    rawStatus === "STOPPING"
      ? "RUNNING"
      : rawStatus === "STOPPED"
        ? "CANCELLED"
        : (rawStatus as SequentialBatchStatus);

  return {
    mode: "sequential",
    sequentialStatus: normalizedStatus,
    ownerUserId: typeof obj.ownerUserId === "string" ? obj.ownerUserId : "",
    ownerRole: obj.ownerRole === "admin" ? "admin" : "host",
    guestIds,
    processedGuestIds,
    nextIndex: typeof obj.nextIndex === "number" ? obj.nextIndex : processedGuests,
    currentIndex: typeof obj.currentIndex === "number" ? obj.currentIndex : 0,
    totalGuests,
    processedGuests,
    successfulCalls,
    failedCalls,
    currentGuestId: typeof obj.currentGuestId === "string" ? obj.currentGuestId : null,
    currentGuestName: typeof obj.currentGuestName === "string" ? obj.currentGuestName : null,
    nextGuestId: typeof obj.nextGuestId === "string" ? obj.nextGuestId : null,
    nextGuestName: typeof obj.nextGuestName === "string" ? obj.nextGuestName : null,
    activeCallJobId: typeof obj.activeCallJobId === "string" ? obj.activeCallJobId : null,
    activeExecutionId: typeof obj.activeExecutionId === "string" ? obj.activeExecutionId : null,
    callStartedAt: typeof obj.callStartedAt === "string" ? obj.callStartedAt : null,
    stopRequested: Boolean(obj.stopRequested),
    pauseRequested: Boolean(obj.pauseRequested),
    lastError: typeof obj.lastError === "string" ? obj.lastError : null,
    startedAt: typeof obj.startedAt === "string" ? obj.startedAt : new Date().toISOString(),
    completedAt: typeof obj.completedAt === "string" ? obj.completedAt : null,
    lastUpdatedAt:
      typeof obj.lastUpdatedAt === "string" ? obj.lastUpdatedAt : new Date().toISOString(),
  };
}

function toBatchState(
  eventId: string,
  batchId: string | null,
  meta: StoredSequentialMetadata | null
): SequentialBatchState {
  if (!meta) {
    return {
      batchId: null,
      eventId,
      status: "IDLE",
      currentIndex: 0,
      totalGuests: 0,
      processedGuests: 0,
      remainingGuests: 0,
      successfulCalls: 0,
      failedCalls: 0,
      completedCount: 0,
      failedCount: 0,
      currentGuestId: null,
      currentGuestName: null,
      nextGuestId: null,
      nextGuestName: null,
      activeCallJobId: null,
      activeExecutionId: null,
      stopRequested: false,
      pauseRequested: false,
      lastError: null,
      startedAt: null,
      completedAt: null,
      lastUpdatedAt: null,
    };
  }
  const remaining = Math.max(0, meta.totalGuests - meta.processedGuests);
  return {
    batchId,
    eventId,
    status: meta.sequentialStatus,
    currentIndex: meta.currentIndex,
    totalGuests: meta.totalGuests,
    processedGuests: meta.processedGuests,
    remainingGuests: remaining,
    successfulCalls: meta.successfulCalls,
    failedCalls: meta.failedCalls,
    completedCount: meta.successfulCalls,
    failedCount: meta.failedCalls,
    currentGuestId: meta.currentGuestId,
    currentGuestName: meta.currentGuestName,
    nextGuestId: meta.nextGuestId,
    nextGuestName: meta.nextGuestName,
    activeCallJobId: meta.activeCallJobId,
    activeExecutionId: meta.activeExecutionId,
    stopRequested: meta.stopRequested,
    pauseRequested: meta.pauseRequested,
    lastError: meta.lastError,
    startedAt: meta.startedAt,
    completedAt: meta.completedAt,
    lastUpdatedAt: meta.lastUpdatedAt,
  };
}

async function persistMeta(
  campaignId: string,
  meta: StoredSequentialMetadata,
  campaignStatus?: "ACTIVE" | "PAUSED" | "COMPLETED" | "CANCELLED"
): Promise<void> {
  meta.lastUpdatedAt = new Date().toISOString();
  await prisma.campaign.update({
    where: { id: campaignId },
    data: {
      metadata: meta as unknown as Prisma.InputJsonValue,
      ...(campaignStatus ? { status: campaignStatus } : {}),
      ...(campaignStatus === "COMPLETED" || campaignStatus === "CANCELLED"
        ? { completedAt: new Date() }
        : {}),
    },
  });
}

async function enqueueSequentialJob(
  name: string,
  data: SequentialJobData,
  jobId: string,
  delayMs = 0
): Promise<void> {
  const queue = getQueue("campaign-dispatch");
  await queue.add(name, data, {
    jobId,
    delay: delayMs > 0 ? delayMs : undefined,
    attempts: 3,
    backoff: { type: "exponential", delay: 2_000 },
  });
}

async function resolveNextGuestInfo(
  eventId: string,
  guestIds: string[],
  startIndex: number
): Promise<{ id: string; name: string } | null> {
  const nextId = guestIds[startIndex];
  if (!nextId) return null;
  const g = await prisma.guest.findFirst({
    where: { id: nextId, eventId, deletedAt: null },
    select: { id: true, name: true },
  });
  return g ? { id: g.id, name: g.name || "Guest" } : null;
}

async function assertEventAccess(actor: AuthActor, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, userId: true, title: true },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this event");
  }
  return event;
}

function getBatchActor(meta: StoredSequentialMetadata, fallbackUserId: string): AuthActor {
  return {
    userId: meta.ownerUserId || fallbackUserId,
    role: meta.ownerRole || "host",
  };
}

/**
 * Returns the latest persisted sequential batch state for an Event.
 */
export async function getSequentialBatchStatus(
  actor: AuthActor,
  eventId: string
): Promise<SequentialBatchState> {
  const event = await assertEventAccess(actor, eventId);
  const latest = await prisma.campaign.findFirst({
    where: {
      userId: event.userId,
      eventId: event.id,
      status: { in: ["ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, metadata: true },
  });

  const meta = parseSequentialMeta(latest?.metadata);
  return toBatchState(event.id, meta ? latest!.id : null, meta);
}

/**
 * Starts a persistent BullMQ-driven sequential calling batch for all eligible guests
 * in an Event. Duplicate clicks return the existing batch safely.
 */
export async function startSequentialBatch(
  actor: AuthActor,
  eventId: string
): Promise<{ batch: SequentialBatchState; alreadyRunning: boolean }> {
  const event = await assertEventAccess(actor, eventId);

  // Fast duplicate-click prevention from persisted PostgreSQL state.
  const existing = await prisma.campaign.findFirst({
    where: {
      userId: event.userId,
      eventId: event.id,
      status: { in: ["ACTIVE", "PAUSED"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, metadata: true },
  });
  const existingMeta = parseSequentialMeta(existing?.metadata);
  if (
    existing &&
    existingMeta &&
    (ACTIVE_SEQUENTIAL_STATUSES.has(existingMeta.sequentialStatus) ||
      existingMeta.sequentialStatus === "PAUSED")
  ) {
    return {
      batch: toBatchState(event.id, existing.id, existingMeta),
      alreadyRunning: true,
    };
  }

  // Acquire short start lock to eliminate concurrent double-click race conditions.
  const locked = await acquireLock(
    startLockKey(event.id),
    activeStartLocks,
    event.id,
    START_LOCK_TTL_SECONDS
  );
  if (!locked) {
    const status = await getSequentialBatchStatus(actor, event.id);
    return { batch: status, alreadyRunning: true };
  }

  try {
    // Re-check inside lock.
    const recheck = await prisma.campaign.findFirst({
      where: {
        userId: event.userId,
        eventId: event.id,
        status: { in: ["ACTIVE", "PAUSED"] },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, metadata: true },
    });
    const recheckMeta = parseSequentialMeta(recheck?.metadata);
    if (
      recheck &&
      recheckMeta &&
      (ACTIVE_SEQUENTIAL_STATUSES.has(recheckMeta.sequentialStatus) ||
        recheckMeta.sequentialStatus === "PAUSED")
    ) {
      return {
        batch: toBatchState(event.id, recheck.id, recheckMeta),
        alreadyRunning: true,
      };
    }

    // Deterministic ordering: createdAt ASC, id ASC.
    const guests = await prisma.guest.findMany({
      where: {
        userId: event.userId,
        eventId: event.id,
        deletedAt: null,
        isEligible: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    });

    if (guests.length === 0) {
      throw new ValidationError("No eligible guests found to call for this event.");
    }

    const nowIso = new Date().toISOString();
    const initialMeta: StoredSequentialMetadata = {
      mode: "sequential",
      sequentialStatus: "CREATED",
      ownerUserId: actor.userId,
      ownerRole: actor.role,
      guestIds: guests.map((g) => g.id),
      processedGuestIds: [],
      nextIndex: 0,
      currentIndex: 1,
      totalGuests: guests.length,
      processedGuests: 0,
      successfulCalls: 0,
      failedCalls: 0,
      currentGuestId: guests[0]!.id,
      currentGuestName: guests[0]!.name || "Guest",
      nextGuestId: guests[1]?.id ?? null,
      nextGuestName: guests[1]?.name ?? null,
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

    const campaign = await prisma.campaign.create({
      data: {
        userId: event.userId,
        eventId: event.id,
        name: `${event.title} — Sequential (${nowIso.slice(0, 16)})`,
        status: "ACTIVE",
        startedAt: new Date(),
        maxAttempts: 1,
        metadata: initialMeta as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    logger.info("Sequential batch created", {
      campaignId: campaign.id,
      eventId: event.id,
      totalGuests: guests.length,
    });

    await enqueueSequentialJob(
      SEQUENTIAL_JOB_NAMES.DISPATCH,
      {
        type: "sequential-dispatch",
        campaignId: campaign.id,
        eventId: event.id,
        index: 0,
      },
      buildJobId("seq", "dispatch", campaign.id, 0)
    );

    return {
      batch: toBatchState(event.id, campaign.id, initialMeta),
      alreadyRunning: false,
    };
  } finally {
    await releaseLock(startLockKey(event.id), activeStartLocks, event.id);
  }
}

/**
 * Worker handler: dispatches strictly ONE guest at a time for a sequential batch.
 * Safe against restarts, duplicate jobs, and crashes.
 */
export async function processSequentialDispatchJob(
  campaignId: string,
  deps?: {
    enqueueJob?: typeof enqueueSequentialJob;
    initiateCall?: typeof initiateIndividualCall;
  }
): Promise<{ action: string; campaignId: string; guestId?: string | null }> {
  const enqueue = deps?.enqueueJob ?? enqueueSequentialJob;
  const initiateCall = deps?.initiateCall ?? initiateIndividualCall;

  const locked = await acquireLock(
    stepLockKey(campaignId),
    activeStepLocks,
    campaignId,
    STEP_LOCK_TTL_SECONDS
  );
  if (!locked) {
    return { action: "locked_skip", campaignId };
  }

  try {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, userId: true, eventId: true, status: true, metadata: true },
    });
    const meta = parseSequentialMeta(campaign?.metadata);
    if (!campaign || !meta) {
      return { action: "not_found", campaignId };
    }

    if (
      meta.sequentialStatus === "COMPLETED" ||
      meta.sequentialStatus === "FAILED" ||
      meta.sequentialStatus === "CANCELLED" ||
      meta.sequentialStatus === "PAUSED"
    ) {
      return { action: "terminal_or_paused_skip", campaignId };
    }

    if (meta.stopRequested) {
      meta.sequentialStatus = "CANCELLED";
      meta.currentGuestId = null;
      meta.currentGuestName = null;
      meta.nextGuestId = null;
      meta.nextGuestName = null;
      meta.activeCallJobId = null;
      meta.activeExecutionId = null;
      meta.completedAt = new Date().toISOString();
      await persistMeta(campaign.id, meta, "CANCELLED");
      logger.info("Sequential batch cancelled before next dispatch", {
        campaignId: campaign.id,
        eventId: campaign.eventId,
        processedGuests: meta.processedGuests,
      });
      return { action: "cancelled", campaignId };
    }

    if (meta.pauseRequested) {
      meta.sequentialStatus = "PAUSED";
      await persistMeta(campaign.id, meta, "PAUSED");
      logger.info("Sequential batch paused before next dispatch", {
        campaignId: campaign.id,
        eventId: campaign.eventId,
        processedGuests: meta.processedGuests,
      });
      return { action: "paused", campaignId };
    }

    // Strict sequential invariant: never dial guest N+1 while guest N has an active call.
    if (meta.sequentialStatus === "WAITING_FOR_CALL" && meta.activeCallJobId) {
      await enqueue(
        SEQUENTIAL_JOB_NAMES.POLL,
        {
          type: "sequential-poll",
          campaignId: campaign.id,
          eventId: campaign.eventId,
          callJobId: meta.activeCallJobId,
          pollAttempt: 0,
        },
        buildJobId("seq", "poll", campaign.id, meta.currentIndex, Date.now()),
        getPollIntervalMs()
      );
      return { action: "waiting_for_active_call", campaignId };
    }

    // Advance past any already-processed or deleted guests deterministically.
    const processedSet = new Set(meta.processedGuestIds);
    let idx = meta.nextIndex;
    let targetGuest: { id: string; name: string } | null = null;

    while (idx < meta.guestIds.length) {
      const candidateId = meta.guestIds[idx]!;
      if (processedSet.has(candidateId)) {
        idx += 1;
        continue;
      }
      const g = await prisma.guest.findFirst({
        where: { id: candidateId, eventId: campaign.eventId, deletedAt: null },
        select: { id: true, name: true },
      });
      if (!g) {
        meta.processedGuestIds.push(candidateId);
        meta.processedGuests = meta.processedGuestIds.length;
        idx += 1;
        continue;
      }
      targetGuest = { id: g.id, name: g.name || "Guest" };
      break;
    }

    if (!targetGuest) {
      meta.nextIndex = meta.guestIds.length;
      meta.sequentialStatus = "COMPLETED";
      meta.currentGuestId = null;
      meta.currentGuestName = null;
      meta.nextGuestId = null;
      meta.nextGuestName = null;
      meta.activeCallJobId = null;
      meta.activeExecutionId = null;
      meta.completedAt = new Date().toISOString();
      await persistMeta(campaign.id, meta, "COMPLETED");
      logger.info("Sequential batch completed", {
        campaignId: campaign.id,
        eventId: campaign.eventId,
        totalGuests: meta.totalGuests,
        successfulCalls: meta.successfulCalls,
        failedCalls: meta.failedCalls,
      });
      return { action: "completed", campaignId };
    }

    const nextGuestInfo = await resolveNextGuestInfo(campaign.eventId, meta.guestIds, idx + 1);
    meta.nextIndex = idx;
    meta.currentIndex = idx + 1;
    meta.currentGuestId = targetGuest.id;
    meta.currentGuestName = targetGuest.name;
    meta.nextGuestId = nextGuestInfo?.id ?? null;
    meta.nextGuestName = nextGuestInfo?.name ?? null;
    meta.sequentialStatus = "RUNNING";
    meta.lastError = null;
    await persistMeta(campaign.id, meta, "ACTIVE");

    const actor = getBatchActor(meta, campaign.userId);
    let dispatchRes;
    try {
      dispatchRes = await initiateCall(actor, {
        eventId: campaign.eventId,
        guestId: targetGuest.id,
        forceRetry: false,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.warn("Sequential dispatch threw; recording failure and continuing", {
        campaignId: campaign.id,
        eventId: campaign.eventId,
        guestId: targetGuest.id,
        error: errMsg,
      });
      meta.processedGuestIds.push(targetGuest.id);
      meta.processedGuests = meta.processedGuestIds.length;
      meta.failedCalls += 1;
      meta.lastError = errMsg;
      meta.nextIndex = idx + 1;
      meta.activeCallJobId = null;
      meta.activeExecutionId = null;
      meta.callStartedAt = null;
      await persistMeta(campaign.id, meta);

      await enqueue(
        SEQUENTIAL_JOB_NAMES.DISPATCH,
        {
          type: "sequential-dispatch",
          campaignId: campaign.id,
          eventId: campaign.eventId,
          index: meta.nextIndex,
        },
        buildJobId("seq", "dispatch", campaign.id, meta.nextIndex)
      );
      return { action: "dispatch_error_continued", campaignId, guestId: targetGuest.id };
    }

    // Immediate terminal rejection/completion (e.g. trial verified-number restriction or already completed)
    if (
      dispatchRes.status === "FAILED" ||
      dispatchRes.status === "NO_ANSWER" ||
      dispatchRes.status === "BUSY" ||
      dispatchRes.status === "CANCELLED" ||
      dispatchRes.status === "COMPLETED"
    ) {
      meta.processedGuestIds.push(targetGuest.id);
      meta.processedGuests = meta.processedGuestIds.length;
      if (dispatchRes.status === "COMPLETED") {
        meta.successfulCalls += 1;
      } else {
        meta.failedCalls += 1;
        meta.lastError = dispatchRes.errorMessage ?? `Call ended with ${dispatchRes.status}`;
      }
      meta.nextIndex = idx + 1;
      meta.activeCallJobId = null;
      meta.activeExecutionId = null;
      meta.callStartedAt = null;
      await persistMeta(campaign.id, meta);

      await enqueue(
        SEQUENTIAL_JOB_NAMES.DISPATCH,
        {
          type: "sequential-dispatch",
          campaignId: campaign.id,
          eventId: campaign.eventId,
          index: meta.nextIndex,
        },
        buildJobId("seq", "dispatch", campaign.id, meta.nextIndex)
      );
      return { action: "immediate_terminal_continued", campaignId, guestId: targetGuest.id };
    }

    // Active outbound call dispatched -> enter WAITING_FOR_CALL and schedule fallback polling.
    const latestAttempt = await prisma.callAttempt.findFirst({
      where: { callJobId: dispatchRes.callJobId },
      orderBy: { attemptNo: "desc" },
      select: { providerCallSid: true },
    });

    meta.sequentialStatus = "WAITING_FOR_CALL";
    meta.activeCallJobId = dispatchRes.callJobId;
    meta.activeExecutionId = latestAttempt?.providerCallSid ?? null;
    meta.callStartedAt = new Date().toISOString();
    await persistMeta(campaign.id, meta);

    logger.info("Sequential call dispatched; waiting for terminal state", {
      campaignId: campaign.id,
      eventId: campaign.eventId,
      guestId: targetGuest.id,
      index: meta.currentIndex,
      totalGuests: meta.totalGuests,
      callJobId: dispatchRes.callJobId,
      executionId: meta.activeExecutionId,
    });

    await enqueue(
      SEQUENTIAL_JOB_NAMES.POLL,
      {
        type: "sequential-poll",
        campaignId: campaign.id,
        eventId: campaign.eventId,
        callJobId: dispatchRes.callJobId,
        pollAttempt: 1,
      },
      buildJobId("seq", "poll", campaign.id, meta.currentIndex, 1),
      getPollIntervalMs()
    );

    return { action: "dispatched_waiting", campaignId, guestId: targetGuest.id };
  } finally {
    await releaseLock(stepLockKey(campaignId), activeStepLocks, campaignId);
  }
}

/**
 * Transitions the batch out of WAITING_FOR_CALL upon verified terminal call outcome
 * (triggered by webhook or fallback poll or timeout) and schedules the next guest.
 * Completely idempotent: duplicate webhooks/polls are safely ignored.
 */
export async function handleSequentialCallTerminal(
  params: {
    campaignId: string;
    callJobId: string;
    status: CallStatus;
    errorMessage?: string | null;
    source: "webhook" | "poll" | "timeout";
  },
  deps?: { enqueueJob?: typeof enqueueSequentialJob }
): Promise<{ advanced: boolean; reason: string }> {
  const enqueue = deps?.enqueueJob ?? enqueueSequentialJob;

  const locked = await acquireLock(
    stepLockKey(params.campaignId),
    activeStepLocks,
    params.campaignId,
    STEP_LOCK_TTL_SECONDS
  );
  if (!locked) {
    return { advanced: false, reason: "locked" };
  }

  try {
    const campaign = await prisma.campaign.findUnique({
      where: { id: params.campaignId },
      select: { id: true, eventId: true, metadata: true },
    });
    const meta = parseSequentialMeta(campaign?.metadata);
    if (!campaign || !meta) {
      return { advanced: false, reason: "not_found" };
    }

    // Strict idempotency: ignore if this call is no longer the active call for the batch.
    if (
      meta.sequentialStatus !== "WAITING_FOR_CALL" ||
      meta.activeCallJobId !== params.callJobId
    ) {
      return { advanced: false, reason: "already_processed" };
    }

    meta.sequentialStatus = "PROCESSING_RESULT";
    await persistMeta(campaign.id, meta);

    if (meta.currentGuestId && !meta.processedGuestIds.includes(meta.currentGuestId)) {
      meta.processedGuestIds.push(meta.currentGuestId);
    }
    meta.processedGuests = meta.processedGuestIds.length;

    if (params.status === "COMPLETED") {
      meta.successfulCalls += 1;
    } else {
      meta.failedCalls += 1;
      meta.lastError = params.errorMessage ?? `Call ended with ${params.status}`;
    }

    meta.nextIndex = Math.max(meta.nextIndex + 1, meta.currentIndex);
    meta.activeCallJobId = null;
    meta.activeExecutionId = null;
    meta.callStartedAt = null;

    if (meta.stopRequested) {
      meta.sequentialStatus = "CANCELLED";
      meta.currentGuestId = null;
      meta.currentGuestName = null;
      meta.nextGuestId = null;
      meta.nextGuestName = null;
      meta.completedAt = new Date().toISOString();
      await persistMeta(campaign.id, meta, "CANCELLED");
      return { advanced: true, reason: "cancelled_after_call" };
    }

    if (meta.pauseRequested) {
      meta.sequentialStatus = "PAUSED";
      await persistMeta(campaign.id, meta, "PAUSED");
      return { advanced: true, reason: "paused_after_call" };
    }

    if (meta.nextIndex >= meta.guestIds.length) {
      meta.sequentialStatus = "COMPLETED";
      meta.currentGuestId = null;
      meta.currentGuestName = null;
      meta.nextGuestId = null;
      meta.nextGuestName = null;
      meta.completedAt = new Date().toISOString();
      await persistMeta(campaign.id, meta, "COMPLETED");
      logger.info("Sequential batch completed", {
        campaignId: campaign.id,
        eventId: campaign.eventId,
        totalGuests: meta.totalGuests,
        successfulCalls: meta.successfulCalls,
        failedCalls: meta.failedCalls,
        source: params.source,
      });
      return { advanced: true, reason: "completed" };
    }

    const nextGuestInfo = await resolveNextGuestInfo(
      campaign.eventId,
      meta.guestIds,
      meta.nextIndex
    );
    meta.sequentialStatus = "RUNNING";
    meta.nextGuestId = nextGuestInfo?.id ?? null;
    meta.nextGuestName = nextGuestInfo?.name ?? null;
    await persistMeta(campaign.id, meta, "ACTIVE");

    await enqueue(
      SEQUENTIAL_JOB_NAMES.DISPATCH,
      {
        type: "sequential-dispatch",
        campaignId: campaign.id,
        eventId: campaign.eventId,
        index: meta.nextIndex,
      },
      buildJobId("seq", "dispatch", campaign.id, meta.nextIndex)
    );

    logger.info("Sequential batch advanced to next guest", {
      campaignId: campaign.id,
      eventId: campaign.eventId,
      previousCallJobId: params.callJobId,
      previousStatus: params.status,
      nextIndex: meta.nextIndex + 1,
      totalGuests: meta.totalGuests,
      source: params.source,
    });

    return { advanced: true, reason: "dispatched_next" };
  } finally {
    await releaseLock(stepLockKey(params.campaignId), activeStepLocks, params.campaignId);
  }
}

/**
 * Fallback polling worker job: checks active call status via Bolna API
 * if a webhook is delayed or missed, and enforces the per-call timeout ceiling.
 */
export async function processSequentialPollJob(
  data: SequentialPollJobData,
  deps?: {
    enqueueJob?: typeof enqueueSequentialJob;
    syncCall?: typeof syncCallExecution;
  }
): Promise<{ status: string }> {
  const enqueue = deps?.enqueueJob ?? enqueueSequentialJob;
  const syncCall = deps?.syncCall ?? syncCallExecution;

  const campaign = await prisma.campaign.findUnique({
    where: { id: data.campaignId },
    select: { id: true, userId: true, eventId: true, metadata: true },
  });
  const meta = parseSequentialMeta(campaign?.metadata);
  if (!campaign || !meta) {
    return { status: "not_found" };
  }

  // Webhook already processed or batch moved on -> no-op.
  if (
    meta.sequentialStatus !== "WAITING_FOR_CALL" ||
    meta.activeCallJobId !== data.callJobId
  ) {
    return { status: "stale_poll_ignored" };
  }

  // Safety timeout ceiling so a stuck call never blocks the batch indefinitely.
  const startedMs = meta.callStartedAt ? Date.parse(meta.callStartedAt) : 0;
  if (startedMs > 0 && Date.now() - startedMs >= getCallTimeoutMs()) {
    logger.warn("Sequential call exceeded timeout; advancing batch", {
      campaignId: campaign.id,
      callJobId: data.callJobId,
      timeoutMs: getCallTimeoutMs(),
    });
    await handleSequentialCallTerminal(
      {
        campaignId: campaign.id,
        callJobId: data.callJobId,
        status: "FAILED",
        errorMessage: "Call timed out waiting for terminal provider status",
        source: "timeout",
      },
      { enqueueJob: enqueue }
    );
    return { status: "timed_out_advanced" };
  }

  const actor = getBatchActor(meta, campaign.userId);
  try {
    const synced = await syncCall(actor, data.callJobId);
    if (synced.isTerminal && !synced.isProcessingTranscript) {
      const terminalStatus: CallStatus =
        synced.status === "NOT_CALLED" ? "FAILED" : synced.status;
      await handleSequentialCallTerminal(
        {
          campaignId: campaign.id,
          callJobId: data.callJobId,
          status: terminalStatus,
          errorMessage: synced.errorMessage,
          source: "poll",
        },
        { enqueueJob: enqueue }
      );
      return { status: "terminal_advanced" };
    }
  } catch (err) {
    logger.warn("Sequential poll sync error; will retry", {
      campaignId: campaign.id,
      callJobId: data.callJobId,
      pollAttempt: data.pollAttempt,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const nextAttempt = data.pollAttempt + 1;
  await enqueue(
    SEQUENTIAL_JOB_NAMES.POLL,
    {
      type: "sequential-poll",
      campaignId: campaign.id,
      eventId: campaign.eventId,
      callJobId: data.callJobId,
      pollAttempt: nextAttempt,
    },
    buildJobId("seq", "poll", campaign.id, meta.currentIndex, nextAttempt),
    getPollIntervalMs()
  );
  return { status: "rescheduled" };
}

/**
 * Called by the Bolna webhook route when a call reaches a terminal status.
 * Enqueues an immediate idempotent `sequential-advance` job for any matching batch.
 */
export async function notifySequentialCallTerminal(params: {
  callJobId: string;
  status: CallStatus;
  errorMessage?: string | null;
}): Promise<{ notified: boolean; campaignId?: string }> {
  const activeCampaigns = await prisma.campaign.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, eventId: true, metadata: true },
  });

  const matching = activeCampaigns.find((c) => {
    const meta = parseSequentialMeta(c.metadata);
    return (
      meta &&
      meta.sequentialStatus === "WAITING_FOR_CALL" &&
      meta.activeCallJobId === params.callJobId
    );
  });

  if (!matching) {
    return { notified: false };
  }

  await enqueueSequentialJob(
    SEQUENTIAL_JOB_NAMES.ADVANCE,
    {
      type: "sequential-advance",
      campaignId: matching.id,
      eventId: matching.eventId,
      callJobId: params.callJobId,
      status: params.status,
      errorMessage: params.errorMessage ?? null,
      source: "webhook",
    },
    buildJobId("seq", "advance", matching.id, params.callJobId)
  );

  logger.info("Webhook queued sequential batch advance", {
    campaignId: matching.id,
    callJobId: params.callJobId,
    status: params.status,
  });

  return { notified: true, campaignId: matching.id };
}

/**
 * Worker startup recovery: re-enqueues active sequential batches persisted in PostgreSQL
 * so crashes or restarts never stall an in-progress batch.
 */
export async function recoverActiveSequentialBatches(
  deps?: { enqueueJob?: typeof enqueueSequentialJob }
): Promise<number> {
  const enqueue = deps?.enqueueJob ?? enqueueSequentialJob;
  const activeCampaigns = await prisma.campaign.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, eventId: true, metadata: true },
  });

  let recovered = 0;
  for (const c of activeCampaigns) {
    const meta = parseSequentialMeta(c.metadata);
    if (!meta || !ACTIVE_SEQUENTIAL_STATUSES.has(meta.sequentialStatus)) continue;

    if (meta.sequentialStatus === "WAITING_FOR_CALL" && meta.activeCallJobId) {
      await enqueue(
        SEQUENTIAL_JOB_NAMES.POLL,
        {
          type: "sequential-poll",
          campaignId: c.id,
          eventId: c.eventId,
          callJobId: meta.activeCallJobId,
          pollAttempt: 0,
        },
        buildJobId("seq", "poll", c.id, meta.currentIndex, `recover_${Date.now()}`)
      );
      recovered += 1;
    } else {
      await enqueue(
        SEQUENTIAL_JOB_NAMES.DISPATCH,
        {
          type: "sequential-dispatch",
          campaignId: c.id,
          eventId: c.eventId,
          index: meta.nextIndex,
        },
        buildJobId("seq", "dispatch", c.id, meta.nextIndex, `recover_${Date.now()}`)
      );
      recovered += 1;
    }
  }

  if (recovered > 0) {
    logger.info("Recovered active sequential batches after worker start", { recovered });
  }
  return recovered;
}

/**
 * Requests safe pause of the active sequential batch.
 * If a call is active, pauses right after it reaches a terminal state.
 */
export async function pauseSequentialBatch(
  actor: AuthActor,
  eventId: string
): Promise<SequentialBatchState> {
  const event = await assertEventAccess(actor, eventId);
  const existing = await prisma.campaign.findFirst({
    where: { userId: event.userId, eventId: event.id, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    select: { id: true, metadata: true },
  });
  const meta = parseSequentialMeta(existing?.metadata);
  if (!existing || !meta || !ACTIVE_SEQUENTIAL_STATUSES.has(meta.sequentialStatus)) {
    return toBatchState(event.id, meta ? existing!.id : null, meta);
  }

  meta.pauseRequested = true;
  if (meta.sequentialStatus !== "WAITING_FOR_CALL") {
    meta.sequentialStatus = "PAUSED";
    await persistMeta(existing.id, meta, "PAUSED");
  } else {
    await persistMeta(existing.id, meta);
  }
  return toBatchState(event.id, existing.id, meta);
}

/**
 * Resumes a PAUSED sequential batch from its persisted nextIndex.
 */
export async function resumeSequentialBatch(
  actor: AuthActor,
  eventId: string
): Promise<SequentialBatchState> {
  const event = await assertEventAccess(actor, eventId);
  const existing = await prisma.campaign.findFirst({
    where: { userId: event.userId, eventId: event.id, status: "PAUSED" },
    orderBy: { createdAt: "desc" },
    select: { id: true, metadata: true },
  });
  const meta = parseSequentialMeta(existing?.metadata);
  if (!existing || !meta || meta.sequentialStatus !== "PAUSED") {
    return toBatchState(event.id, meta ? existing!.id : null, meta);
  }

  meta.pauseRequested = false;
  meta.stopRequested = false;
  meta.sequentialStatus = "RUNNING";
  await persistMeta(existing.id, meta, "ACTIVE");

  await enqueueSequentialJob(
    SEQUENTIAL_JOB_NAMES.DISPATCH,
    {
      type: "sequential-dispatch",
      campaignId: existing.id,
      eventId: event.id,
      index: meta.nextIndex,
    },
    buildJobId("seq", "dispatch", existing.id, meta.nextIndex, `resume_${Date.now()}`)
  );

  return toBatchState(event.id, existing.id, meta);
}

/**
 * Requests graceful cancellation of the active/paused sequential batch.
 */
export async function stopSequentialBatch(
  actor: AuthActor,
  eventId: string
): Promise<SequentialBatchState> {
  const event = await assertEventAccess(actor, eventId);
  const existing = await prisma.campaign.findFirst({
    where: { userId: event.userId, eventId: event.id, status: { in: ["ACTIVE", "PAUSED"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, metadata: true },
  });

  const meta = parseSequentialMeta(existing?.metadata);
  if (!existing || !meta) {
    return toBatchState(event.id, null, null);
  }

  meta.stopRequested = true;
  meta.pauseRequested = false;
  if (meta.sequentialStatus !== "WAITING_FOR_CALL") {
    meta.sequentialStatus = "CANCELLED";
    meta.currentGuestId = null;
    meta.currentGuestName = null;
    meta.nextGuestId = null;
    meta.nextGuestName = null;
    meta.completedAt = new Date().toISOString();
    await persistMeta(existing.id, meta, "CANCELLED");
  } else {
    await persistMeta(existing.id, meta);
  }

  return toBatchState(event.id, existing.id, meta);
}
