import { randomUUID } from "node:crypto";
import type { OrganizationMemberRole, OrganizationStatus } from "@prisma/client";
import { getServerEnv, resolveSarvamLlmModel } from "@/config/env";
import { parseUtcDateRange, toIstDayKey } from "@/lib/datetime";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { listApiErrorEvents } from "@/lib/monitoring-events";
import { prisma } from "@/lib/prisma";
import { requireAuth, type AuthActor } from "@/modules/auth";
import { pingRedis } from "@/lib/redis";

export type PlatformRole = "SUPER_ADMIN" | "ORGANIZATION_ADMIN" | "ORGANIZATION_USER";

export interface SuperAdminActor extends AuthActor {
  platformRole: "SUPER_ADMIN";
  email: string | null;
}

/**
 * Verifies platform-level SUPER_ADMIN privileges server-side.
 * Never trusts frontend role claims.
 */
export async function requirePlatformSuperAdmin(request: Request): Promise<SuperAdminActor> {
  const actor = await requireAuth(request);
  const user = await prisma.user.findFirst({
    where: { id: actor.userId, deletedAt: null },
    select: { id: true, role: true, email: true },
  });
  if (!user) {
    throw new ForbiddenError("Super Admin access required");
  }
  const listed = (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const isSuper =
    user.role === "ADMIN" || (!!user.email && listed.includes(user.email.trim().toLowerCase()));
  if (!isSuper) {
    throw new ForbiddenError("Super Admin access required");
  }
  return {
    userId: user.id,
    role: "admin",
    platformRole: "SUPER_ADMIN",
    email: user.email,
  };
}

/**
 * Enforces organization-scoped tenant isolation.
 * Regular users & Org Admins can ONLY access organizations they are members of.
 */
export async function requireOrganizationAccess(
  request: Request,
  organizationId: string,
  options: { requiredRole?: OrganizationMemberRole } = {}
): Promise<{ actor: AuthActor; memberRole: OrganizationMemberRole }> {
  const actor = await requireAuth(request);
  const membership = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId,
        userId: actor.userId,
      },
    },
    select: {
      role: true,
      organization: { select: { deletedAt: true, status: true } },
    },
  });
  if (!membership || membership.organization.deletedAt !== null) {
    throw new ForbiddenError("Organization access denied");
  }
  if (
    options.requiredRole === "ORGANIZATION_ADMIN" &&
    membership.role !== "ORGANIZATION_ADMIN"
  ) {
    throw new ForbiddenError("Organization Admin privileges required");
  }
  return { actor, memberRole: membership.role };
}

export async function ensureUserOrganization(
  userId: string,
  name?: string | null,
  email?: string | null
): Promise<string> {
  const existing = await prisma.organizationMember.findFirst({
    where: { userId, organization: { deletedAt: null } },
    select: { organizationId: true },
  });
  if (existing) {
    return existing.organizationId;
  }
  const orgId = randomUUID();
  const orgName =
    name?.trim()
      ? `${name.trim()}'s Organization`
      : email?.trim()
        ? `${email.trim().split("@")[0]} Organization`
        : "Client Organization";
  await prisma.$transaction(async (tx) => {
    await tx.organization.create({
      data: {
        id: orgId,
        name: orgName,
        slug: `org-${userId.slice(0, 8)}-${orgId.slice(0, 4)}`,
        status: "ACTIVE",
        ownerId: userId,
        trialStatus: "ACTIVE",
        trialTotalCredits: 5,
        trialUsedCredits: 0,
        trialAllocatedAt: new Date(),
        lastActiveAt: new Date(),
      },
    });
    await tx.organizationMember.create({
      data: {
        organizationId: orgId,
        userId,
        role: "ORGANIZATION_ADMIN",
      },
    });
    if (typeof tx.trialCreditTransaction?.create === "function") {
      await tx.trialCreditTransaction.create({
        data: {
          organizationId: orgId,
          creditDelta: 5,
          balanceAfter: 5,
          reason: "TRIAL_INITIAL_ALLOCATION",
        },
      });
    }
  });
  return orgId;
}

