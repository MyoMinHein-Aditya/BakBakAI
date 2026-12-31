import { Prisma } from "@prisma/client";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { calculateGuestPackageQuote } from "@/modules/wallet/pricing";

function hasDbEnv(): boolean {
  return Boolean(
    process.env.BAKBAK_DB_POOLER_URL || process.env.BAKBAK_DATABASE_URL || process.env.DATABASE_URL
  );
}

export const MIN_INITIAL_TOPUP_PAISE = 30_000; // ₹300 Starter package (50 guests)

/**
 * Normalizes and checks whether an email is in `INTERNAL_TEAM_EMAILS`.
 * Never uses hostname/localhost checks — strictly identity-based.
 */
export function isInternalTeamEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const allowlist = (process.env.INTERNAL_TEAM_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  return allowlist.includes(normalized);
}

export interface AccountAccessStatus {
  isInternalTeam: boolean;
  topupVerified: boolean;
  balancePaise: number;
  minTopupPaise: number;
}

export async function getAccountAccessStatus(userId: string): Promise<AccountAccessStatus> {
  if (process.env.NODE_ENV === "test" && !hasDbEnv()) {
    return {
      isInternalTeam: false,
      topupVerified: true,
      balancePaise: 0,
      minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
    };
  }
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.user?.findUnique !== "function") {
    return {
      isInternalTeam: false,
      topupVerified: true,
      balancePaise: 0,
      minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, balancePaise: true },
  });
  if (!user) {
    return {
      isInternalTeam: false,
      topupVerified: false,
      balancePaise: 0,
      minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
    };
  }

  const isInternalTeam = isInternalTeamEmail(user.email);
  if (isInternalTeam) {
    return {
      isInternalTeam: true,
      topupVerified: true,
      balancePaise: user.balancePaise,
      minTopupPaise: 0,
    };
  }

  const topupAgg = await prisma.walletTransaction.aggregate({
    where: { userId, type: "TOPUP", amountPaise: { gt: 0 } },
    _sum: { amountPaise: true },
  });
  const totalToppedUp = topupAgg._sum.amountPaise ?? 0;
  const topupVerified =
    totalToppedUp >= MIN_INITIAL_TOPUP_PAISE || user.balancePaise >= MIN_INITIAL_TOPUP_PAISE;

  return {
    isInternalTeam: false,
    topupVerified,
    balancePaise: user.balancePaise,
    minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
  };
}

/**
 * Enforces the ₹300 prepaid top-up gate on external customer accounts at the API layer.
 * Internal team accounts and admins are exempt.
 */
export async function requireVerifiedCustomerAccess(actor: AuthActor): Promise<AccountAccessStatus> {
  if (process.env.NODE_ENV === "test" && !hasDbEnv()) {
    return {
      isInternalTeam: false,
      topupVerified: true,
      balancePaise: 0,
      minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
    };
  }
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.user?.findUnique !== "function") {
    return {
      isInternalTeam: false,
      topupVerified: true,
      balancePaise: 0,
      minTopupPaise: MIN_INITIAL_TOPUP_PAISE,
    };
  }

  const status = await getAccountAccessStatus(actor.userId);
  if (status.isInternalTeam || actor.role === "admin" || status.topupVerified) {
    return status;
  }

  throw new AppError(
    "TOPUP_REQUIRED",
    "Minimum ₹300 prepaid top-up is required before accessing calling or campaign features.",
    402,
    { minTopupPaise: MIN_INITIAL_TOPUP_PAISE }
  );
}

/* --------------------- Demo Payment Requests (AuditLog-backed) --------------------- */

export interface PaymentRequestItem {
  id: string;
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  guestCount: number;
  tierId: string;
  tierLabel: string;
  amountPaise: number;
  reference: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedById?: string | null;
  reviewedAt?: string | null;
  createdAt: Date;
}

interface PaymentRequestMeta {
  guestCount: number;
  tierId: string;
  tierLabel: string;
  amountPaise: number;
  reference: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedById?: string | null;
  reviewedAt?: string | null;
}

function parsePaymentMeta(raw: unknown): PaymentRequestMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.amountPaise !== "number" || typeof obj.guestCount !== "number") return null;
  const status = obj.status === "APPROVED" || obj.status === "REJECTED" ? obj.status : "PENDING";
  return {
    guestCount: obj.guestCount,
    tierId: String(obj.tierId ?? "pack-50"),
    tierLabel: String(obj.tierLabel ?? "50 Guests"),
    amountPaise: obj.amountPaise,
    reference: typeof obj.reference === "string" ? obj.reference : null,
    status,
    reviewedById: typeof obj.reviewedById === "string" ? obj.reviewedById : null,
    reviewedAt: typeof obj.reviewedAt === "string" ? obj.reviewedAt : null,
  };
}

