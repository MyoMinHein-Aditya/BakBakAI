import { getServerEnv } from "@/config/env";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, type AuthActor } from "@/modules/auth";
import { listStandardPackageQuotes, PRICING_ASSUMPTIONS } from "@/modules/wallet/pricing";

/**
 * Pay-as-you-go billing. Every amount is whole paise (100 paise = 1 rupee), GST included.
 * The balance lives on the user and every change is written to an append-only ledger.
 */

export const MAX_TOPUP_PAISE = 10_000_000; // Rs 1,00,000 per manual entry

export function getCallPricePaise(): number {
  return getServerEnv().CALL_PRICE_PAISE;
}

/**
 * Maximum billable minutes a single live call can consume (accounting for Exotel's
 * MAX_CALL_SECONDS + 30s teardown buffer) so pre-authorization never under-authorizes.
 */
export function getMaxBillableMinutesPerCall(): number {
  const maxCallSeconds = getServerEnv().MAX_CALL_SECONDS ?? 60;
  return billableMinutes(maxCallSeconds + 30);
}

export function formatRupees(paise: number): string {
  return `Rs ${(paise / 100).toFixed(2)}`;
}

export function insufficientBalanceError(balancePaise: number, neededPaise: number): AppError {
  return new AppError(
    "INSUFFICIENT_BALANCE",
    `Not enough balance. Calls are billed per minute, and this needs at least ${formatRupees(neededPaise)} (one minute per guest) but the wallet has ${formatRupees(balancePaise)}. Ask the BakBak admin to add credit.`,
    402,
    { balancePaise, neededPaise }
  );
}

/** What the call and webhook services need from billing. Injectable so tests need no database. */
export interface CallBilling {
  /** Throws INSUFFICIENT_BALANCE when the wallet cannot pay for max possible call duration. */
  assertCanAfford(userId: string, callCount: number, maxMinutesPerCall?: number): Promise<void>;
  /**
   * Bills a finished call: price per started minute, once per call. Takes at most what is in
   * the wallet, so the balance never goes below zero.
   */
  chargeCompletedCall(input: { userId: string; callAttemptId: string; durationSeconds: number; label?: string }): Promise<void>;
}

/** Every started minute is billed in full: 61 seconds is 2 minutes. */
export function billableMinutes(durationSeconds: number): number {
  return durationSeconds > 0 ? Math.ceil(durationSeconds / 60) : 0;
}

export const walletCallBilling: CallBilling = {
  async assertCanAfford(userId, callCount, maxMinutesPerCall = getMaxBillableMinutesPerCall()) {
    const needed = getCallPricePaise() * callCount * Math.max(1, maxMinutesPerCall);
    if (needed === 0) return;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { balancePaise: true } });
    const balance = user?.balancePaise ?? 0;
    if (balance < needed) throw insufficientBalanceError(balance, needed);
  },

  async chargeCompletedCall({ userId, callAttemptId, durationSeconds, label }) {
    const minutes = billableMinutes(durationSeconds);
    const cost = minutes * getCallPricePaise();
    if (cost === 0) return;

    try {
      await prisma.$transaction(async (tx) => {
        const already = await tx.walletTransaction.findUnique({ where: { callAttemptId }, select: { id: true } });
        if (already) return;

        const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { balancePaise: true } });
        const taken = Math.min(cost, user.balancePaise);
        if (taken > 0) {
          // Guarded decrement: a concurrent charge cannot push the balance below zero.
          const updated = await tx.user.updateMany({
            where: { id: userId, balancePaise: { gte: taken } },
            data: { balancePaise: { decrement: taken } },
          });
          if (updated.count === 0) throw new Error("WALLET_RACE");
        }
        const after = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { balancePaise: true } });
        const shortfall = cost - taken;
        await tx.walletTransaction.create({
          data: {
            userId,
            type: "CALL_CHARGE",
            amountPaise: -taken,
            balanceAfterPaise: after.balancePaise,
            callAttemptId,
            note:
              `${minutes} min x ${formatRupees(getCallPricePaise())}` +
              (label ? ` - ${label}` : "") +
              (shortfall > 0 ? ` (wallet was short by ${formatRupees(shortfall)})` : ""),
          },
        });
      });
    } catch (error) {
      // Unique callAttemptId: another request billed this call first. That is fine.
      if (typeof error === "object" && error && (error as { code?: string }).code === "P2002") return;
      throw error;
    }
  },
};

/** Super admins are users with the ADMIN role, plus any email listed in SUPER_ADMIN_EMAILS. */
export function isSuperAdminProfile(role: string, email: string | null | undefined): boolean {
  if (role === "ADMIN" || role === "admin") return true;
  const listed = (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return !!email && listed.includes(email.toLowerCase());
}

export async function isSuperAdmin(userId: string): Promise<boolean> {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { role: true, email: true },
  });
  return !!user && isSuperAdminProfile(user.role, user.email);
}

/** Route guard: signed in and a super admin, or 401 / 403. */
export async function requireSuperAdmin(request: Request): Promise<AuthActor> {
  const actor = await requireAuth(request);
  if (!(await isSuperAdmin(actor.userId))) {
    throw new ForbiddenError("Super admin access required");
  }
  return actor;
}