export async function getSuperAdminOverview(params?: {
  days?: number;
  from?: string;
  to?: string;
}) {
  const { fromDate, toDate } = parseUtcDateRange({
    from: params?.from,
    to: params?.to,
    defaultDays: params?.days ?? 14,
  });
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [
    totalOrganizations,
    activeOrganizations,
    inactiveOrganizations,
    suspendedOrganizations,
    recentlyActiveOrganizations,
    totalRegisteredUsers,
    totalEvents,
    totalCampaigns,
    totalCalls,
    successfulCalls,
    failedCalls,
    pendingCalls,
    durationAgg,
    billedAgg,
    pendingRequests,
    walletAggregate,
    recentOrganizations,
    recentAttempts,
  ] = await Promise.all([
    prisma.organization.count({ where: { deletedAt: null } }),
    prisma.organization.count({ where: { deletedAt: null, status: "ACTIVE" } }),
    prisma.organization.count({ where: { deletedAt: null, status: "INACTIVE" } }),
    prisma.organization.count({ where: { deletedAt: null, status: "SUSPENDED" } }),
    prisma.organization.count({
      where: { deletedAt: null, lastActiveAt: { gte: sevenDaysAgo } },
    }),
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.event.count({ where: { deletedAt: null } }),
    prisma.campaign.count(),
    prisma.callAttempt.count(),
    prisma.callAttempt.count({ where: { status: "COMPLETED" } }),
    prisma.callAttempt.count({ where: { status: "FAILED" } }),
    prisma.callAttempt.count({ where: { status: { in: ["QUEUED", "INITIATED", "RINGING"] } } }),
    prisma.callAttempt.aggregate({ _sum: { durationSeconds: true } }),
    prisma.walletTransaction.aggregate({
      where: { type: "CALL_CHARGE" },
      _sum: { amountPaise: true },
    }),
    prisma.auditLog.findMany({
      where: { action: "PAYMENT_REQUEST_CREATED" },
      select: { entityId: true, metadata: true },
    }),
    prisma.user.aggregate({
      where: { deletedAt: null },
      _sum: { balancePaise: true },
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      orderBy: [{ lastActiveAt: "desc" }, { createdAt: "desc" }],
      take: 6,
      select: {
        id: true,
        name: true,
        status: true,
        billingStatus: true,
        serviceEnabled: true,
        trialStatus: true,
        trialTotalCredits: true,
        trialUsedCredits: true,
        lastActiveAt: true,
        createdAt: true,
        owner: { select: { email: true, name: true, balancePaise: true } },
        _count: { select: { members: true, events: true } },
      },
    }),
    prisma.callAttempt.findMany({
      where: { createdAt: { gte: fromDate, lte: toDate } },
      select: { createdAt: true, status: true, durationSeconds: true },
    }),
  ]);

  const decidedIds = new Set(
    (
      await prisma.auditLog.findMany({
        where: { action: { in: ["PAYMENT_REQUEST_APPROVED", "PAYMENT_REQUEST_REJECTED"] } },
        select: { entityId: true },
      })
    ).map((r) => r.entityId)
  );
  let pendingPaymentsCount = 0;
  let pendingPaymentsPaise = 0;
  for (const req of pendingRequests) {
    if (!decidedIds.has(req.entityId)) {
      pendingPaymentsCount += 1;
      const meta = (req.metadata ?? {}) as { amountPaise?: number };
      pendingPaymentsPaise += typeof meta.amountPaise === "number" ? meta.amountPaise : 0;
    }
  }

  const dailyMap = new Map<string, { date: string; calls: number; completed: number; failed: number; durationSeconds: number }>();
  for (const attempt of recentAttempts) {
    const day = toIstDayKey(attempt.createdAt);
    const cur = dailyMap.get(day) ?? { date: day, calls: 0, completed: 0, failed: 0, durationSeconds: 0 };
    cur.calls += 1;
    if (attempt.status === "COMPLETED") cur.completed += 1;
    if (attempt.status === "FAILED") cur.failed += 1;
    cur.durationSeconds += attempt.durationSeconds ?? 0;
    dailyMap.set(day, cur);
  }

  const [costSummary, redisHealth] = await Promise.all([
    prisma.callCostRecord
      .aggregate({
        where: { isDemo: false },
        _sum: {
          estimatedProviderCostPaise: true,
          reconciledProviderCostPaise: true,
          customerChargePaise: true,
        },
        _count: { id: true },
      })
      .catch(() => null),
    pingRedis().catch(() => ({ ok: false })),
  ]);
  const recentErrors = listApiErrorEvents();

  return {
    counts: {
      totalOrganizations,
      activeOrganizations,
      inactiveOrganizations,
      suspendedOrganizations,
      recentlyActiveOrganizations,
    },
    aggregateUsage: {
      totalRegisteredUsers,
      totalEvents,
      totalCampaigns,
      totalCalls,
      successfulCalls,
      failedCalls,
      pendingCalls,
      totalCallDurationSeconds: durationAgg._sum.durationSeconds ?? 0,
      totalBilledPaise: Math.abs(billedAgg._sum.amountPaise ?? 0),
      pendingPaymentsCount,
      pendingPaymentsPaise,
      totalWalletBalancePaise: walletAggregate._sum.balancePaise ?? 0,
    },
    providerCostSummary: {
      recordCount: costSummary?._count.id ?? 0,
      estimatedProviderCostPaise: costSummary?._sum.estimatedProviderCostPaise ?? null,
      reconciledProviderCostPaise: costSummary?._sum.reconciledProviderCostPaise ?? null,
      customerChargePaise: costSummary?._sum.customerChargePaise ?? null,
    },
    systemHealth: {
      nextjs: "healthy" as const,
      postgres: "healthy" as const,
      redis: redisHealth.ok ? ("healthy" as const) : ("unavailable" as const),
      recentErrorsCount: recentErrors.length,
    },
    recentCriticalAlerts: recentErrors.slice(0, 5),
    dailySeries: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    recentOrganizations: recentOrganizations.map((org) => ({
      id: org.id,
      name: org.name,
      status: org.status,
      billingStatus: org.billingStatus,
      serviceEnabled: org.serviceEnabled,
      trialStatus: org.trialStatus,
      trialTotalCredits: org.trialTotalCredits,
      trialUsedCredits: org.trialUsedCredits,
      trialRemainingCredits: Math.max(0, org.trialTotalCredits - org.trialUsedCredits),
      lastActiveAt: org.lastActiveAt,
      createdAt: org.createdAt,
      ownerEmail: org.owner.email,
      ownerName: org.owner.name,
      walletBalancePaise: org.owner.balancePaise,
      memberCount: org._count.members,
      eventsCount: org._count.events,
    })),
  };
}

