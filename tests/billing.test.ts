import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import {
  calculateCallUsagePaise,
  calculateGrossMargin,
  formatPaiseAsInr,
} from "@/modules/billing/billing-math";

const billingDb = {
  usages: new Map<string, Record<string, unknown>>(),
  callJobs: [] as Array<Record<string, unknown>>,
  events: [] as Array<{ id: string; userId: string; title: string }>,
  guests: [] as Array<{ id: string; userId: string; name: string }>,
  ledgers: new Map<string, Record<string, unknown>>(),
};

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: {
    rateCard: {
      findFirst: vi.fn(async () => null),
    },
    callUsageRecord: {
      findUnique: vi.fn(async ({ where }: { where: { providerExecutionId?: string } }) => {
        if (!where.providerExecutionId) return null;
        return billingDb.usages.get(where.providerExecutionId) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where?: { userId?: string; eventId?: string } }) => {
        return Array.from(billingDb.usages.values()).filter(
          (u) =>
            (!where?.userId || u.userId === where.userId) &&
            (!where?.eventId || u.eventId === where.eventId)
        );
      }),
    },
    callJob: {
      findMany: vi.fn(async ({ where }: { where?: { userId?: string; eventId?: string } }) => {
        return billingDb.callJobs.filter(
          (c) =>
            (!where?.userId || c.userId === where.userId) &&
            (!where?.eventId || c.eventId === where.eventId)
        );
      }),
    },
    event: {
      findMany: vi.fn(async ({ where }: { where?: { userId?: string } }) => {
        return billingDb.events.filter((e) => !where?.userId || e.userId === where.userId);
      }),
    },
    guest: {
      findMany: vi.fn(async ({ where }: { where?: { userId?: string } }) => {
        return billingDb.guests.filter((g) => !where?.userId || g.userId === where.userId);
      }),
    },
    invoice: {
      findMany: vi.fn(async () => []),
    },
    paymentRecord: {
      findMany: vi.fn(async () => []),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        callUsageRecord: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
            const key = String(data.providerExecutionId);
            if (billingDb.usages.has(key)) {
              const err = new Error("Unique constraint failed") as Error & { code: string };
              err.code = "P2002";
              throw err;
            }
            const row = { id: `usage_${billingDb.usages.size + 1}`, ...data };
            billingDb.usages.set(key, row);
            return row;
          }),
        },
        ledgerTransaction: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
            const key = String(data.idempotencyKey);
            if (!billingDb.ledgers.has(key)) {
              billingDb.ledgers.set(key, { id: `led_${billingDb.ledgers.size + 1}`, ...data });
            }
            return billingDb.ledgers.get(key);
          }),
        },
      };
      return fn(tx);
    }),
  },
}));

import {
  getCustomerBillingOverview,
  recordCallUsage,
} from "@/modules/billing/billing.service";
import { GET as overviewRoute } from "@/app/api/v1/billing/overview/route";
import { GET as adminMarginsRoute } from "@/app/api/v1/billing/admin/margins/route";

