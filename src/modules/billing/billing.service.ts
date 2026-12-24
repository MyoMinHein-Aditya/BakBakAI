import crypto from "node:crypto";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import type { AuthActor } from "@/modules/auth";
import {
  calculateCallUsagePaise,
  calculateGrossMargin,
  DEFAULT_GST_BPS,
  DEFAULT_RATE_PAISE_PER_MIN,
} from "@/modules/billing/billing-math";

/**
 * Resolves the active RateCard effective on `asOf`.
 * Falls back to launch default (₹5.00/min = 500 paise/min, 18% GST = 1800 bps).
 */
export async function getActiveRateCard(asOf: Date = new Date()) {
  const card = await prisma.rateCard.findFirst({
    where: { isActive: true, effectiveFrom: { lte: asOf } },
    orderBy: { effectiveFrom: "desc" },
  });

  return {
    ratePaisePerMin: card?.ratePaisePerMin ?? DEFAULT_RATE_PAISE_PER_MIN,
    gstBps: card?.gstBps ?? DEFAULT_GST_BPS,
    sacCode: card?.sacCode ?? null,
    name: card?.name ?? "Standard Postpaid Launch Rate",
  };
}

export interface RecordCallUsageInput {
  userId: string;
  eventId: string;
  guestId: string;
  callJobId: string;
  callAttemptId: string;
  providerExecutionId: string;
  billableSeconds: number;
  completedAt: Date;
  providerCostPaise?: number | null;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

/**
 * Idempotently records one CallUsageRecord + immutable LedgerTransaction entries
 * inside a single PostgreSQL transaction. Never double-charges on duplicate webhooks
 * or concurrent webhook deliveries. Never invents charges for missing/zero duration.
 */
export async function recordCallUsage(input: RecordCallUsageInput) {
  if (!Number.isFinite(input.billableSeconds) || input.billableSeconds <= 0) {
    return null;
  }

  const existing = await prisma.callUsageRecord.findUnique({
    where: { providerExecutionId: input.providerExecutionId },
  });
  if (existing) {
    return existing;
  }

  const rateCard = await getActiveRateCard(input.completedAt);
  const calc = calculateCallUsagePaise(
    input.billableSeconds,
    rateCard.ratePaisePerMin,
    rateCard.gstBps
  );

  const hasProviderCost =
    typeof input.providerCostPaise === "number" &&
    Number.isFinite(input.providerCostPaise) &&
    input.providerCostPaise >= 0;

  try {
    return await prisma.$transaction(async (tx) => {
      const usage = await tx.callUsageRecord.create({
        data: {
          userId: input.userId,
          eventId: input.eventId,
          guestId: input.guestId,
          callJobId: input.callJobId,
          callAttemptId: input.callAttemptId,
          providerExecutionId: input.providerExecutionId,
          completedAt: input.completedAt,
          billableSeconds: calc.billableSeconds,
          billableMinutesX100: calc.billableMinutesX100,
          ratePaisePerMin: calc.ratePaisePerMin,
          customerChargePaise: calc.customerChargePaise,
          gstBps: calc.gstBps,
          gstPaise: calc.gstPaise,
          totalPayablePaise: calc.totalPayablePaise,
          providerCostPaise: hasProviderCost ? Math.round(input.providerCostPaise!) : null,
          billingStatus: "PENDING",
          reconciliationStatus: hasProviderCost ? "RECONCILED" : "PENDING_RECONCILIATION",
        },
      });

      await tx.ledgerTransaction.create({
        data: {
          userId: input.userId,
          transactionType: "CALL_USAGE_CHARGE",
          debitPaise: calc.customerChargePaise,
          creditPaise: 0,
          currency: "INR",
          referenceType: "CallUsageRecord",
          referenceId: usage.id,
          description: `Call usage charge (${calc.billableSeconds}s @ ₹${(calc.ratePaisePerMin / 100).toFixed(2)}/min)`,
          idempotencyKey: `usage:charge:${input.providerExecutionId}`,
        },
      });

      if (calc.gstPaise > 0) {
        await tx.ledgerTransaction.create({
          data: {
            userId: input.userId,
            transactionType: "GST_CHARGE",
            debitPaise: calc.gstPaise,
            creditPaise: 0,
            currency: "INR",
            referenceType: "CallUsageRecord",
            referenceId: usage.id,
            description: `GST (${(calc.gstBps / 100).toFixed(2)}%) on call usage`,
            idempotencyKey: `usage:gst:${input.providerExecutionId}`,
          },
        });
      }

      if (hasProviderCost) {
        await tx.ledgerTransaction.create({
          data: {
            userId: input.userId,
            transactionType: "PROVIDER_COST",
            debitPaise: 0,
            creditPaise: Math.round(input.providerCostPaise!),
            currency: "INR",
            referenceType: "CallUsageRecord",
            referenceId: usage.id,
            description: "Actual provider telephony/AI execution cost (internal)",
            idempotencyKey: `usage:provider_cost:${input.providerExecutionId}`,
          },
        });
      }

      return usage;
    });
  } catch (err) {
    // Concurrent duplicate webhook race: return the already-created billing record cleanly.
    if (isUniqueConstraintError(err)) {
      const winner =
        (await prisma.callUsageRecord.findUnique({
          where: { providerExecutionId: input.providerExecutionId },
        })) ??
        (await prisma.callUsageRecord.findUnique({
          where: { callAttemptId: input.callAttemptId },
        }));
      if (winner) return winner;
    }
    throw err;
  }
}

/**
 * Generates an idempotent monthly invoice from unbilled PENDING usage records.
 * Groups line items by Event. Never double-bills any usage record.
 */
export async function generateMonthlyInvoice(
  actor: AuthActor,
  params: { periodStart: Date; periodEnd: Date }
) {
  const userId = actor.userId;
  if (params.periodEnd.getTime() <= params.periodStart.getTime()) {
    throw new ValidationError("periodEnd must be after periodStart");
  }

  const existing = await prisma.invoice.findUnique({
    where: {
      userId_periodStart_periodEnd: {
        userId,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
      },
    },
    include: { lineItems: true },
  });
  if (existing) {
    return { invoice: existing, created: false };
  }

  const ym = `${params.periodStart.getUTCFullYear()}${String(params.periodStart.getUTCMonth() + 1).padStart(2, "0")}`;
  const invoiceNumber = `BB-${ym}-${userId.slice(0, 6).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const dueDate = new Date(params.periodEnd.getTime() + 15 * 24 * 60 * 60 * 1000);

  const invoice = await prisma.$transaction(async (tx) => {
    const usages = await tx.callUsageRecord.findMany({
      where: {
        userId,
        billingStatus: "PENDING",
        invoiceId: null,
        completedAt: { gte: params.periodStart, lte: params.periodEnd },
      },
      orderBy: { completedAt: "asc" },
    });

    if (usages.length === 0) {
      throw new ValidationError("No unbilled call usage found for the selected billing period.");
    }

    const eventIds = Array.from(new Set(usages.map((u) => u.eventId)));
    const events = await tx.event.findMany({
      where: { id: { in: eventIds }, userId },
      select: { id: true, title: true },
    });
    const titleMap = new Map(events.map((e) => [e.id, e.title]));

    const byEvent = new Map<
      string,
      { callsCount: number; billableSeconds: number; usageChargePaise: number; gstPaise: number; totalPaise: number }
    >();
    let totalBillableSecs = 0;
    let usageSubtotalPaise = 0;
    let gstPaise = 0;
    let totalPayablePaise = 0;

    for (const u of usages) {
      totalBillableSecs += u.billableSeconds;
      usageSubtotalPaise += u.customerChargePaise;
      gstPaise += u.gstPaise;
      totalPayablePaise += u.totalPayablePaise;

      const bucket = byEvent.get(u.eventId) ?? {
        callsCount: 0,
        billableSeconds: 0,
        usageChargePaise: 0,
        gstPaise: 0,
        totalPaise: 0,
      };
      bucket.callsCount += 1;
      bucket.billableSeconds += u.billableSeconds;
      bucket.usageChargePaise += u.customerChargePaise;
      bucket.gstPaise += u.gstPaise;
      bucket.totalPaise += u.totalPayablePaise;
      byEvent.set(u.eventId, bucket);
    }

    const created = await tx.invoice.create({
      data: {
        invoiceNumber,
        userId,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        totalCalls: usages.length,
        totalBillableSecs,
        usageSubtotalPaise,
        gstPaise,
        totalPayablePaise,
        amountPaidPaise: 0,
        status: "UNPAID",
        dueDate,
        lineItems: {
          create: Array.from(byEvent.entries()).map(([eventId, agg]) => ({
            eventId,
            eventTitle: titleMap.get(eventId) ?? "Event",
            callsCount: agg.callsCount,
            billableSeconds: agg.billableSeconds,
            usageChargePaise: agg.usageChargePaise,
            gstPaise: agg.gstPaise,
            totalPaise: agg.totalPaise,
          })),
        },
      },
      include: { lineItems: true },
    });

    const claimed = await tx.callUsageRecord.updateMany({
      where: {
        id: { in: usages.map((u) => u.id) },
        billingStatus: "PENDING",
        invoiceId: null,
      },
      data: { invoiceId: created.id, billingStatus: "BILLED" },
    });

    if (claimed.count !== usages.length) {
      throw new ConflictError("Some call usage records were already billed by a concurrent invoice.");
    }

    await tx.ledgerTransaction.create({
      data: {
        userId,
        transactionType: "INVOICE_GENERATED",
        debitPaise: 0,
        creditPaise: 0,
        currency: "INR",
        referenceType: "Invoice",
        referenceId: created.id,
        description: `Monthly invoice ${invoiceNumber} generated`,
        idempotencyKey: `invoice:generated:${created.id}`,
      },
    });

    return created;
  });

  logger.info("Monthly invoice generated", { userId, invoiceId: invoice.id, invoiceNumber });
  return { invoice, created: true };
}

/**
 * Records a confirmed manual payment against an invoice and updates its status
 * (`PARTIALLY_PAID` or `PAID`) with an immutable `PAYMENT_RECEIVED` ledger entry.
 */
export async function recordManualPayment(
  actor: AuthActor,
  params: {
    invoiceId: string;
    amountPaise: number;
    method: string;
    referenceNo: string;
    notes?: string;
    paidAt?: Date;
  }
) {
  if (params.amountPaise <= 0) {
    throw new ValidationError("Payment amount must be greater than zero.");
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id: params.invoiceId },
      });
      if (!invoice) throw new NotFoundError("Invoice not found");
      if (invoice.userId !== actor.userId && actor.role !== "admin") {
        throw new ForbiddenError("You do not have permission to record payment for this invoice");
      }
      if (invoice.status === "PAID") {
        throw new ValidationError("Invoice is already marked as PAID.");
      }

      const payment = await tx.paymentRecord.create({
        data: {
          userId: invoice.userId,
          invoiceId: invoice.id,
          amountPaise: Math.round(params.amountPaise),
          method: params.method.trim(),
          referenceNo: params.referenceNo.trim(),
          notes: params.notes?.trim() ?? null,
          paidAt: params.paidAt ?? new Date(),
        },
      });

      const newPaid = invoice.amountPaidPaise + payment.amountPaise;
      const isFullyPaid = newPaid >= invoice.totalPayablePaise;
      const nextStatus = isFullyPaid ? "PAID" : "PARTIALLY_PAID";

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: { amountPaidPaise: newPaid, status: nextStatus },
      });

      await tx.ledgerTransaction.create({
        data: {
          userId: invoice.userId,
          transactionType: "PAYMENT_RECEIVED",
          debitPaise: 0,
          creditPaise: payment.amountPaise,
          currency: "INR",
          referenceType: "PaymentRecord",
          referenceId: payment.id,
          description: `Payment received (${payment.method}, Ref: ${payment.referenceNo})`,
          idempotencyKey: `payment:${payment.referenceNo}`,
        },
      });

      if (isFullyPaid) {
        await tx.ledgerTransaction.create({
          data: {
            userId: invoice.userId,
            transactionType: "INVOICE_PAID",
            debitPaise: 0,
            creditPaise: 0,
            currency: "INR",
            referenceType: "Invoice",
            referenceId: invoice.id,
            description: `Invoice ${invoice.invoiceNumber} settled in full`,
            idempotencyKey: `invoice:paid:${invoice.id}`,
          },
        });
      }

      return { payment, invoice: updatedInvoice };
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("A payment with this reference number has already been recorded.");
    }
    throw err;
  }

  return result;
}

/**
 * Customer-facing per-call & event-level billing overview. Strictly scoped to `actor.userId`.
 * NEVER exposes internal provider costs or gross margins to normal customers.
 * Shows BOTH billed completed calls and pending/failed/reconciliation calls (₹0.00).
 */
export async function getCustomerBillingOverview(
  actor: AuthActor,
  options?: { eventId?: string }
) {
  const userId = actor.userId;
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const periodEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999)
  );
  const eventFilter = options?.eventId ? { eventId: options.eventId } : {};

  const [rateCard, usages, callJobs, invoices, payments] = await Promise.all([
    getActiveRateCard(now),
    prisma.callUsageRecord.findMany({
      where: { userId, ...eventFilter },
      orderBy: { completedAt: "desc" },
      select: {
        id: true,
        eventId: true,
        guestId: true,
        callJobId: true,
        callAttemptId: true,
        providerExecutionId: true,
        completedAt: true,
        billableSeconds: true,
        billableMinutesX100: true,
        ratePaisePerMin: true,
        customerChargePaise: true,
        gstPaise: true,
        totalPayablePaise: true,
        billingStatus: true,
        reconciliationStatus: true,
      },
    }),
    prisma.callJob.findMany({
      where: { userId, ...eventFilter },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        eventId: true,
        guestId: true,
        status: true,
        completedAt: true,
        updatedAt: true,
        createdAt: true,
        attempts: {
          orderBy: { attemptNo: "desc" },
          take: 1,
          select: {
            id: true,
            providerCallSid: true,
            durationSeconds: true,
            endedAt: true,
          },
        },
      },
    }),
    prisma.invoice.findMany({
      where: { userId },
      orderBy: { periodStart: "desc" },
      include: { lineItems: true },
    }),
    prisma.paymentRecord.findMany({
      where: { userId },
      orderBy: { paidAt: "desc" },
      select: {
        id: true,
        invoiceId: true,
        amountPaise: true,
        method: true,
        referenceNo: true,
        paidAt: true,
      },
    }),
  ]);

  const usagesByCallJobId = new Map<string, typeof usages>();
  for (const u of usages) {
    const list = usagesByCallJobId.get(u.callJobId);
    if (list) list.push(u);
    else usagesByCallJobId.set(u.callJobId, [u]);
  }
  const eventIds = Array.from(
    new Set([...usages.map((u) => u.eventId), ...callJobs.map((c) => c.eventId)])
  );
  const guestIds = Array.from(
    new Set([...usages.map((u) => u.guestId), ...callJobs.map((c) => c.guestId)])
  );

  const [events, guests] = await Promise.all([
    eventIds.length
      ? prisma.event.findMany({
          where: { id: { in: eventIds }, userId },
          select: { id: true, title: true },
        })
      : [],
    guestIds.length
      ? prisma.guest.findMany({
          where: { id: { in: guestIds }, userId },
          select: { id: true, name: true },
        })
      : [],
  ]);

  const eventMap = new Map(events.map((e) => [e.id, e.title]));
  const guestMap = new Map(guests.map((g) => [g.id, g.name || "Guest"]));

  const activeCallStatuses = new Set(["QUEUED", "INITIATED", "RINGING", "ANSWERED"]);

  type PerCallRow = {
    id: string;
    callJobId: string;
    providerExecutionId: string | null;
    eventId: string;
    eventTitle: string;
    guestName: string;
    callStatus: string;
    date: string;
    billableSeconds: number;
    ratePaisePerMin: number;
    customerChargePaise: number;
    gstPaise: number;
    totalPayablePaise: number;
    billingStatus: string;
    reconciliationStatus: string | null;
    isBillable: boolean;
  };

  const rows: PerCallRow[] = [];
  const seenCallJobIds = new Set<string>();

  for (const job of callJobs) {
    seenCallJobIds.add(job.id);
    const jobUsages = usagesByCallJobId.get(job.id);
    const latestAttempt = job.attempts[0];
    if (jobUsages && jobUsages.length > 0) {
      for (const usage of jobUsages) {
        rows.push({
          id: usage.id,
          callJobId: job.id,
          providerExecutionId: usage.providerExecutionId,
          eventId: usage.eventId,
          eventTitle: eventMap.get(usage.eventId) ?? "Event",
          guestName: guestMap.get(usage.guestId) ?? "Guest",
          callStatus: job.status,
          date: usage.completedAt.toISOString(),
          billableSeconds: usage.billableSeconds,
          ratePaisePerMin: usage.ratePaisePerMin,
          customerChargePaise: usage.customerChargePaise,
          gstPaise: usage.gstPaise,
          totalPayablePaise: usage.totalPayablePaise,
          billingStatus: usage.billingStatus,
          reconciliationStatus: usage.reconciliationStatus,
          isBillable: true,
        });
      }
    } else if (job.status === "COMPLETED") {
      // Completed call with missing/unverified duration -> NEVER invent a charge!
      rows.push({
        id: `recon:${job.id}`,
        callJobId: job.id,
        providerExecutionId: latestAttempt?.providerCallSid ?? null,
        eventId: job.eventId,
        eventTitle: eventMap.get(job.eventId) ?? "Event",
        guestName: guestMap.get(job.guestId) ?? "Guest",
        callStatus: job.status,
        date: (job.completedAt ?? job.updatedAt).toISOString(),
        billableSeconds: 0,
        ratePaisePerMin: rateCard.ratePaisePerMin,
        customerChargePaise: 0,
        gstPaise: 0,
        totalPayablePaise: 0,
        billingStatus: "RECONCILIATION_REQUIRED",
        reconciliationStatus: "MISSING_DURATION",
        isBillable: false,
      });
    } else if (activeCallStatuses.has(job.status)) {
      rows.push({
        id: `pending:${job.id}`,
        callJobId: job.id,
        providerExecutionId: latestAttempt?.providerCallSid ?? null,
        eventId: job.eventId,
        eventTitle: eventMap.get(job.eventId) ?? "Event",
        guestName: guestMap.get(job.guestId) ?? "Guest",
        callStatus: job.status,
        date: (job.updatedAt ?? job.createdAt).toISOString(),
        billableSeconds: 0,
        ratePaisePerMin: rateCard.ratePaisePerMin,
        customerChargePaise: 0,
        gstPaise: 0,
        totalPayablePaise: 0,
        billingStatus: "PENDING",
        reconciliationStatus: null,
        isBillable: false,
      });
    } else {
      // FAILED / BUSY / NO_ANSWER / CANCELLED -> ₹0 charge
      rows.push({
        id: `nonbillable:${job.id}`,
        callJobId: job.id,
        providerExecutionId: latestAttempt?.providerCallSid ?? null,
        eventId: job.eventId,
        eventTitle: eventMap.get(job.eventId) ?? "Event",
        guestName: guestMap.get(job.guestId) ?? "Guest",
        callStatus: job.status,
        date: (job.completedAt ?? job.updatedAt).toISOString(),
        billableSeconds: 0,
        ratePaisePerMin: rateCard.ratePaisePerMin,
        customerChargePaise: 0,
        gstPaise: 0,
        totalPayablePaise: 0,
        billingStatus: "NOT_BILLABLE",
        reconciliationStatus: null,
        isBillable: false,
      });
    }
  }

  // Include any historical CallUsageRecord whose CallJob was outside the 200-row slice.
  for (const u of usages) {
    if (seenCallJobIds.has(u.callJobId)) continue;
    rows.push({
      id: u.id,
      callJobId: u.callJobId,
      providerExecutionId: u.providerExecutionId,
      eventId: u.eventId,
      eventTitle: eventMap.get(u.eventId) ?? "Event",
      guestName: guestMap.get(u.guestId) ?? "Guest",
      callStatus: "COMPLETED",
      date: u.completedAt.toISOString(),
      billableSeconds: u.billableSeconds,
      ratePaisePerMin: u.ratePaisePerMin,
      customerChargePaise: u.customerChargePaise,
      gstPaise: u.gstPaise,
      totalPayablePaise: u.totalPayablePaise,
      billingStatus: u.billingStatus,
      reconciliationStatus: u.reconciliationStatus,
      isBillable: true,
    });
  }

  rows.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  let totalBillableSeconds = 0;
  let usageChargePaise = 0;
  let gstPaise = 0;
  let totalPayablePaise = 0;
  let totalBillableCalls = 0;
  let pendingBillingCount = 0;
  let failedOrReconciliationCount = 0;

  const eventAggMap = new Map<
    string,
    {
      eventId: string;
      eventTitle: string;
      totalCalls: number;
      billableCalls: number;
      totalBillableSeconds: number;
      usageChargePaise: number;
      gstPaise: number;
      totalPayablePaise: number;
    }
  >();

  for (const r of rows) {
    const evAgg = eventAggMap.get(r.eventId) ?? {
      eventId: r.eventId,
      eventTitle: r.eventTitle,
      totalCalls: 0,
      billableCalls: 0,
      totalBillableSeconds: 0,
      usageChargePaise: 0,
      gstPaise: 0,
      totalPayablePaise: 0,
    };
    evAgg.totalCalls += 1;

    if (r.isBillable) {
      totalBillableCalls += 1;
      totalBillableSeconds += r.billableSeconds;
      usageChargePaise += r.customerChargePaise;
      gstPaise += r.gstPaise;
      totalPayablePaise += r.totalPayablePaise;

      evAgg.billableCalls += 1;
      evAgg.totalBillableSeconds += r.billableSeconds;
      evAgg.usageChargePaise += r.customerChargePaise;
      evAgg.gstPaise += r.gstPaise;
      evAgg.totalPayablePaise += r.totalPayablePaise;
    } else if (r.billingStatus === "PENDING") {
      pendingBillingCount += 1;
    } else {
      failedOrReconciliationCount += 1;
    }
    eventAggMap.set(r.eventId, evAgg);
  }

  const totalPaidPaise = options?.eventId
    ? 0
    : payments.reduce((sum, p) => sum + p.amountPaise, 0);
  const outstandingPaise = Math.max(0, totalPayablePaise - totalPaidPaise);

  return {
    billingModel: "POSTPAID",
    currency: "INR",
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    rateCard: {
      name: rateCard.name,
      ratePaisePerMin: rateCard.ratePaisePerMin,
      gstBps: rateCard.gstBps,
    },
    summary: {
      totalCalls: rows.length,
      totalBillableCalls,
      pendingBillingCount,
      failedOrReconciliationCount,
      totalBillableSeconds,
      usageChargePaise,
      gstPaise,
      totalPayablePaise,
      totalPaidPaise,
      outstandingPaise,
    },
    eventTotals: Array.from(eventAggMap.values()),
    usage: rows,
    invoices,
    payments,
  };
}

/**
 * Admin-only internal provider cost & gross margin report.
 */
export async function getAdminMarginReport(actor: AuthActor) {
  if (actor.role !== "admin") {
    throw new ForbiddenError("Administrator access required for margin reports");
  }

  const usages = await prisma.callUsageRecord.findMany({
    select: {
      customerChargePaise: true,
      providerCostPaise: true,
      reconciliationStatus: true,
    },
  });

  let revenueExclGstPaise = 0;
  let knownProviderCostPaise = 0;
  let pendingReconciliationCount = 0;

  for (const u of usages) {
    revenueExclGstPaise += u.customerChargePaise;
    if (u.providerCostPaise !== null) {
      knownProviderCostPaise += u.providerCostPaise;
    } else {
      pendingReconciliationCount += 1;
    }
  }

  return {
    totalRecords: usages.length,
    pendingReconciliationCount,
    ...calculateGrossMargin(revenueExclGstPaise, knownProviderCostPaise),
  };
}
