import { AppError } from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { getAccountAccessStatus } from "@/modules/wallet/access";

export const TRIAL_INITIAL_CREDITS = 5;
export const TRIAL_CALLS_PER_CREDIT = 10;
export const MAX_TRIAL_CALLS_ALLOWANCE = TRIAL_INITIAL_CREDITS * TRIAL_CALLS_PER_CREDIT;
export const MAX_TRIAL_RECIPIENT_ALLOWANCE = 15;

export function getTrialCallsPerCredit(): number {
  const raw = Number(process.env.TRIAL_CALLS_PER_CREDIT ?? TRIAL_CALLS_PER_CREDIT);
  if (!Number.isFinite(raw) || raw < 1) return TRIAL_CALLS_PER_CREDIT;
  return Math.floor(raw);
}

export function getTrialRecipientAllowance(): number {
  const raw = Number(process.env.TRIAL_MAX_RECIPIENTS ?? MAX_TRIAL_RECIPIENT_ALLOWANCE);
  if (!Number.isFinite(raw) || raw < 1) return MAX_TRIAL_RECIPIENT_ALLOWANCE;
  return Math.min(MAX_TRIAL_RECIPIENT_ALLOWANCE, Math.floor(raw));
}

export type TrialPopupMilestone = "WELCOME" | "TWO_LEFT" | "ONE_LEFT" | "EXHAUSTED";

export interface TrialMilestonesState {
  welcomeShownAt: string | null;
  twoLeftShownAt: string | null;
  oneLeftShownAt: string | null;
  exhaustedShownAt: string | null;
}

export interface TrialStatusSnapshot {
  organizationId: string | null;
  trialStatus: "ACTIVE" | "EXHAUSTED" | "CONVERTED";
  totalCredits: number;
  usedCredits: number;
  remainingCredits: number;
  trialAllocatedAt: string | null;
  hasPaidAccess: boolean;
  canLaunchCampaigns: boolean;
  canMakeSingleTestCall: boolean;
  recipientAllowance?: number;
  callsPerCredit?: number;
  totalTrialCalls?: number;
  usedTrialCalls?: number;
  remainingTrialCalls?: number;
  campaignAllowance?: number;
  campaignUsedGuests?: number;
  campaignRemainingGuests?: number;
  milestones: TrialMilestonesState;
  pendingPopup: TrialPopupMilestone | null;
}

/**
 * Counts actual initiated provider call attempts for a Trial user (integer call units).
 * Failed dispatches that never started a provider call (`providerCallSid === null` or
 * `exotel-failed-*` synthetic SIDs) do not consume trial call units.
 * Duplicate webhooks do not create new CallAttempt rows.
 */
export async function getTrialInitiatedCallCount(userId: string): Promise<number> {
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.callAttempt?.count !== "function") return 0;
  return prisma.callAttempt
    .count({
      where: {
        callJob: { userId },
        OR: [
          {
            AND: [
              { providerCallSid: { not: null } },
              { NOT: { providerCallSid: { startsWith: "exotel-failed-" } } },
            ],
          },
          { status: { in: ["INITIATED", "RINGING", "ANSWERED", "COMPLETED", "NO_ANSWER", "BUSY"] } },
        ],
      },
    })
    .catch(() => 0);
}

export async function getTrialCampaignUsedGuests(userId: string): Promise<number> {
  return getTrialInitiatedCallCount(userId);
}

async function findUserOrganization(userId: string) {
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.organization?.findFirst !== "function") return null;
  const member =
    typeof prisma.organizationMember?.findFirst === "function"
      ? await prisma.organizationMember.findFirst({
          where: { userId, organization: { deletedAt: null } },
          select: {
            organization: {
              select: {
                id: true,
                trialStatus: true,
                trialTotalCredits: true,
                trialUsedCredits: true,
                trialAllocatedAt: true,
              },
            },
          },
        })
      : null;
  if (member?.organization) return member.organization;
  return prisma.organization.findFirst({
    where: { ownerId: userId, deletedAt: null },
    select: {
      id: true,
      trialStatus: true,
      trialTotalCredits: true,
      trialUsedCredits: true,
      trialAllocatedAt: true,
    },
  });
}