export async function listOrganizations(params: {
  q?: string;
  status?: string;
  billingStatus?: string;
  serviceEnabled?: string;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 12));
  const q = params.q?.trim();
  const statusFilter =
    params.status && ["ACTIVE", "INACTIVE", "SUSPENDED"].includes(params.status.toUpperCase())
      ? (params.status.toUpperCase() as OrganizationStatus)
      : undefined;
  const billingFilter =
    params.billingStatus && params.billingStatus !== "ALL"
      ? params.billingStatus.toUpperCase()
      : undefined;
  const serviceFilter =
    params.serviceEnabled === "true"
      ? true
      : params.serviceEnabled === "false"
        ? false
        : undefined;

  const where = {
    deletedAt: null,
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(billingFilter ? { billingStatus: billingFilter } : {}),
    ...(serviceFilter !== undefined ? { serviceEnabled: serviceFilter } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { id: { contains: q, mode: "insensitive" as const } },
            { owner: { email: { contains: q, mode: "insensitive" as const } } },
            { owner: { name: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const sortDir = params.sortDir === "asc" ? ("asc" as const) : ("desc" as const);
  const orderBy =
    params.sortBy === "name"
      ? { name: sortDir }
      : params.sortBy === "lastActiveAt"
        ? { lastActiveAt: sortDir }
        : { createdAt: sortDir };

  const [total, rows] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        billingStatus: true,
        serviceEnabled: true,
        testModeEnabled: true,
        testCallLimit: true,
        trialStatus: true,
        trialTotalCredits: true,
        trialUsedCredits: true,
        trialAllocatedAt: true,
        lastActiveAt: true,
        createdAt: true,
        owner: {
          select: {
            id: true,
            email: true,
            name: true,
            balancePaise: true,
            _count: {
              select: {
                events: true,
                campaigns: true,
                callAttempts: true,
              },
            },
          },
        },
        _count: {
          select: { members: true, events: true },
        },
      },
    }),
  ]);

  return {
    items: rows.map((org) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      status: org.status,
      billingStatus: org.billingStatus,
      serviceEnabled: org.serviceEnabled,
      trialStatus: org.trialStatus,
      trialTotalCredits: org.trialTotalCredits,
      trialUsedCredits: org.trialUsedCredits,
      trialRemainingCredits: Math.max(0, org.trialTotalCredits - org.trialUsedCredits),
      testModeEnabled: org.testModeEnabled,
      testCallLimit: org.testCallLimit,
      createdAt: org.createdAt,
      lastActiveAt: org.lastActiveAt,
      ownerEmail: org.owner.email,
      ownerName: org.owner.name,
      walletBalancePaise: org.owner.balancePaise,
      memberCount: org._count.members,
      aggregateUsage: {
        eventsCount: Math.max(org._count.events, org.owner._count.events),
        campaignsCount: org.owner._count.campaigns,
        callsCount: org.owner._count.callAttempts,
      },
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

/**
 * Scoped organization management view for Super Admin.
 * Enforces tenant privacy: NEVER returns private transcripts, call recordings, or guest PII.
 */
export async function getOrganizationDetailForSuperAdmin(
  organizationId: string,
  adminActor: SuperAdminActor
) {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      billingStatus: true,
      serviceEnabled: true,
      testModeEnabled: true,
      testCallLimit: true,
      lastActiveAt: true,
      createdAt: true,
      updatedAt: true,
      owner: {
        select: {
          id: true,
          email: true,
          name: true,
          balancePaise: true,
          _count: {
            select: { events: true, campaigns: true, callAttempts: true },
          },
        },
      },
      members: {
        select: {
          id: true,
          role: true,
          createdAt: true,
          user: { select: { id: true, email: true, name: true } },
        },
      },
    },
  });

  if (!org) {
    throw new NotFoundError("Organization not found");
  }

  const [recentActivity, durationAgg] = await Promise.all([
    prisma.auditLog
      .findMany({
        where: { entityId: org.id },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, action: true, createdAt: true, metadata: true, user: { select: { email: true } } },
      })
      .catch(() => []),
    prisma.callAttempt
      .aggregate({
        where: { userId: org.owner.id },
        _sum: { durationSeconds: true },
      })
      .catch(() => ({ _sum: { durationSeconds: 0 } })),
  ]);

  await prisma.auditLog.create({
    data: {
      userId: adminActor.userId,
      actorId: adminActor.userId,
      action: "SUPER_ADMIN_VIEW_ORGANIZATION",
      entityType: "Organization",
      entityId: org.id,
      metadata: { organizationId: org.id, status: org.status },
    },
  }).catch(() => undefined);

  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    billingStatus: org.billingStatus,
    serviceEnabled: org.serviceEnabled,
    testModeEnabled: org.testModeEnabled,
    testCallLimit: org.testCallLimit,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
    lastActiveAt: org.lastActiveAt,
    owner: {
      id: org.owner.id,
      email: org.owner.email,
      name: org.owner.name,
    },
    walletBalancePaise: org.owner.balancePaise,
    totalDurationSeconds: durationAgg._sum.durationSeconds ?? 0,
    aggregateUsage: {
      eventsCount: org.owner._count.events,
      campaignsCount: org.owner._count.campaigns,
      callsCount: org.owner._count.callAttempts,
      memberCount: org.members.length,
    },
    members: org.members.map((m) => ({
      id: m.id,
      role: m.role,
      joinedAt: m.createdAt,
      userId: m.user.id,
      email: m.user.email,
      name: m.user.name,
    })),
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      action: a.action,
      actorEmail: a.user?.email ?? null,
      createdAt: a.createdAt,
      metadata: a.metadata,
    })),
    privacyNotice:
      "Tenant privacy enforced: private call recordings, transcripts, and guest phone numbers are restricted from platform-level views.",
  };
}

