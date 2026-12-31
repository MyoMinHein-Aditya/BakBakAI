import { randomUUID } from "node:crypto";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import type { SuperAdminActor } from "@/modules/organizations/organizations.service";

export const UNAVAILABLE_COST_MESSAGE =
  "Actual provider cost unavailable — rate or usage data requires verification.";

export type BillingUnit =
  | "PER_MINUTE"
  | "PER_SECOND"
  | "PER_1K_TOKENS"
  | "PER_1K_CHARS"
  | "PER_REQUEST";

export interface RateCardInput {
  provider: string;
  service: string;
  unit: BillingUnit;
  ratePaise: number;
  gstPercent?: number;
  source: string;
  effectiveFrom: string;
  isVerified?: boolean;
}

export async function listRateCards() {
  return prisma.providerRateCard.findMany({
    orderBy: [{ provider: "asc" }, { service: "asc" }, { version: "desc" }],
  });
}

export async function upsertRateCard(input: RateCardInput, admin: SuperAdminActor) {
  const provider = input.provider.trim().toLowerCase();
  const service = input.service.trim().toLowerCase();
  if (!provider || !service || !input.source.trim()) {
    throw new ValidationError("provider, service, and source are required.");
  }
  if (!Number.isFinite(input.ratePaise) || input.ratePaise < 0) {
    throw new ValidationError("ratePaise must be a non-negative number.");
  }

  const latest = await prisma.providerRateCard.findFirst({
    where: { provider, service },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const nextVersion = (latest?.version ?? 0) + 1;

  const created = await prisma.$transaction(async (tx) => {
    await tx.providerRateCard.updateMany({
      where: { provider, service, isActive: true },
      data: { isActive: false },
    });
    const card = await tx.providerRateCard.create({
      data: {
        provider,
        service,
        unit: input.unit,
        ratePaise: input.ratePaise,
        gstPercent: input.gstPercent ?? 18,
        source: input.source.trim(),
        effectiveFrom: new Date(input.effectiveFrom),
        version: nextVersion,
        isVerified: Boolean(input.isVerified),
        isActive: true,
        createdBy: admin.userId,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_UPSERT_RATE_CARD",
        entityType: "ProviderRateCard",
        entityId: card.id,
        metadata: {
          provider,
          service,
          unit: input.unit,
          ratePaise: input.ratePaise,
          version: nextVersion,
          source: input.source.trim(),
          isVerified: Boolean(input.isVerified),
        },
      },
    });
    return card;
  });

  return created;
}

export function computeUnitCostPaise(
  units: number,
  unitType: string,
  ratePaise: number
): number {
  if (units <= 0 || ratePaise <= 0) return 0;
  if (unitType === "PER_1K_TOKENS" || unitType === "PER_1K_CHARS") {
    return Math.round((units / 1000) * ratePaise);
  }
  return Math.round(units * ratePaise);
}

export async function getProviderCostDashboard(params: { includeDemo?: boolean } = {}) {
  const includeDemo = params.includeDemo ?? true;
  const [rateCards, costRecords, orgs] = await Promise.all([
    listRateCards(),
    prisma.callCostRecord.findMany({
      where: includeDemo ? {} : { isDemo: false },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, isDemo: true },
    }),
  ]);

  const orgMap = new Map(orgs.map((o) => [o.id, o]));
  const activeVerifiedCount = rateCards.filter((r) => r.isActive && r.isVerified).length;

  const prodRecords = costRecords.filter((r) => !r.isDemo);
  const demoRecords = costRecords.filter((r) => r.isDemo);

  const sumField = (
    rows: typeof costRecords,
    pick: (r: (typeof costRecords)[number]) => number | null
  ) => rows.reduce((acc, r) => acc + (pick(r) ?? 0), 0);

  return {
    unavailableMessage: activeVerifiedCount === 0 ? UNAVAILABLE_COST_MESSAGE : null,
    rateCards,
    summary: {
      production: {
        calls: prodRecords.length,
        estimatedProviderCostPaise: sumField(prodRecords, (r) => r.estimatedProviderCostPaise),
        reconciledProviderCostPaise: sumField(prodRecords, (r) => r.reconciledProviderCostPaise),
        customerChargePaise: sumField(prodRecords, (r) => r.customerChargePaise),
        taxPaise: sumField(prodRecords, (r) => r.taxPaise),
        grossMarginPaise: sumField(prodRecords, (r) => r.grossMarginPaise),
      },
      demo: {
        calls: demoRecords.length,
        estimatedProviderCostPaise: sumField(demoRecords, (r) => r.estimatedProviderCostPaise),
        reconciledProviderCostPaise: sumField(demoRecords, (r) => r.reconciledProviderCostPaise),
        customerChargePaise: sumField(demoRecords, (r) => r.customerChargePaise),
        taxPaise: sumField(demoRecords, (r) => r.taxPaise),
        grossMarginPaise: sumField(demoRecords, (r) => r.grossMarginPaise),
      },
    },
    callCosts: costRecords.map((r) => ({
      ...r,
      organizationName: r.organizationId ? (orgMap.get(r.organizationId)?.name ?? "Unknown") : "Platform",
    })),
  };
}

export async function reconcileCallCost(
  input: { callAttemptId: string; reconciledProviderCostPaise: number; rateNote?: string },
  admin: SuperAdminActor
) {
  const existing = await prisma.callCostRecord.findUnique({
    where: { callAttemptId: input.callAttemptId },
  });
  if (!existing) {
    throw new NotFoundError("CallCostRecord not found for callAttemptId");
  }
  const grossMarginPaise = existing.customerChargePaise - input.reconciledProviderCostPaise;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.callCostRecord.update({
      where: { callAttemptId: input.callAttemptId },
      data: {
        reconciledProviderCostPaise: input.reconciledProviderCostPaise,
        grossMarginPaise,
        reconciliationStatus: "RECONCILED",
        ...(input.rateNote ? { rateNote: input.rateNote } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_RECONCILE_CALL_COST",
        entityType: "CallCostRecord",
        entityId: row.id,
        metadata: {
          callAttemptId: input.callAttemptId,
          previousReconciled: existing.reconciledProviderCostPaise,
          newReconciled: input.reconciledProviderCostPaise,
          grossMarginPaise,
        },
      },
    });
    return row;
  });
  return updated;
}