export async function getOrganizationTrialMilestones(
  organizationId: string | null
): Promise<TrialMilestonesState> {
  const empty: TrialMilestonesState = {
    welcomeShownAt: null,
    twoLeftShownAt: null,
    oneLeftShownAt: null,
    exhaustedShownAt: null,
  };
  if (!organizationId) return empty;
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.platformSetting?.findUnique !== "function") return empty;
  const row = await prisma.platformSetting
    .findUnique({
      where: { key: `org_trial_milestones:${organizationId}` },
      select: { value: true },
    })
    .catch(() => null);
  const val = (row?.value ?? {}) as Partial<TrialMilestonesState>;
  return {
    welcomeShownAt: typeof val.welcomeShownAt === "string" ? val.welcomeShownAt : null,
    twoLeftShownAt: typeof val.twoLeftShownAt === "string" ? val.twoLeftShownAt : null,
    oneLeftShownAt: typeof val.oneLeftShownAt === "string" ? val.oneLeftShownAt : null,
    exhaustedShownAt: typeof val.exhaustedShownAt === "string" ? val.exhaustedShownAt : null,
  };
}

export function resolvePendingTrialPopup(params: {
  hasPaidAccess: boolean;
  usedCredits: number;
  remainingCredits: number;
  milestones: TrialMilestonesState;
  organizationId: string | null;
}): TrialPopupMilestone | null {
  if (params.hasPaidAccess || !params.organizationId) return null;
  if (params.remainingCredits <= 0 && !params.milestones.exhaustedShownAt) {
    return "EXHAUSTED";
  }
  if (params.remainingCredits === 1 && !params.milestones.oneLeftShownAt) {
    return "ONE_LEFT";
  }
  if (params.remainingCredits === 2 && !params.milestones.twoLeftShownAt) {
    return "TWO_LEFT";
  }
  if (params.remainingCredits === 5 && params.usedCredits === 0 && !params.milestones.welcomeShownAt) {
    return "WELCOME";
  }
  return null;
}

export async function acknowledgeTrialMilestone(
  userId: string,
  milestone: TrialPopupMilestone
): Promise<TrialStatusSnapshot> {
  const org = await findUserOrganization(userId);
  if (org) {
    const { prisma } = await import("@/lib/prisma");
    const current = await getOrganizationTrialMilestones(org.id);
    const now = new Date().toISOString();
    const next: TrialMilestonesState = {
      ...current,
      ...(milestone === "WELCOME" ? { welcomeShownAt: current.welcomeShownAt ?? now } : {}),
      ...(milestone === "TWO_LEFT" ? { twoLeftShownAt: current.twoLeftShownAt ?? now } : {}),
      ...(milestone === "ONE_LEFT" ? { oneLeftShownAt: current.oneLeftShownAt ?? now } : {}),
      ...(milestone === "EXHAUSTED" ? { exhaustedShownAt: current.exhaustedShownAt ?? now } : {}),
    };
    if (typeof prisma.platformSetting?.upsert === "function") {
      await prisma.platformSetting.upsert({
        where: { key: `org_trial_milestones:${org.id}` },
        create: {
          key: `org_trial_milestones:${org.id}`,
          value: next as unknown as object,
          updatedBy: userId,
        },
        update: {
          value: next as unknown as object,
          updatedBy: userId,
        },
      });
    }
  }
  return getOrganizationTrialStatus(userId);
}