export async function accessOrganizationWorkspaceForSuperAdmin(
  organizationId: string,
  adminActor: SuperAdminActor
) {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: {
      id: true,
      name: true,
      status: true,
      billingStatus: true,
      serviceEnabled: true,
      testModeEnabled: true,
      testCallLimit: true,
      ownerId: true,
    },
  });
  if (!org) {
    throw new NotFoundError("Organization not found");
  }
  await prisma.auditLog.create({
    data: {
      userId: adminActor.userId,
      actorId: adminActor.userId,
      action: "SUPER_ADMIN_WORKSPACE_ACCESS",
      entityType: "Organization",
      entityId: org.id,
      metadata: {
        organizationId: org.id,
        organizationName: org.name,
        adminEmail: adminActor.email,
        tenantIsolated: true,
      },
    },
  }).catch(() => undefined);

  return {
    organizationId: org.id,
    organizationName: org.name,
    status: org.status,
    billingStatus: org.billingStatus,
    serviceEnabled: org.serviceEnabled,
    testModeEnabled: org.testModeEnabled,
    testCallLimit: org.testCallLimit,
    loggedInAdminPreserved: true,
  };
}

export async function createOrganizationForOwner(
  input: { name: string; ownerEmail: string; status?: OrganizationStatus },
  adminActor: SuperAdminActor
) {
  const cleanName = input.name.trim();
  const cleanEmail = input.ownerEmail.trim().toLowerCase();
  if (!cleanName || !cleanEmail) {
    throw new ValidationError("Organization name and ownerEmail are required");
  }
  const owner = await prisma.user.findFirst({
    where: { email: cleanEmail, deletedAt: null },
    select: { id: true, email: true, name: true },
  });
  if (!owner) {
    throw new NotFoundError(`No registered user found with email ${cleanEmail}`);
  }
  const id = randomUUID();
  const slug = `${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "org"}-${id.slice(0, 6)}`;
  const org = await prisma.$transaction(async (tx) => {
    const created = await tx.organization.create({
      data: {
        id,
        name: cleanName,
        slug,
        status: input.status ?? "ACTIVE",
        ownerId: owner.id,
        lastActiveAt: new Date(),
      },
    });
    await tx.organizationMember.create({
      data: {
        organizationId: created.id,
        userId: owner.id,
        role: "ORGANIZATION_ADMIN",
      },
    });
    await tx.auditLog.create({
      data: {
        userId: adminActor.userId,
        actorId: adminActor.userId,
        action: "SUPER_ADMIN_CREATE_ORGANIZATION",
        entityType: "Organization",
        entityId: created.id,
        metadata: { name: cleanName, ownerEmail: cleanEmail },
      },
    });
    return created;
  });
  return org;
}