export interface WalletUserRow {
  userId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  balancePaise: number;
  totalToppedUpPaise: number;
  totalSpentPaise: number;
  callsCharged: number;
  eventCount: number;
  lastCallAt: Date | null;
  joinedAt: Date;
}

export interface AdminOverview {
  callPricePaise: number;
  totals: {
    users: number;
    balancePaise: number;
    toppedUpPaise: number;
    spentPaise: number;
    callsCharged: number;
  };
  users: WalletUserRow[];
}

/** Every user with their remaining balance and usage, newest sign-ups last. */
export async function getAdminOverview(): Promise<AdminOverview> {
  const [users, ledger, lastCalls] = await Promise.all([
    prisma.user.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        phoneE164: true,
        role: true,
        balancePaise: true,
        createdAt: true,
        _count: { select: { events: true } },
      },
    }),
    prisma.walletTransaction.groupBy({
      by: ["userId", "type"],
      _sum: { amountPaise: true },
      _count: { _all: true },
    }),
    prisma.callAttempt.groupBy({ by: ["userId"], _max: { createdAt: true } }),
  ]);

  const lastCallByUser = new Map(lastCalls.map((row) => [row.userId, row._max.createdAt]));
  const ledgerByUser = new Map<string, { topped: number; spent: number; calls: number }>();
  for (const row of ledger) {
    const entry = ledgerByUser.get(row.userId) ?? { topped: 0, spent: 0, calls: 0 };
    const sum = row._sum.amountPaise ?? 0;
    if (row.type === "CALL_CHARGE") {
      entry.spent += -sum;
      entry.calls += row._count._all;
    } else if (sum > 0) {
      entry.topped += sum;
    } else {
      entry.spent += -sum;
    }
    ledgerByUser.set(row.userId, entry);
  }

  const rows: WalletUserRow[] = users.map((user) => {
    const entry = ledgerByUser.get(user.id) ?? { topped: 0, spent: 0, calls: 0 };
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      phone: user.phoneE164,
      role: user.role,
      balancePaise: user.balancePaise,
      totalToppedUpPaise: entry.topped,
      totalSpentPaise: entry.spent,
      callsCharged: entry.calls,
      eventCount: user._count.events,
      lastCallAt: lastCallByUser.get(user.id) ?? null,
      joinedAt: user.createdAt,
    };
  });

  return {
    callPricePaise: getCallPricePaise(),
    totals: {
      users: rows.length,
      balancePaise: rows.reduce((sum, row) => sum + row.balancePaise, 0),
      toppedUpPaise: rows.reduce((sum, row) => sum + row.totalToppedUpPaise, 0),
      spentPaise: rows.reduce((sum, row) => sum + row.totalSpentPaise, 0),
      callsCharged: rows.reduce((sum, row) => sum + row.callsCharged, 0),
    },
    users: rows,
  };
}

/**
 * Adds (positive) or removes (negative) credit. A removal can never take the balance below zero.
 * Positive amounts are recorded as TOPUP, negative ones as ADJUSTMENT.
 */
export async function adjustWallet(input: {
  adminId: string;
  userId: string;
  amountPaise: number;
  note?: string | null;
  idempotencyKey?: string | null;
}): Promise<{ balancePaise: number; duplicate?: boolean }> {
  const { adminId, userId, amountPaise } = input;
  if (!Number.isInteger(amountPaise) || amountPaise === 0) {
    throw new ValidationError("Amount must be a whole number of paise and not zero");
  }
  if (Math.abs(amountPaise) > MAX_TOPUP_PAISE) {
    throw new ValidationError(`Amount cannot be more than ${formatRupees(MAX_TOPUP_PAISE)} at once`);
  }

  const refTag = input.idempotencyKey?.trim() ? `[ref:${input.idempotencyKey.trim()}]` : null;

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true, balancePaise: true } });
    if (!user) throw new NotFoundError("User not found");

    if (refTag) {
      const existing = await tx.walletTransaction.findFirst({
        where: { userId, note: { contains: refTag } },
        select: { id: true },
      });
      if (existing) {
        return { balancePaise: user.balancePaise, duplicate: true };
      }
    }

    const updated = await tx.user.updateMany({
      where: amountPaise < 0 ? { id: userId, balancePaise: { gte: -amountPaise } } : { id: userId },
      data: { balancePaise: { increment: amountPaise } },
    });
    if (updated.count === 0) {
      const current = await tx.user.findUnique({ where: { id: userId }, select: { balancePaise: true } });
      throw new ValidationError(
        `Cannot remove ${formatRupees(-amountPaise)}; the balance is only ${formatRupees(current?.balancePaise ?? 0)}`
      );
    }
    const after = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { balancePaise: true } });
    const baseNote = input.note?.trim() || "";
    const fullNote = refTag ? (baseNote ? `${baseNote} ${refTag}` : refTag) : baseNote || null;
    await tx.walletTransaction.create({
      data: {
        userId,
        type: amountPaise > 0 ? "TOPUP" : "ADJUSTMENT",
        amountPaise,
        balanceAfterPaise: after.balancePaise,
        note: fullNote,
        createdById: adminId,
      },
    });
    return { balancePaise: after.balancePaise };
  });
}