export async function getOrganizationTrialStatus(userId: string): Promise<TrialStatusSnapshot> {
  const [access, org] = await Promise.all([
    getAccountAccessStatus(userId),
    findUserOrganization(userId),
  ]);
  const hasPaidAccess = access.isInternalTeam || access.topupVerified;
  const callsPerCredit = getTrialCallsPerCredit();
  const totalCredits = org?.trialTotalCredits ?? TRIAL_INITIAL_CREDITS;
  const dbUsedCredits = org?.trialUsedCredits ?? 0;
  const initiatedCalls = hasPaidAccess ? 0 : await getTrialInitiatedCallCount(userId);
  const totalTrialCalls = totalCredits * callsPerCredit;
  const usedTrialCalls = hasPaidAccess
    ? 0
    : Math.min(totalTrialCalls, Math.max(initiatedCalls, dbUsedCredits * callsPerCredit));
  const remainingTrialCalls = hasPaidAccess
    ? totalTrialCalls
    : Math.max(0, totalTrialCalls - usedTrialCalls);
  const effectiveUsedCredits = hasPaidAccess
    ? dbUsedCredits
    : Math.max(dbUsedCredits, Math.floor(usedTrialCalls / callsPerCredit));
  const remainingCredits = Math.max(0, totalCredits - effectiveUsedCredits);

  const trialStatus: "ACTIVE" | "EXHAUSTED" | "CONVERTED" = hasPaidAccess
    ? "CONVERTED"
    : remainingTrialCalls <= 0 || remainingCredits <= 0 || org?.trialStatus === "EXHAUSTED"
      ? "EXHAUSTED"
      : "ACTIVE";

  const milestones = await getOrganizationTrialMilestones(org?.id ?? null);
  const pendingPopup = resolvePendingTrialPopup({
    hasPaidAccess,
    usedCredits: effectiveUsedCredits,
    remainingCredits,
    milestones,
    organizationId: org?.id ?? null,
  });

  return {
    organizationId: org?.id ?? null,
    trialStatus,
    totalCredits,
    usedCredits: effectiveUsedCredits,
    remainingCredits,
    trialAllocatedAt: org?.trialAllocatedAt ? org.trialAllocatedAt.toISOString() : null,
    hasPaidAccess,
    canLaunchCampaigns: hasPaidAccess || remainingTrialCalls > 0,
    canMakeSingleTestCall: hasPaidAccess || remainingCredits > 0,
    recipientAllowance: getTrialRecipientAllowance(),
    callsPerCredit,
    totalTrialCalls,
    usedTrialCalls,
    remainingTrialCalls,
    campaignAllowance: totalTrialCalls,
    campaignUsedGuests: usedTrialCalls,
    campaignRemainingGuests: remainingTrialCalls,
    milestones,
    pendingPopup,
  };
}

/**
 * Enforces the Trial credit-based calling allowance:
 * 5 initial trial credits x 10 calls/credit = 50 total trial calls per account.
 * - Trial accounts may create and launch campaigns within `remainingTrialCalls` with ₹0 wallet.
 * - Campaigns exceeding `remainingTrialCalls` (or when exhausted) require the ₹300 top-up.
 */
export async function assertCanCreateOrLaunchCampaign(
  actor: AuthActor,
  options?: { eligibleGuestCount?: number }
): Promise<{ mode: "ADMIN" | "PAID" | "TRIAL"; allowance: number; remainingAllowance: number }> {
  if (actor.role === "admin") {
    return { mode: "ADMIN", allowance: Number.MAX_SAFE_INTEGER, remainingAllowance: Number.MAX_SAFE_INTEGER };
  }
  const access = await getAccountAccessStatus(actor.userId);
  if (access.isInternalTeam || access.topupVerified) {
    return { mode: "PAID", allowance: Number.MAX_SAFE_INTEGER, remainingAllowance: Number.MAX_SAFE_INTEGER };
  }

  const snapshot = await getOrganizationTrialStatus(actor.userId);
  const allowance = snapshot.totalTrialCalls ?? TRIAL_INITIAL_CREDITS * getTrialCallsPerCredit();
  const remainingAllowance = snapshot.remainingTrialCalls ?? allowance;
  const requested = options?.eligibleGuestCount ?? 0;

  if (
    remainingAllowance <= 0 ||
    requested > allowance ||
    requested > remainingAllowance
  ) {
    throw new AppError(
      "TOPUP_REQUIRED",
      `Your trial allowance has ${remainingAllowance} of ${allowance} calls remaining (requested ${requested}). Complete the ₹300 minimum wallet top-up on Billing to continue.`,
      402,
      {
        minTopupPaise: 30_000,
        trialLimit: allowance,
        eligibleGuestCount: requested,
        remainingAllowance,
      }
    );
  }

  return { mode: "TRIAL", allowance, remainingAllowance };
}