export async function updateOrganizationBySuperAdmin(
  organizationId: string,
  input: {
    status?: OrganizationStatus;
    name?: string;
    billingStatus?: string;
    serviceEnabled?: boolean;
    testModeEnabled?: boolean;
    testCallLimit?: number;
    reason?: string;
    delete?: boolean;
  },
  adminActor: SuperAdminActor
) {
  const existing = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: {
      id: true,
      name: true,
      status: true,
      billingStatus: true,
      serviceEnabled: true,
      testModeEnabled: true,
      testCallLimit: true,
    },
  });
  if (!existing) {
    throw new NotFoundError("Organization not found");
  }
  const clampedTestLimit =
    input.testCallLimit !== undefined
      ? Math.min(5, Math.max(1, Math.trunc(input.testCallLimit)))
      : undefined;

  const updated = await prisma.organization.update({
    where: { id: organizationId },
    data: {
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.billingStatus?.trim() ? { billingStatus: input.billingStatus.trim().toUpperCase() } : {}),
      ...(input.serviceEnabled !== undefined ? { serviceEnabled: input.serviceEnabled } : {}),
      ...(input.testModeEnabled !== undefined ? { testModeEnabled: input.testModeEnabled } : {}),
      ...(clampedTestLimit !== undefined ? { testCallLimit: clampedTestLimit } : {}),
      ...(input.delete ? { deletedAt: new Date(), status: "INACTIVE", serviceEnabled: false } : {}),
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: adminActor.userId,
      actorId: adminActor.userId,
      action: input.delete
        ? "SUPER_ADMIN_DELETE_ORGANIZATION"
        : input.serviceEnabled !== undefined && input.serviceEnabled !== existing.serviceEnabled
          ? input.serviceEnabled
            ? "SUPER_ADMIN_RESUME_ORG_SERVICE"
            : "SUPER_ADMIN_PAUSE_ORG_SERVICE"
          : input.billingStatus && input.billingStatus !== existing.billingStatus
            ? "SUPER_ADMIN_UPDATE_BILLING_STATUS"
            : "SUPER_ADMIN_UPDATE_ORGANIZATION",
      entityType: "Organization",
      entityId: organizationId,
      metadata: {
        previousState: {
          status: existing.status,
          billingStatus: existing.billingStatus,
          serviceEnabled: existing.serviceEnabled,
          testCallLimit: existing.testCallLimit,
        },
        newState: {
          status: updated.status,
          billingStatus: updated.billingStatus,
          serviceEnabled: updated.serviceEnabled,
          testCallLimit: updated.testCallLimit,
        },
        reason: input.reason ?? null,
        softDeleted: Boolean(input.delete),
      },
    },
  }).catch(() => undefined);

  return updated;
}

export type ServiceHealthState = "healthy" | "degraded" | "unavailable" | "unknown";

async function probeVoiceBridgeHealth(): Promise<{
  status: ServiceHealthState;
  detail: string;
}> {
  const env = getServerEnv();
  const baseUrl = env.VOICE_BRIDGE_PUBLIC_URL
    ? env.VOICE_BRIDGE_PUBLIC_URL.replace(/^wss:/, "https:")
        .replace(/^ws:/, "http:")
        .replace(/\/media\/?$/, "")
    : "http://127.0.0.1:8787";
  const targets = ["http://127.0.0.1:8787/health", `${baseUrl}/health`];
  for (const url of targets) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    try {
      const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
      clearTimeout(timer);
      if (res.ok) {
        return { status: "healthy", detail: "Voice Bridge /health returned 200" };
      }
      return { status: "degraded", detail: `Voice Bridge returned HTTP ${res.status}` };
    } catch {
      clearTimeout(timer);
    }
  }
  return { status: "unavailable", detail: "Voice Bridge health endpoint unreachable" };
}