/** The signed-in user's own balance, package quotes, and recent ledger entries. */
export async function getMyWallet(userId: string) {
  const { getOrganizationTrialStatus } = await import("@/modules/wallet/trial");
  const [user, transactions, topupAgg, trial, recentAttempts] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { email: true, balancePaise: true } }),
    prisma.walletTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, type: true, amountPaise: true, balanceAfterPaise: true, callAttemptId: true, note: true, createdAt: true },
    }),
    prisma.walletTransaction.aggregate({
      where: { userId, type: "TOPUP", amountPaise: { gt: 0 } },
      _sum: { amountPaise: true },
    }),
    getOrganizationTrialStatus(userId),
    typeof prisma.callAttempt?.findMany === "function"
      ? prisma.callAttempt.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true,
            status: true,
            durationSeconds: true,
            createdAt: true,
            callJob: {
              select: {
                event: { select: { title: true } },
                guest: { select: { name: true, phoneE164: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);
  const price = getCallPricePaise();
  const maxMinutesPerCall = getMaxBillableMinutesPerCall();
  const balance = user?.balancePaise ?? 0;
  const emailNormalized = (user?.email ?? "").trim().toLowerCase();
  const internalList = (process.env.INTERNAL_TEAM_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const isInternalTeam = Boolean(emailNormalized && internalList.includes(emailNormalized));
  const totalToppedUp = topupAgg._sum.amountPaise ?? 0;
  const topupVerified = isInternalTeam || totalToppedUp >= 30_000 || balance >= 30_000;
  const trialLedgerRaw =
    trial.organizationId && typeof prisma.trialCreditTransaction?.findMany === "function"
      ? await prisma.trialCreditTransaction
          .findMany({
            where: { organizationId: trial.organizationId },
            orderBy: { createdAt: "desc" },
            take: 50,
            select: {
              id: true,
              organizationId: true,
              callAttemptId: true,
              creditDelta: true,
              balanceAfter: true,
              reason: true,
              createdAt: true,
            },
          })
          .catch(() => [])
      : [];
  const trialAttemptIds = new Set(
    trialLedgerRaw.map((t) => t.callAttemptId).filter((id): id is string => Boolean(id))
  );
  const attemptById = new Map(recentAttempts.map((a) => [a.id, a]));
  const trialLedger = trialLedgerRaw.map((tx) => {
    const linkedAttempt = tx.callAttemptId ? attemptById.get(tx.callAttemptId) : undefined;
    return {
      id: tx.id,
      organizationId: tx.organizationId,
      callAttemptId: tx.callAttemptId,
      eventName: linkedAttempt?.callJob?.event?.title ?? null,
      guestName:
        linkedAttempt?.callJob?.guest?.name ??
        linkedAttempt?.callJob?.guest?.phoneE164 ??
        null,
      transactionType: tx.reason,
      creditAmount: Math.abs(tx.creditDelta),
      creditDelta: tx.creditDelta,
      creditBalanceBefore: tx.balanceAfter - tx.creditDelta,
      creditBalanceAfter: tx.balanceAfter,
      status: "VERIFIED",
      billingCoverage: "Covered by Trial Credit",
      idempotencyReference: tx.callAttemptId ?? tx.id,
      createdAt: tx.createdAt,
    };
  });

  const chargeByAttemptId = new Map(
    transactions
      .filter((t) => t.callAttemptId && t.type === "CALL_CHARGE")
      .map((t) => [t.callAttemptId as string, Math.abs(t.amountPaise)])
  );
  const billingBreakdown = recentAttempts.map((a) => {
    const durationSec = a.durationSeconds ?? 0;
    const billedMins = billableMinutes(durationSec);
    const isTrialCovered = trialAttemptIds.has(a.id);
    const deducted = isTrialCovered ? 0 : (chargeByAttemptId.get(a.id) ?? 0);
    return {
      callId: a.id,
      eventName: a.callJob?.event?.title ?? "—",
      guestName: a.callJob?.guest?.name ?? a.callJob?.guest?.phoneE164 ?? "Guest",
      calledAt: a.createdAt,
      durationSeconds: durationSec,
      billableMinutes: billedMins,
      appliedRatePaise: isTrialCovered ? 0 : price,
      amountDeductedPaise: deducted,
      isTrialCovered,
      billingCoverage: isTrialCovered ? "Covered by Trial Credit" : "Paid Wallet",
      status: a.status,
    };
  });
  return {
    balancePaise: balance,
    callPricePaise: price,
    maxMinutesPerCall,
    minBalancePerCallPaise: price * maxMinutesPerCall,
    minutesRemaining: price === 0 ? null : Math.floor(balance / price),
    isInternalTeam,
    topupVerified,
    minTopupPaise: isInternalTeam ? 0 : 30_000,
    trial,
    trialLedger,
    packages: listStandardPackageQuotes(),
    pricingAssumptions: PRICING_ASSUMPTIONS,
    transactions,
    billingBreakdown,
  };
}