export async function listInvoices(params: { organizationId?: string; isDemo?: boolean } = {}) {
  const [invoices, orgs] = await Promise.all([
    prisma.organizationInvoice.findMany({
      where: {
        ...(params.organizationId && params.organizationId !== "ALL"
          ? { organizationId: params.organizationId }
          : {}),
        ...(params.isDemo !== undefined ? { isDemo: params.isDemo } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.organization.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, isDemo: true },
    }),
  ]);
  const orgMap = new Map(orgs.map((o) => [o.id, o]));
  return invoices.map((inv) => ({
    ...inv,
    organizationName: orgMap.get(inv.organizationId)?.name ?? inv.organizationId,
  }));
}

export async function generateOrganizationInvoice(
  input: { organizationId: string; usagePaise: number; gstPercent?: number },
  admin: SuperAdminActor
) {
  const org = await prisma.organization.findFirst({
    where: { id: input.organizationId, deletedAt: null },
    select: { id: true, name: true, isDemo: true },
  });
  if (!org) throw new NotFoundError("Organization not found");
  const usagePaise = Math.max(0, Math.round(input.usagePaise));
  const gstPaise = Math.round(usagePaise * ((input.gstPercent ?? 18) / 100));
  const totalPayablePaise = usagePaise + gstPaise;
  const now = new Date();
  const invoiceNumber = `${org.isDemo ? "DEMO-" : ""}INV-${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}-${randomUUID().slice(0, 6).toUpperCase()}`;

  return prisma.$transaction(async (tx) => {
    const inv = await tx.organizationInvoice.create({
      data: {
        organizationId: org.id,
        invoiceNumber,
        isDemo: org.isDemo,
        periodStart: new Date(now.getTime() - 30 * 86_400_000),
        periodEnd: now,
        usagePaise,
        gstPaise,
        totalPayablePaise,
        amountPaidPaise: 0,
        status: "ISSUED",
      },
    });
    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_GENERATE_INVOICE",
        entityType: "OrganizationInvoice",
        entityId: inv.id,
        metadata: {
          organizationId: org.id,
          invoiceNumber,
          isDemo: org.isDemo,
          totalPayablePaise,
        },
      },
    });
    return inv;
  });
}