export async function getSuperAdminMonitoring(filters?: {
  severity?: string;
  module?: string;
  from?: string;
  to?: string;
}) {
  const env = getServerEnv();
  const dateRange =
    filters?.from || filters?.to
      ? parseUtcDateRange({ from: filters.from, to: filters.to, defaultDays: 7 })
      : null;

  const [pgCheck, redisHealth, bridgeHealth, callStatusCounts, recentAuditLogs, recentWebhookFailures] =
    await Promise.all([
      prisma
        .$queryRaw`SELECT 1`
        .then(() => ({ status: "healthy" as ServiceHealthState, detail: "PostgreSQL query succeeded" }))
        .catch(() => ({ status: "unavailable" as ServiceHealthState, detail: "PostgreSQL unreachable" })),
      pingRedis().catch(() => ({ ok: false })),
      probeVoiceBridgeHealth().catch(() => ({
        status: "unknown" as ServiceHealthState,
        detail: "Probe failed",
      })),
      prisma.callAttempt.groupBy({
        by: ["status"],
        _count: { status: true },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 25,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          user: { select: { email: true } },
        },
      }),
      prisma.webhookEvent
        .findMany({
          where: {
            processingError: { not: null },
          },
          orderBy: { receivedAt: "desc" },
          take: 15,
          select: {
            id: true,
            provider: true,
            eventType: true,
            processingError: true,
            receivedAt: true,
          },
        })
        .catch(() => []),
    ]);

  const sarvamReady: ServiceHealthState = env.SARVAM_API_KEY
    ? "healthy"
    : "unavailable";
  const exotelReady: ServiceHealthState =
    env.EXOTEL_API_KEY && env.EXOTEL_API_TOKEN && env.EXOTEL_SUBDOMAIN
      ? env.EXOTEL_TELEPHONY_ENABLED
        ? "healthy"
        : "degraded"
      : "unavailable";

  const recentErrors = listApiErrorEvents({
    severity: filters?.severity,
    module: filters?.module,
    from: dateRange?.fromDate,
    to: dateRange?.toDate,
  });

  return {
    checkedAt: new Date().toISOString(),
    infrastructure: {
      postgres: pgCheck.status === "healthy" ? "ok" : "unavailable",
      redis: redisHealth.ok ? "ok" : "degraded",
    },
    services: [
      { name: "Next.js App", status: "healthy" as ServiceHealthState, detail: "API & UI serving" },
      { name: "PostgreSQL", status: pgCheck.status, detail: pgCheck.detail },
      {
        name: "Redis",
        status: (redisHealth.ok ? "healthy" : "unavailable") as ServiceHealthState,
        detail: redisHealth.ok ? "PING ok" : "Redis unreachable",
      },
      {
        name: "BullMQ Workers",
        status: (redisHealth.ok ? "healthy" : "unavailable") as ServiceHealthState,
        detail: redisHealth.ok ? "Backed by active Redis" : "Redis offline; DB fallback active",
      },
      { name: "Voice Bridge", status: bridgeHealth.status, detail: bridgeHealth.detail },
      {
        name: "Sarvam AI",
        status: sarvamReady,
        detail: sarvamReady === "healthy" ? "Credentials configured" : "SARVAM_API_KEY missing",
      },
      {
        name: "Exotel Telephony",
        status: exotelReady,
        detail:
          exotelReady === "healthy"
            ? "Enabled and configured"
            : exotelReady === "degraded"
              ? "Configured (telephony disabled)"
              : "Missing Exotel credentials",
      },
    ],
    recentErrors,
    recentWebhookFailures: recentWebhookFailures.map((w) => ({
      id: w.id,
      provider: w.provider,
      eventType: w.eventType ?? "unknown",
      status: "FAILED",
      signatureValid: false,
      errorMessage: w.processingError ?? "Webhook processing failure",
      receivedAt: w.receivedAt,
    })),
    aggregateCallStatuses: callStatusCounts.map((row) => ({
      status: row.status,
      count: row._count.status,
    })),
    recentAuditLogs: recentAuditLogs.map((a) => ({
      id: a.id,
      action: a.action,
      resource: a.entityType,
      resourceId: a.entityId,
      actorEmail: a.user?.email ?? null,
      createdAt: a.createdAt,
    })),
  };
}

export async function getSuperAdminServiceControl() {
  const env = getServerEnv();
  return {
    providers: {
      sttProvider: env.STT_PROVIDER,
      sttModel: env.STT_MODEL ?? env.SARVAM_STT_MODEL,
      llmProvider: env.LLM_PROVIDER,
      llmModel:
        env.LLM_PROVIDER === "sarvam"
          ? resolveSarvamLlmModel(env)
          : (env.LLM_MODEL ?? env.GROQ_MODEL),
      ttsProvider: env.TTS_PROVIDER,
      ttsModel: env.TTS_MODEL ?? env.SARVAM_TTS_MODEL,
      voiceProvider: env.VOICE_PROVIDER,
      exotelTelephonyEnabled: env.EXOTEL_TELEPHONY_ENABLED,
    },
    limits: {
      maxCallSeconds: env.MAX_CALL_SECONDS,
      maxConcurrentCalls: env.VOICE_MAX_CONCURRENT_CALLS,
      maxTurnsPerCall: env.VOICE_MAX_TURNS_PER_CALL,
      maxSttSecondsPerCall: env.SARVAM_MAX_STT_SECONDS_PER_CALL,
      maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
      maxTtsCharsPerCall: env.SARVAM_MAX_TTS_CHARS_PER_CALL,
      estimatedBudgetPaise: env.SARVAM_ESTIMATED_BUDGET_PAISE,
    },
  };
}