/**
 * Authorizes an individual test call:
 * - Paid/Internal/Admin accounts use paid flow
 * - Trial accounts may make 1 individual test call if remainingCredits > 0
 * - Exhausted trial accounts are blocked until ₹300 minimum top-up
 */
export async function assertCanStartSingleTestCall(
  actor: AuthActor
): Promise<{ mode: "ADMIN" | "PAID" | "TRIAL"; organizationId: string | null }> {
  if (actor.role === "admin") {
    return { mode: "ADMIN", organizationId: null };
  }
  const snapshot = await getOrganizationTrialStatus(actor.userId);
  if (snapshot.hasPaidAccess) {
    return { mode: "PAID", organizationId: snapshot.organizationId };
  }
  if (snapshot.remainingCredits <= 0) {
    throw new AppError(
      "TRIAL_EXHAUSTED",
      "Your 5 free trial credits are exhausted. Add at least ₹300 to your prepaid wallet to continue calling.",
      402,
      {
        trialStatus: "EXHAUSTED",
        totalCredits: snapshot.totalCredits,
        usedCredits: snapshot.usedCredits,
        remainingCredits: 0,
        minTopupPaise: 30_000,
      }
    );
  }
  return { mode: "TRIAL", organizationId: snapshot.organizationId };
}

async function recordTrialDeductionFailure(input: {
  userId: string;
  callAttemptId: string;
  reason: string;
}): Promise<void> {
  try {
    const { prisma } = await import("@/lib/prisma");
    if (typeof prisma.auditLog?.create !== "function") return;
    await prisma.auditLog.create({
      data: {
        userId: input.userId,
        action: "TRIAL_CREDIT_DEDUCTION_FAILED",
        entityType: "CallAttempt",
        entityId: input.callAttemptId,
        metadata: { reason: input.reason },
      },
    });
  } catch {
    // Best-effort audit log for reconciliation.
  }
}

/**
 * Ensures no other trial call is currently in-flight for this user/organization (concurrency = 1).
 */
export async function assertNoActiveTrialCallForOrganization(userId: string): Promise<void> {
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.callAttempt?.findFirst !== "function") return;
  const activeAttempt = await prisma.callAttempt.findFirst({
    where: {
      userId,
      status: { in: ["QUEUED", "INITIATED", "RINGING", "ANSWERED"] },
    },
    select: { id: true, status: true },
  });
  if (activeAttempt) {
    throw new AppError(
      "CONCURRENT_TRIAL_CALL_NOT_ALLOWED",
      "A trial call is already in progress. Sequential execution allows only 1 active call at a time.",
      409,
      { activeCallAttemptId: activeAttempt.id, status: activeAttempt.status }
    );
  }
}

/**
 * Validates a sequential trial batch before any call is dispatched.
 * Enforces recipient allowance (max 15) and available trial credits independently without partial dispatch.
 */
export async function validateSequentialTrialBatch(
  actor: AuthActor,
  recipientIds: string[]
): Promise<{
  allowance: number;
  remainingCredits: number;
  organizationId: string | null;
}> {
  const snapshot = await getOrganizationTrialStatus(actor.userId);
  const allowance = snapshot.recipientAllowance ?? getTrialRecipientAllowance();
  if (recipientIds.length === 0) {
    throw new AppError("VALIDATION_ERROR", "At least 1 recipient is required.", 400);
  }
  if (recipientIds.length > allowance) {
    throw new AppError(
      "TRIAL_RECIPIENT_LIMIT_EXCEEDED",
      `Trial accounts can dispatch to at most ${allowance} recipients per batch.`,
      400,
      { allowance, requested: recipientIds.length }
    );
  }
  if (!snapshot.hasPaidAccess && recipientIds.length > snapshot.remainingCredits) {
    throw new AppError(
      "TRIAL_CREDITS_INSUFFICIENT",
      `Insufficient trial credits: requested ${recipientIds.length} calls but only ${snapshot.remainingCredits} trial credits remain.`,
      402,
      {
        remainingCredits: snapshot.remainingCredits,
        requested: recipientIds.length,
        minTopupPaise: 30_000,
      }
    );
  }
  if (!snapshot.hasPaidAccess) {
    await assertNoActiveTrialCallForOrganization(actor.userId);
  }
  return {
    allowance,
    remainingCredits: snapshot.remainingCredits,
    organizationId: snapshot.organizationId,
  };
}