export async function verifyInvoicePayment(
  input: { invoiceId: string; verifiedPaymentRef: string; amountPaidPaise?: number },
  admin: SuperAdminActor
) {
  if (!input.verifiedPaymentRef.trim()) {
    throw new ValidationError("A verified payment reference is required before marking an invoice PAID.");
  }
  const existing = await prisma.organizationInvoice.findUnique({
    where: { id: input.invoiceId },
  });
  if (!existing) throw new NotFoundError("Invoice not found");

  return prisma.$transaction(async (tx) => {
    const paid = input.amountPaidPaise ?? existing.totalPayablePaise;
    const inv = await tx.organizationInvoice.update({
      where: { id: existing.id },
      data: {
        amountPaidPaise: paid,
        verifiedPaymentRef: input.verifiedPaymentRef.trim(),
        status: paid >= existing.totalPayablePaise ? "PAID" : "ISSUED",
        paidAt: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_VERIFY_INVOICE_PAYMENT",
        entityType: "OrganizationInvoice",
        entityId: inv.id,
        metadata: {
          invoiceNumber: inv.invoiceNumber,
          verifiedPaymentRef: input.verifiedPaymentRef.trim(),
          amountPaidPaise: paid,
        },
      },
    });
    return inv;
  });
}

export async function listAdminNotifications() {
  return prisma.adminNotification.findMany({
    orderBy: [{ isRead: "asc" }, { createdAt: "desc" }],
    take: 50,
  });
}

export async function markNotificationRead(id: string | "ALL") {
  if (id === "ALL") {
    return prisma.adminNotification.updateMany({
      where: { isRead: false },
      data: { isRead: true },
    });
  }
  return prisma.adminNotification.update({
    where: { id },
    data: { isRead: true },
  });
}