export async function getSuperAdminUsageAnalytics(params: {
  from?: string;
  to?: string;
  organizationId?: string;
}) {
  const { fromDate, toDate } = parseUtcDateRange({
    from: params.from,
    to: params.to,
    defaultDays: 30,
  });

  let ownerUserIdFilter: string | undefined;
  if (params.organizationId && params.organizationId !== "ALL") {
    const org = await prisma.organization.findFirst({
      where: { id: params.organizationId, deletedAt: null },
      select: { ownerId: true },
    });
    ownerUserIdFilter = org?.ownerId;
  }

  const attemptWhere = {
    createdAt: { gte: fromDate, lte: toDate },
    ...(ownerUserIdFilter ? { userId: ownerUserIdFilter } : {}),
  };

  const [attempts, orgs, charges] = await Promise.all([
    prisma.callAttempt.findMany({
      where: attemptWhere,
      select: { createdAt: true, status: true, durationSeconds: true, userId: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, ownerId: true },
    }),
    prisma.walletTransaction.findMany({
      where: {
        type: "CALL_CHARGE",
        createdAt: { gte: fromDate, lte: toDate },
        ...(ownerUserIdFilter ? { userId: ownerUserIdFilter } : {}),
      },
      select: { createdAt: true, amountPaise: true, userId: true },
    }),
  ]);

  const ownerToOrg = new Map<string, { id: string; name: string }>();
  for (const org of orgs) {
    ownerToOrg.set(org.ownerId, { id: org.id, name: org.name });
  }

  const dailyMap = new Map<
    string,
    { date: string; calls: number; completed: number; failed: number; durationSeconds: number; billedPaise: number }
  >();
  const orgMap = new Map<
    string,
    { organizationId: string; organizationName: string; calls: number; completed: number; failed: number; durationSeconds: number; billedPaise: number }
  >();

  for (const a of attempts) {
    const day = toIstDayKey(a.createdAt);
    const d = dailyMap.get(day) ?? { date: day, calls: 0, completed: 0, failed: 0, durationSeconds: 0, billedPaise: 0 };
    d.calls += 1;
    if (a.status === "COMPLETED") d.completed += 1;
    if (a.status === "FAILED") d.failed += 1;
    d.durationSeconds += a.durationSeconds ?? 0;
    dailyMap.set(day, d);

    const orgInfo = ownerToOrg.get(a.userId) ?? { id: a.userId, name: "Unassigned Workspace" };
    const o = orgMap.get(orgInfo.id) ?? {
      organizationId: orgInfo.id,
      organizationName: orgInfo.name,
      calls: 0,
      completed: 0,
      failed: 0,
      durationSeconds: 0,
      billedPaise: 0,
    };
    o.calls += 1;
    if (a.status === "COMPLETED") o.completed += 1;
    if (a.status === "FAILED") o.failed += 1;
    o.durationSeconds += a.durationSeconds ?? 0;
    orgMap.set(orgInfo.id, o);
  }

  for (const c of charges) {
    const day = toIstDayKey(c.createdAt);
    const d = dailyMap.get(day) ?? { date: day, calls: 0, completed: 0, failed: 0, durationSeconds: 0, billedPaise: 0 };
    d.billedPaise += Math.abs(c.amountPaise);
    dailyMap.set(day, d);

    const orgInfo = ownerToOrg.get(c.userId);
    if (orgInfo) {
      const o = orgMap.get(orgInfo.id);
      if (o) o.billedPaise += Math.abs(c.amountPaise);
    }
  }

  const totalCalls = attempts.length;
  const completedCalls = attempts.filter((a) => a.status === "COMPLETED").length;
  const failedCalls = attempts.filter((a) => a.status === "FAILED").length;
  const totalDurationSeconds = attempts.reduce((acc, a) => acc + (a.durationSeconds ?? 0), 0);
  const totalBilledPaise = charges.reduce((acc, c) => acc + Math.abs(c.amountPaise), 0);

  return {
    range: { from: fromDate.toISOString(), to: toDate.toISOString(), timezone: "UTC" },
    totals: {
      totalCalls,
      completedCalls,
      failedCalls,
      totalMinutes: Math.round((totalDurationSeconds / 60) * 100) / 100,
      totalDurationSeconds,
      totalBilledPaise,
    },
    dailySeries: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    organizationBreakdown: [...orgMap.values()].sort((a, b) => b.calls - a.calls),
    organizations: orgs.map((o) => ({ id: o.id, name: o.name })),
  };
}

export async function getSuperAdminCampaignControl() {
  const [campaigns, orgs] = await Promise.all([
    prisma.campaign.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        name: true,
        status: true,
        userId: true,
        createdAt: true,
        updatedAt: true,
        event: { select: { title: true, organizationId: true } },
        callJobs: {
          select: {
            status: true,
            updatedAt: true,
          },
        },
      },
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, ownerId: true, serviceEnabled: true, status: true },
    }),
  ]);

  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const orgByOwner = new Map(orgs.map((o) => [o.ownerId, o]));

  return {
    campaigns: campaigns.map((c) => {
      const org = (c.event.organizationId ? orgById.get(c.event.organizationId) : undefined) ?? orgByOwner.get(c.userId);
      const totalRecipients = c.callJobs.length;
      const completedCalls = c.callJobs.filter((j) => j.status === "COMPLETED").length;
      const failedCalls = c.callJobs.filter((j) => j.status === "FAILED").length;
      const remainingRecipients = Math.max(0, totalRecipients - completedCalls - failedCalls);
      return {
        id: c.id,
        name: c.name,
        eventTitle: c.event.title,
        organizationId: org?.id ?? null,
        organizationName: org?.name ?? "Unassigned",
        organizationServiceEnabled: org?.serviceEnabled ?? true,
        status: c.status,
        totalRecipients,
        completedCalls,
        failedCalls,
        remainingRecipients,
        createdAt: c.createdAt,
        lastActivityAt: c.updatedAt,
      };
    }),
    organizations: orgs.map((o) => ({
      id: o.id,
      name: o.name,
      status: o.status,
      serviceEnabled: o.serviceEnabled,
    })),
  };
}