export async function submitPaymentRequest(input: {
  userId: string;
  guestCount: number;
  reference?: string | null;
}): Promise<PaymentRequestItem> {
  const quote = calculateGuestPackageQuote(input.guestCount);
  if (quote.recommendedTopupPaise < MIN_INITIAL_TOPUP_PAISE) {
    throw new ValidationError("Minimum initial top-up is ₹300 (50 guests starter package)");
  }

  const meta: PaymentRequestMeta = {
    guestCount: quote.guestCount,
    tierId: quote.tierId,
    tierLabel: quote.label,
    amountPaise: quote.recommendedTopupPaise,
    reference: input.reference?.trim() || null,
    status: "PENDING",
  };

  const { prisma } = await import("@/lib/prisma");
  const created = await prisma.auditLog.create({
    data: {
      userId: input.userId,
      action: "PAYMENT_REQUEST_CREATED",
      entityType: "PAYMENT_REQUEST",
      entityId: `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      metadata: meta as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    id: created.id,
    userId: input.userId,
    ...meta,
    createdAt: created.createdAt,
  };
}

export async function listPaymentRequestsForUser(userId: string): Promise<PaymentRequestItem[]> {
  const { prisma } = await import("@/lib/prisma");
  if (typeof prisma.auditLog?.findMany !== "function") return [];
  const rows = await prisma.auditLog.findMany({
    where: { userId, entityType: "PAYMENT_REQUEST" },
    orderBy: { createdAt: "desc" },
    take: 25,
  });
  return rows
    .map((r) => {
      const meta = parsePaymentMeta(r.metadata);
      if (!meta) return null;
      return { id: r.id, userId: r.userId ?? userId, ...meta, createdAt: r.createdAt };
    })
    .filter((x): x is PaymentRequestItem => x !== null);
}

export async function listAllPaymentRequests(): Promise<PaymentRequestItem[]> {
  const { prisma } = await import("@/lib/prisma");
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "PAYMENT_REQUEST" },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { user: { select: { name: true, email: true } } },
  });
  const items: PaymentRequestItem[] = [];
  for (const r of rows) {
    const meta = parsePaymentMeta(r.metadata);
    if (!meta || !r.userId) continue;
    items.push({
      id: r.id,
      userId: r.userId,
      userName: r.user?.name ?? null,
      userEmail: r.user?.email ?? null,
      ...meta,
      createdAt: r.createdAt,
    });
  }
  return items;
}

export async function approvePaymentRequest(input: {
  requestId: string;
  adminId: string;
}): Promise<{ request: PaymentRequestItem; balancePaise: number }> {
  const { prisma } = await import("@/lib/prisma");
  const row = await prisma.auditLog.findFirst({
    where: { id: input.requestId, entityType: "PAYMENT_REQUEST" },
  });
  if (!row || !row.userId) throw new NotFoundError("Payment request not found");

  const meta = parsePaymentMeta(row.metadata);
  if (!meta) throw new ValidationError("Invalid payment request metadata");
  if (meta.status === "APPROVED") {
    throw new ConflictError("Payment request has already been approved");
  }
  if (meta.status === "REJECTED") {
    throw new ConflictError("Rejected payment request cannot be approved");
  }

  // Credit wallet idempotently using `payreq:<id>` so duplicate credits cannot occur.
  const { adjustWallet } = await import("@/modules/wallet");
  const creditResult = await adjustWallet({
    adminId: input.adminId,
    userId: row.userId,
    amountPaise: meta.amountPaise,
    note: `Approved ${meta.tierLabel} (${meta.guestCount} guests)${meta.reference ? ` · Ref: ${meta.reference}` : ""}`,
    idempotencyKey: `payreq:${row.id}`,
  });

  const updatedMeta: PaymentRequestMeta = {
    ...meta,
    status: "APPROVED",
    reviewedById: input.adminId,
    reviewedAt: new Date().toISOString(),
  };

  await prisma.auditLog.update({
    where: { id: row.id },
    data: {
      action: "PAYMENT_REQUEST_APPROVED",
      metadata: updatedMeta as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    request: { id: row.id, userId: row.userId, ...updatedMeta, createdAt: row.createdAt },
    balancePaise: creditResult.balancePaise,
  };
}

export async function rejectPaymentRequest(input: {
  requestId: string;
  adminId: string;
}): Promise<PaymentRequestItem> {
  const { prisma } = await import("@/lib/prisma");
  const row = await prisma.auditLog.findFirst({
    where: { id: input.requestId, entityType: "PAYMENT_REQUEST" },
  });
  if (!row || !row.userId) throw new NotFoundError("Payment request not found");

  const meta = parsePaymentMeta(row.metadata);
  if (!meta) throw new ValidationError("Invalid payment request metadata");
  if (meta.status === "APPROVED") {
    throw new ConflictError("Approved payment request cannot be rejected");
  }
  if (meta.status === "REJECTED") {
    throw new ConflictError("Payment request has already been rejected");
  }

  const updatedMeta: PaymentRequestMeta = {
    ...meta,
    status: "REJECTED",
    reviewedById: input.adminId,
    reviewedAt: new Date().toISOString(),
  };

  await prisma.auditLog.update({
    where: { id: row.id },
    data: {
      action: "PAYMENT_REQUEST_REJECTED",
      metadata: updatedMeta as unknown as Prisma.InputJsonValue,
    },
  });

  return { id: row.id, userId: row.userId, ...updatedMeta, createdAt: row.createdAt };
}