/**
 * Atomically and idempotently deducts 1 trial credit ONLY when a trial call
 * successfully connected and completed (durationSeconds > 0).
 * Duplicate webhooks or concurrent callbacks are safely ignored via unique callAttemptId.
 */
export async function deductTrialCreditForCompletedCall(input: {
  userId: string;
  callAttemptId: string;
  durationSeconds: number;
}): Promise<{ deducted: boolean; remainingCredits?: number; failedReason?: string }> {
  if (!input.durationSeconds || input.durationSeconds <= 0) {
    return { deducted: false };
  }
  const access = await getAccountAccessStatus(input.userId);
  if (access.isInternalTeam || access.topupVerified) {
    return { deducted: false };
  }

  const org = await findUserOrganization(input.userId);
  if (!org) {
    await recordTrialDeductionFailure({
      userId: input.userId,
      callAttemptId: input.callAttemptId,
      reason: "ORGANIZATION_NOT_FOUND",
    });
    return { deducted: false, failedReason: "ORGANIZATION_NOT_FOUND" };
  }

  const { prisma } = await import("@/lib/prisma");
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.trialCreditTransaction.findUnique({
        where: { callAttemptId: input.callAttemptId },
        select: { id: true },
      });
      if (existing) {
        return { deducted: false };
      }

      // Guarded atomic increment prevents concurrent overspend or negative remaining credits.
      const updated = await tx.organization.updateMany({
        where: {
          id: org.id,
          trialUsedCredits: { lt: org.trialTotalCredits },
        },
        data: {
          trialUsedCredits: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        return { deducted: false, remainingCredits: 0 };
      }

      const fresh = await tx.organization.findUniqueOrThrow({
        where: { id: org.id },
        select: { trialTotalCredits: true, trialUsedCredits: true },
      });
      const remaining = Math.max(0, fresh.trialTotalCredits - fresh.trialUsedCredits);
      if (remaining === 0) {
        await tx.organization.update({
          where: { id: org.id },
          data: { trialStatus: "EXHAUSTED" },
        });
      }

      await tx.trialCreditTransaction.create({
        data: {
          organizationId: org.id,
          callAttemptId: input.callAttemptId,
          creditDelta: -1,
          balanceAfter: remaining,
          reason: "CONNECTED_TEST_CALL_COMPLETED",
        },
      });

      return { deducted: true, remainingCredits: remaining };
    });
  } catch (error) {
    if (typeof error === "object" && error && (error as { code?: string }).code === "P2002") {
      return { deducted: false };
    }
    await recordTrialDeductionFailure({
      userId: input.userId,
      callAttemptId: input.callAttemptId,
      reason: error instanceof Error ? error.message : "DEDUCTION_TRANSACTION_ERROR",
    });
    throw error;
  }
}

/**
 * Safely reconciles any completed real trial calls that do not yet have a TrialCreditTransaction.
 */
export async function reconcilePendingTrialDeductions(userId?: string): Promise<{
  checked: number;
  reconciled: number;
}> {
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.callAttempt?.findMany !== "function") {
    return { checked: 0, reconciled: 0 };
  }
  const completedAttempts = await prisma.callAttempt.findMany({
    where: {
      ...(userId ? { userId } : {}),
      status: "COMPLETED",
      durationSeconds: { gt: 0 },
      provider: { not: "demo-simulator" },
    },
    select: { id: true, userId: true, durationSeconds: true },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  let reconciled = 0;
  for (const attempt of completedAttempts) {
    const res = await deductTrialCreditForCompletedCall({
      userId: attempt.userId,
      callAttemptId: attempt.id,
      durationSeconds: attempt.durationSeconds ?? 0,
    }).catch(() => ({ deducted: false }));
    if (res.deducted) {
      reconciled += 1;
    }
  }
  return { checked: completedAttempts.length, reconciled };
}