export async function controlCampaignBySuperAdmin(
  campaignId: string,
  action: "PAUSE" | "RESUME",
  adminActor: SuperAdminActor,
  reason?: string
) {
  const existing = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { id: true, name: true, status: true },
  });
  if (!existing) {
    throw new NotFoundError("Campaign not found");
  }
  const nextStatus = action === "PAUSE" ? "PAUSED" : "ACTIVE";
  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: { status: nextStatus },
  });
  await prisma.auditLog
    .create({
      data: {
        userId: adminActor.userId,
        actorId: adminActor.userId,
        action: action === "PAUSE" ? "SUPER_ADMIN_PAUSE_CAMPAIGN" : "SUPER_ADMIN_RESUME_CAMPAIGN",
        entityType: "Campaign",
        entityId: campaignId,
        metadata: {
          campaignName: existing.name,
          previousStatus: existing.status,
          newStatus: updated.status,
          reason: reason ?? null,
        },
      },
    })
    .catch(() => undefined);
  return updated;
}

export async function getSuperAdminAuditLogs(params: {
  action?: string;
  entityType?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));
  const q = params.q?.trim();

  const where = {
    ...(params.action && params.action !== "ALL" ? { action: params.action } : {}),
    ...(params.entityType && params.entityType !== "ALL" ? { entityType: params.entityType } : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { entityType: { contains: q, mode: "insensitive" as const } },
            { entityId: { contains: q, mode: "insensitive" as const } },
            { user: { email: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        userId: true,
        actorId: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        ipAddress: true,
        createdAt: true,
        user: { select: { email: true, name: true } },
      },
    }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      adminUserId: r.actorId ?? r.userId,
      adminEmail: r.user?.email ?? null,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      metadata: r.metadata,
      ipAddress: r.ipAddress,
      createdAt: r.createdAt,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export interface OrganizationProviderConfig {
  organizationId: string;
  accountMode: "production" | "demo";
  voiceProvider: "sarvam_exotel" | "bolna_demo";
  requiresMinimumTopupPaise: number;
  updatedAt: string | null;
}

export async function getOrganizationProviderConfig(
  organizationId: string
): Promise<OrganizationProviderConfig> {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: { id: true, isDemo: true },
  });
  if (!org) {
    throw new NotFoundError("Organization not found.");
  }
  const key = `org_provider:${organizationId}`;
  const setting = await prisma.platformSetting
    .findUnique({ where: { key }, select: { value: true, updatedAt: true } })
    .catch(() => null);
  const saved = (setting?.value ?? {}) as Partial<OrganizationProviderConfig>;
  const accountMode =
    saved.accountMode === "demo" || saved.accountMode === "production"
      ? saved.accountMode
      : org.isDemo
        ? "demo"
        : "production";
  const voiceProvider =
    saved.voiceProvider === "bolna_demo" || saved.voiceProvider === "sarvam_exotel"
      ? saved.voiceProvider
      : accountMode === "demo"
        ? "bolna_demo"
        : "sarvam_exotel";

  return {
    organizationId: org.id,
    accountMode,
    voiceProvider,
    requiresMinimumTopupPaise: accountMode === "demo" ? 0 : 30_000,
    updatedAt: setting?.updatedAt ? setting.updatedAt.toISOString() : null,
  };
}

export async function setOrganizationProviderConfig(
  organizationId: string,
  input: { accountMode: "production" | "demo"; voiceProvider: "sarvam_exotel" | "bolna_demo" },
  admin: SuperAdminActor
): Promise<OrganizationProviderConfig> {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null },
    select: { id: true },
  });
  if (!org) {
    throw new NotFoundError("Organization not found.");
  }
  const key = `org_provider:${organizationId}`;
  const payload = {
    accountMode: input.accountMode,
    voiceProvider: input.voiceProvider,
  };
  await prisma.platformSetting.upsert({
    where: { key },
    create: {
      key,
      value: payload as unknown as object,
      updatedBy: admin.userId,
    },
    update: {
      value: payload as unknown as object,
      updatedBy: admin.userId,
    },
  });
  await prisma.auditLog
    .create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_UPDATE_ORG_PROVIDER_MODE",
        entityType: "Organization",
        entityId: organizationId,
        metadata: payload as unknown as object,
      },
    })
    .catch(() => undefined);
  return getOrganizationProviderConfig(organizationId);
}