describe("Postpaid Per-Call Billing & Financial Math (Integer Paise)", () => {
  beforeEach(() => {
    billingDb.usages.clear();
    billingDb.callJobs = [];
    billingDb.events = [];
    billingDb.guests = [];
    billingDb.ledgers.clear();
  });

  afterEach(() => {
    resetAuthProvider();
  });

  it("calculates exact proportional charges for 30s, 60s, and 120s at ₹5.00/min + 18% GST", () => {
    expect(calculateCallUsagePaise(30, 500, 1800).customerChargePaise).toBe(250); // ₹2.50
    expect(calculateCallUsagePaise(60, 500, 1800).customerChargePaise).toBe(500); // ₹5.00
    const twoMin = calculateCallUsagePaise(120, 500, 1800);
    expect(twoMin.customerChargePaise).toBe(1000); // ₹10.00
    expect(twoMin.gstPaise).toBe(180); // ₹1.80
    expect(twoMin.totalPayablePaise).toBe(1180); // ₹11.80
    expect(formatPaiseAsInr(twoMin.totalPayablePaise)).toBe("₹11.80");
  });

  it("handles zero-duration failed calls with zero charge and never invents amounts", async () => {
    const calc = calculateCallUsagePaise(0, 500, 1800);
    expect(calc.customerChargePaise).toBe(0);
    expect(calc.totalPayablePaise).toBe(0);

    const res = await recordCallUsage({
      userId: "user_a",
      eventId: "evt_1",
      guestId: "g_1",
      callJobId: "cj_1",
      callAttemptId: "ca_1",
      providerExecutionId: "exec_zero",
      billableSeconds: 0,
      completedAt: new Date(),
    });
    expect(res).toBeNull();
    expect(billingDb.usages.size).toBe(0);
  });

  it("computes gross margin from revenue excl. GST and actual provider cost", () => {
    const margin = calculateGrossMargin(1000, 600);
    expect(margin.grossMarginPaise).toBe(400);
    expect(margin.grossMarginPercent).toBe(40);
  });

  it("charges only completed calls, leaves pending/failed at ₹0, flags missing duration, and aggregates event totals exactly", async () => {
    const now = new Date();
    billingDb.events.push({ id: "evt_1", userId: "user_a", title: "Rahul Birthday" });
    billingDb.guests.push(
      { id: "g_abhishek", userId: "user_a", name: "Abhishek" },
      { id: "g_aditya", userId: "user_a", name: "Aditya" },
      { id: "g_kalp", userId: "user_a", name: "Kalp" },
      { id: "g_fail", userId: "user_a", name: "Rohan" },
      { id: "g_nodur", userId: "user_a", name: "Neha" }
    );
    billingDb.callJobs.push(
      { id: "cj_abhishek", userId: "user_a", eventId: "evt_1", guestId: "g_abhishek", status: "INITIATED", completedAt: null, updatedAt: now, createdAt: now, attempts: [] },
      { id: "cj_aditya", userId: "user_a", eventId: "evt_1", guestId: "g_aditya", status: "QUEUED", completedAt: null, updatedAt: now, createdAt: now, attempts: [] },
      { id: "cj_kalp", userId: "user_a", eventId: "evt_1", guestId: "g_kalp", status: "COMPLETED", completedAt: now, updatedAt: now, createdAt: now, attempts: [{ id: "ca_kalp", providerCallSid: "exec_kalp", durationSeconds: 60, endedAt: now }] },
      { id: "cj_fail", userId: "user_a", eventId: "evt_1", guestId: "g_fail", status: "FAILED", completedAt: now, updatedAt: now, createdAt: now, attempts: [] },
      { id: "cj_nodur", userId: "user_a", eventId: "evt_1", guestId: "g_nodur", status: "COMPLETED", completedAt: now, updatedAt: now, createdAt: now, attempts: [{ id: "ca_nodur", providerCallSid: "exec_nodur", durationSeconds: null, endedAt: now }] }
    );

    // Record Kalp's completed 60s call TWICE (duplicate webhook test)
    await recordCallUsage({
      userId: "user_a",
      eventId: "evt_1",
      guestId: "g_kalp",
      callJobId: "cj_kalp",
      callAttemptId: "ca_kalp",
      providerExecutionId: "exec_kalp",
      billableSeconds: 60,
      completedAt: now,
    });
    await recordCallUsage({
      userId: "user_a",
      eventId: "evt_1",
      guestId: "g_kalp",
      callJobId: "cj_kalp",
      callAttemptId: "ca_kalp",
      providerExecutionId: "exec_kalp",
      billableSeconds: 60,
      completedAt: now,
    });

    // Exactly ONE billing record created!
    expect(billingDb.usages.size).toBe(1);

    const overview = await getCustomerBillingOverview({ userId: "user_a", role: "host" });
    expect(overview.summary.totalCalls).toBe(5);
    expect(overview.summary.totalBillableCalls).toBe(1);
    expect(overview.summary.pendingBillingCount).toBe(2); // Abhishek + Aditya
    expect(overview.summary.failedOrReconciliationCount).toBe(2); // Rohan FAILED + Neha missing duration
    expect(overview.summary.usageChargePaise).toBe(500); // ₹5.00 only for Kalp
    expect(overview.eventTotals.length).toBe(1);
    expect(overview.eventTotals[0]!.usageChargePaise).toBe(overview.summary.usageChargePaise);

    const kalpRow = overview.usage.find((r) => r.guestName === "Kalp")!;
    const abhishekRow = overview.usage.find((r) => r.guestName === "Abhishek")!;
    const nehaRow = overview.usage.find((r) => r.guestName === "Neha")!;
    expect(kalpRow.customerChargePaise).toBe(500);
    expect(abhishekRow.customerChargePaise).toBe(0);
    expect(abhishekRow.billingStatus).toBe("PENDING");
    expect(nehaRow.customerChargePaise).toBe(0);
    expect(nehaRow.billingStatus).toBe("RECONCILIATION_REQUIRED");
  });

  it("loads cleanly with empty billing history", async () => {
    const overview = await getCustomerBillingOverview({ userId: "user_empty", role: "host" });
    expect(overview.summary.totalCalls).toBe(0);
    expect(overview.summary.usageChargePaise).toBe(0);
    expect(overview.eventTotals).toEqual([]);
    expect(overview.usage).toEqual([]);
  });

  it("enforces authentication and admin-only margin report authorization", async () => {
    setAuthProvider({ name: "test", authenticateRequest: async () => null });
    const unauth = await overviewRoute(
      new NextRequest("http://localhost:3000/api/v1/billing/overview"),
      { params: Promise.resolve({}) }
    );
    expect(unauth.status).toBe(401);

    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "user_a", role: "host" }),
    });
    const forbidden = await adminMarginsRoute(
      new NextRequest("http://localhost:3000/api/v1/billing/admin/margins"),
      { params: Promise.resolve({}) }
    );
    expect(forbidden.status).toBe(403);
  });
});
