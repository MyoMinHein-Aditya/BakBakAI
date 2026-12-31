import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPrisma, prisma } from "@/lib/prisma";
import { ensureUserOrganization } from "@/modules/organizations/organizations.service";
import {
  acknowledgeTrialMilestone,
  assertCanCreateOrLaunchCampaign,
  assertCanStartSingleTestCall,
  deductTrialCreditForCompletedCall,
  getOrganizationTrialStatus,
  getTrialInitiatedCallCount,
  resolvePendingTrialPopup,
  TRIAL_INITIAL_CREDITS,
} from "@/modules/wallet/trial";
import { POST as trialMilestoneRoute } from "@/app/api/v1/wallet/trial-milestone/route";
import { NextRequest } from "next/server";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import { getMyWallet } from "@/modules/wallet";

describe("Trial Account & Free Calling Credits System", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv("INTERNAL_TEAM_EMAILS", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret-32-chars-minimum-len");
    vi.stubEnv("BAKBAK_DB_POOLER_URL", "postgresql://postgres:postgres@127.0.0.1:5432/bakbak");
  });

  it("1-2. allocates exactly 5 trial credits for new organizations and never duplicates for existing orgs", async () => {
    const orgCreate = vi.fn().mockResolvedValue({ id: "org-new-1" });
    const memberCreate = vi.fn().mockResolvedValue({ id: "mem-1" });
    const ledgerCreate = vi.fn().mockResolvedValue({ id: "tx-1" });

    vi.spyOn(prisma.organizationMember, "findFirst")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ organizationId: "org-new-1" } as never);

    vi.spyOn(getPrisma(), "$transaction").mockImplementationOnce(async (cb) =>
      cb({
        organization: { create: orgCreate },
        organizationMember: { create: memberCreate },
        trialCreditTransaction: { create: ledgerCreate },
      } as never)
    );

    const createdId = await ensureUserOrganization("user-1", "Kalpataru", "kalpataru@example.com");
    expect(createdId).toBeTruthy();
    expect(orgCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trialStatus: "ACTIVE",
          trialTotalCredits: TRIAL_INITIAL_CREDITS,
          trialUsedCredits: 0,
        }),
      })
    );
    expect(ledgerCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          creditDelta: 5,
          balanceAfter: 5,
          reason: "TRIAL_INITIAL_ALLOCATION",
        }),
      })
    );

    // Second login / check finds existing org and does NOT allocate again
    const existingId = await ensureUserOrganization("user-1", "Kalpataru", "kalpataru@example.com");
    expect(existingId).toBe("org-new-1");
    expect(orgCreate).toHaveBeenCalledTimes(1);
    expect(ledgerCreate).toHaveBeenCalledTimes(1);
  });

  it("3-5 & 11-13. allows 5 single test calls, blocks 6th when exhausted, keeps trial separate from paid INR, and unlocks after ₹300 top-up", async () => {
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "trial@example.com",
      balancePaise: 0,
    } as never);
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 0 },
    } as never);
    vi.spyOn(prisma.organizationMember, "findFirst").mockResolvedValue({
      organization: {
        id: "org-trial-1",
        trialStatus: "ACTIVE",
        trialTotalCredits: 5,
        trialUsedCredits: 3,
        trialAllocatedAt: new Date(),
      },
    } as never);

    const snap = await getOrganizationTrialStatus("user-trial-1");
    expect(snap.remainingCredits).toBe(2);
    expect(snap.hasPaidAccess).toBe(false);
    expect(snap.canLaunchCampaigns).toBe(true);
    expect(snap.totalTrialCalls).toBe(50);
    expect(snap.canMakeSingleTestCall).toBe(true);

    const authOk = await assertCanStartSingleTestCall({ userId: "user-trial-1", role: "host" });
    expect(authOk.mode).toBe("TRIAL");

    // Exhausted (5/5 used) -> 6th call blocked with 402 TRIAL_EXHAUSTED
    vi.spyOn(prisma.organizationMember, "findFirst").mockResolvedValue({
      organization: {
        id: "org-trial-1",
        trialStatus: "EXHAUSTED",
        trialTotalCredits: 5,
        trialUsedCredits: 5,
        trialAllocatedAt: new Date(),
      },
    } as never);

    await expect(
      assertCanStartSingleTestCall({ userId: "user-trial-1", role: "host" })
    ).rejects.toMatchObject({ code: "TRIAL_EXHAUSTED", statusCode: 402 });

    // Dashboard / wallet remains accessible even when trial is exhausted
    vi.spyOn(prisma.walletTransaction, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.callAttempt, "findMany").mockResolvedValue([] as never);
    const wallet = await getMyWallet("user-trial-1");
    expect(wallet.balancePaise).toBe(0);
    expect(wallet.trial.trialStatus).toBe("EXHAUSTED");
    expect(wallet.trial.remainingCredits).toBe(0);

    // Verified ₹300 top-up unlocks paid calling & campaigns
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 30_000 },
    } as never);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "trial@example.com",
      balancePaise: 30_000,
    } as never);
    const paidSnap = await getOrganizationTrialStatus("user-trial-1");
    expect(paidSnap.hasPaidAccess).toBe(true);
    expect(paidSnap.canLaunchCampaigns).toBe(true);
    expect(paidSnap.trialStatus).toBe("CONVERTED");
  });

  it("6-9. deducts 1 credit atomically on completed connected call, ignores 0s/unanswered calls, and prevents duplicate or concurrent overspend", async () => {
    // 0s / unanswered call -> no deduction
    const zeroRes = await deductTrialCreditForCompletedCall({
      userId: "user-trial-1",
      callAttemptId: "att-0",
      durationSeconds: 0,
    });
    expect(zeroRes.deducted).toBe(false);

    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "trial@example.com",
      balancePaise: 0,
    } as never);
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 0 },
    } as never);
    vi.spyOn(prisma.organizationMember, "findFirst").mockResolvedValue({
      organization: {
        id: "org-trial-1",
        trialStatus: "ACTIVE",
        trialTotalCredits: 5,
        trialUsedCredits: 4,
        trialAllocatedAt: new Date(),
      },
    } as never);

    // Connected completed call -> atomic increment + ledger insert + EXHAUSTED on 5th credit
    const orgUpdate = vi.fn().mockResolvedValue({ id: "org-trial-1" });
    const ledgerCreate = vi.fn().mockResolvedValue({ id: "tx-5" });
    vi.spyOn(getPrisma(), "$transaction").mockImplementationOnce(async (cb) =>
      cb({
        trialCreditTransaction: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: ledgerCreate,
        },
        organization: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({ trialTotalCredits: 5, trialUsedCredits: 5 }),
          update: orgUpdate,
        },
      } as never)
    );

    const res1 = await deductTrialCreditForCompletedCall({
      userId: "user-trial-1",
      callAttemptId: "att-5",
      durationSeconds: 32,
    });
    expect(res1).toEqual({ deducted: true, remainingCredits: 0 });
    expect(orgUpdate).toHaveBeenCalledWith({
      where: { id: "org-trial-1" },
      data: { trialStatus: "EXHAUSTED" },
    });
    expect(ledgerCreate).toHaveBeenCalledTimes(1);

    // Duplicate webhook for att-5 -> ignored (no double deduction)
    vi.spyOn(getPrisma(), "$transaction").mockImplementationOnce(async (cb) =>
      cb({
        trialCreditTransaction: {
          findUnique: vi.fn().mockResolvedValue({ id: "tx-5" }),
          create: ledgerCreate,
        },
        organization: {},
      } as never)
    );
    const dupRes = await deductTrialCreditForCompletedCall({
      userId: "user-trial-1",
      callAttemptId: "att-5",
      durationSeconds: 32,
    });
    expect(dupRes.deducted).toBe(false);
    expect(ledgerCreate).toHaveBeenCalledTimes(1);
  });

  it("10. enforces 5 credits x 10 calls = 50 total trial calls, blocks when exhausted or exceeded, and keeps paid accounts unchanged", async () => {
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "trial@example.com",
      balancePaise: 0,
    } as never);
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 0 },
    } as never);
    vi.spyOn(prisma.organizationMember, "findFirst").mockResolvedValue({
      organization: {
        id: "org-1",
        trialStatus: "ACTIVE",
        trialTotalCredits: 5,
        trialUsedCredits: 0,
        trialAllocatedAt: new Date(),
      },
    } as never);
    const attemptCountSpy = vi.spyOn(prisma.callAttempt, "count").mockResolvedValue(0 as never);

    // 0 calls used -> 10, 50 allowed
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 10 })
    ).resolves.toMatchObject({ mode: "TRIAL", allowance: 50, remainingAllowance: 50 });
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 50 })
    ).resolves.toMatchObject({ mode: "TRIAL", allowance: 50, remainingAllowance: 50 });

    // 2 calls used -> 48 remaining -> 8 allowed
    attemptCountSpy.mockResolvedValue(2 as never);
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 8 })
    ).resolves.toMatchObject({ mode: "TRIAL", allowance: 50, remainingAllowance: 48 });

    // 45 calls used -> 5 allowed, 6 blocked
    attemptCountSpy.mockResolvedValue(45 as never);
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 5 })
    ).resolves.toMatchObject({ mode: "TRIAL", allowance: 50, remainingAllowance: 5 });
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 6 })
    ).rejects.toThrow(/5 of 50 calls remaining.*₹300/i);

    // 50 calls used -> 1 blocked
    attemptCountSpy.mockResolvedValue(50 as never);
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-trial-1", role: "host" }, { eligibleGuestCount: 1 })
    ).rejects.toThrow(/0 of 50 calls remaining.*₹300/i);

    // Paid account -> allowed beyond 50 calls
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 30_000 },
    } as never);
    await expect(
      assertCanCreateOrLaunchCampaign({ userId: "user-paid-1", role: "host" }, { eligibleGuestCount: 60 })
    ).resolves.toMatchObject({ mode: "PAID" });
  });

  it("14. resolves WELCOME -> TWO_LEFT -> ONE_LEFT -> EXHAUSTED milestones once per organization and persists dismissal", async () => {
    const empty = { welcomeShownAt: null, twoLeftShownAt: null, oneLeftShownAt: null, exhaustedShownAt: null };
    expect(resolvePendingTrialPopup({ hasPaidAccess: false, usedCredits: 0, remainingCredits: 5, milestones: empty, organizationId: "org-1" })).toBe("WELCOME");
    expect(resolvePendingTrialPopup({ hasPaidAccess: false, usedCredits: 3, remainingCredits: 2, milestones: empty, organizationId: "org-1" })).toBe("TWO_LEFT");
    expect(resolvePendingTrialPopup({ hasPaidAccess: false, usedCredits: 4, remainingCredits: 1, milestones: empty, organizationId: "org-1" })).toBe("ONE_LEFT");
    expect(resolvePendingTrialPopup({ hasPaidAccess: false, usedCredits: 5, remainingCredits: 0, milestones: empty, organizationId: "org-1" })).toBe("EXHAUSTED");
    expect(resolvePendingTrialPopup({ hasPaidAccess: true, usedCredits: 5, remainingCredits: 0, milestones: empty, organizationId: "org-1" })).toBeNull();

    // Dismissing WELCOME via API persists org-level state so it never repeats
    resetAuthProvider();
    setAuthProvider({
      name: "test-host",
      authenticateRequest: async () => ({ userId: "user-trial-1", role: "host" }),
    });
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "trial@example.com",
      balancePaise: 0,
    } as never);
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 0 },
    } as never);
    vi.spyOn(prisma.organizationMember, "findFirst").mockResolvedValue({
      organization: {
        id: "org-1",
        trialStatus: "ACTIVE",
        trialTotalCredits: 5,
        trialUsedCredits: 0,
        trialAllocatedAt: new Date(),
      },
    } as never);
    const upsertSpy = vi.spyOn(prisma.platformSetting, "upsert").mockResolvedValue({ key: "org_trial_milestones:org-1" } as never);
    vi.spyOn(prisma.platformSetting, "findUnique")
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ value: { welcomeShownAt: "2026-12-26T00:00:00.000Z" } } as never);

    const res = await trialMilestoneRoute(
      new NextRequest("http://localhost/api/v1/wallet/trial-milestone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ milestone: "WELCOME" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as { ok: boolean; data: { trial: { pendingPopup: string | null } } };
    expect(body.data.trial.pendingPopup).toBeNull();
    expect(typeof acknowledgeTrialMilestone).toBe("function");
  });

  it("15. excludes synthetic exotel-failed-* dispatches from getTrialInitiatedCallCount so failed dispatches do not consume trial calls", async () => {
    const countSpy = vi.spyOn(prisma.callAttempt, "count").mockResolvedValue(1 as never);
    const count = await getTrialInitiatedCallCount("user-trial-1");
    expect(count).toBe(1);
    expect(countSpy).toHaveBeenCalledWith({
      where: {
        callJob: { userId: "user-trial-1" },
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
    });
  });
});