export async function seedDemoEnvironment(admin: SuperAdminActor) {
  const existingDemo = await prisma.organization.count({
    where: { isDemo: true, deletedAt: null },
  });
  if (existingDemo >= 3) {
    return { alreadySeeded: true, demoOrganizations: existingDemo };
  }

  const demoSpecs = [
    {
      name: "[DEMO] Royal Events & Weddings",
      email: "demo.royal@example.com",
      status: "ACTIVE" as const,
      billingStatus: "PAID",
      serviceEnabled: true,
      eventTitle: "[DEMO] Sharma Wedding Reception",
      durationSec: 54,
      ttsChars: 240,
      llmTokens: 680,
      customerChargePaise: 500,
    },
    {
      name: "[DEMO] Metro Tech Summits",
      email: "demo.metro@example.com",
      status: "ACTIVE" as const,
      billingStatus: "PENDING",
      serviceEnabled: true,
      eventTitle: "[DEMO] SaaS Founders Meetup",
      durationSec: 42,
      ttsChars: 190,
      llmTokens: 520,
      customerChargePaise: 500,
    },
    {
      name: "[DEMO] Horizon Cultural Club",
      email: "demo.horizon@example.com",
      status: "SUSPENDED" as const,
      billingStatus: "OVERDUE",
      serviceEnabled: false,
      eventTitle: "[DEMO] Annual Cultural Gala",
      durationSec: 30,
      ttsChars: 140,
      llmTokens: 390,
      customerChargePaise: 500,
    },
  ];

  const createdOrgs: string[] = [];

  await prisma.$transaction(async (tx) => {
    for (const spec of demoSpecs) {
      let user = await tx.user.findUnique({ where: { email: spec.email } });
      if (!user) {
        user = await tx.user.create({
          data: {
            id: randomUUID(),
            email: spec.email,
            name: `${spec.name.replace("[DEMO] ", "")} Admin`,
            role: "HOST",
            balancePaise: spec.billingStatus === "PAID" ? 25000 : 2000,
          },
        });
      }
      const org = await tx.organization.create({
        data: {
          id: randomUUID(),
          name: spec.name,
          slug: `demo-${randomUUID().slice(0, 8)}`,
          status: spec.status,
          billingStatus: spec.billingStatus,
          serviceEnabled: spec.serviceEnabled,
          testModeEnabled: true,
          testCallLimit: 2,
          isDemo: true,
          ownerId: user.id,
          lastActiveAt: new Date(),
        },
      });
      createdOrgs.push(org.id);

      await tx.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: "ORGANIZATION_ADMIN",
        },
      });

      const ev = await tx.event.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          organizationId: org.id,
          title: spec.eventTitle,
          organizerName: user.name,
          venue: "Demo Convention Center",
          startsAt: new Date(Date.now() + 7 * 86_400_000),
          status: "ACTIVE",
        },
      });

      const guest = await tx.guest.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          eventId: ev.id,
          name: "Demo Guest",
          phoneE164: `+919999900${Math.floor(100 + Math.random() * 899)}`,
        },
      });

      const camp = await tx.campaign.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          eventId: ev.id,
          name: `${spec.eventTitle} Campaign`,
          status: spec.serviceEnabled ? "ACTIVE" : "PAUSED",
        },
      });

      const job = await tx.callJob.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          eventId: ev.id,
          campaignId: camp.id,
          guestId: guest.id,
          idempotencyKey: `demo-job:${randomUUID()}`,
          status: "COMPLETED",
        },
      });

      const attempt = await tx.callAttempt.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          callJobId: job.id,
          attemptNo: 1,
          provider: "demo-simulator",
          providerCallSid: `demo_call_${randomUUID().slice(0, 10)}`,
          idempotencyKey: `demo:${randomUUID()}`,
          status: "COMPLETED",
          durationSeconds: spec.durationSec,
          endedAt: new Date(),
        },
      });

      await tx.callCostRecord.create({
        data: {
          callAttemptId: attempt.id,
          organizationId: org.id,
          eventId: ev.id,
          isDemo: true,
          durationSeconds: spec.durationSec,
          exotelUnits: Math.ceil(spec.durationSec / 60),
          exotelCostPaise: null,
          sttUnits: spec.durationSec,
          sttCostPaise: null,
          llmTokens: spec.llmTokens,
          llmCostPaise: null,
          ttsChars: spec.ttsChars,
          ttsCostPaise: null,
          taxPaise: 0,
          estimatedProviderCostPaise: null,
          reconciledProviderCostPaise: null,
          customerChargePaise: spec.customerChargePaise,
          grossMarginPaise: null,
          reconciliationStatus: "UNAVAILABLE",
          rateNote: UNAVAILABLE_COST_MESSAGE,
        },
      });

      await tx.organizationInvoice.create({
        data: {
          organizationId: org.id,
          invoiceNumber: `DEMO-INV-${randomUUID().slice(0, 6).toUpperCase()}`,
          isDemo: true,
          periodStart: new Date(Date.now() - 30 * 86_400_000),
          periodEnd: new Date(),
          usagePaise: spec.customerChargePaise,
          gstPaise: Math.round(spec.customerChargePaise * 0.18),
          totalPayablePaise: Math.round(spec.customerChargePaise * 1.18),
          amountPaidPaise: spec.billingStatus === "PAID" ? Math.round(spec.customerChargePaise * 1.18) : 0,
          status: spec.billingStatus === "PAID" ? "PAID" : "ISSUED",
          verifiedPaymentRef: spec.billingStatus === "PAID" ? `DEMO-PAY-${randomUUID().slice(0, 6)}` : null,
        },
      });
    }

    await tx.adminNotification.create({
      data: {
        category: "DEMO_ENVIRONMENT",
        severity: "INFO",
        title: "Demo Environment Seeded",
        message: "3 isolated [DEMO] organizations, invoices, and simulated call cost records are ready for exploration.",
      },
    });

    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_DEMO_SEED",
        entityType: "DemoEnvironment",
        entityId: "seed",
        metadata: { createdOrganizations: createdOrgs.length },
      },
    });
  });

  return { seeded: true, demoOrganizations: createdOrgs.length };
}

export async function resetDemoEnvironment(admin: SuperAdminActor) {
  const demoOrgs = await prisma.organization.findMany({
    where: { isDemo: true },
    select: { id: true, ownerId: true },
  });
  const demoOrgIds = demoOrgs.map((o) => o.id);

  await prisma.$transaction(async (tx) => {
    await tx.callCostRecord.deleteMany({ where: { isDemo: true } });
    await tx.organizationInvoice.deleteMany({ where: { isDemo: true } });
    await tx.adminNotification.deleteMany({ where: { category: "DEMO_ENVIRONMENT" } });
    if (demoOrgIds.length > 0) {
      await tx.organization.updateMany({
        where: { id: { in: demoOrgIds } },
        data: { deletedAt: new Date(), status: "INACTIVE", serviceEnabled: false },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_DEMO_RESET",
        entityType: "DemoEnvironment",
        entityId: "reset",
        metadata: { archivedDemoOrganizations: demoOrgIds.length },
      },
    });
  });

  return { reset: true, archivedDemoOrganizations: demoOrgIds.length };
}
