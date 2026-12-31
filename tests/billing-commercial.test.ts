import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  calculateGuestPackageQuote,
  listStandardPackageQuotes,
} from "@/modules/wallet/pricing";
import {
  billableMinutes,
  getMaxBillableMinutesPerCall,
  walletCallBilling,
} from "@/modules/wallet";
import { createCallsService } from "@/modules/calls/calls.service";
import { isInternalTeamEmail } from "@/modules/wallet/access";
import { createWebhooksService } from "@/modules/webhooks/webhooks.service";

describe("Commercial Guest Packages & Billing Safety", () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    process.env.AUTH_SECRET = process.env.AUTH_SECRET || "x".repeat(32);
  });

  it("calculates 50, 100, 150, 200, 400, and 800 guest packages accurately", () => {
    const quotes = listStandardPackageQuotes();
    expect(quotes.map((q) => q.guestCount)).toEqual([50, 100, 150, 200, 400, 800]);
    expect(quotes[0]!.recommendedTopupPaise).toBe(50 * 600);
    expect(quotes[1]!.recommendedTopupPaise).toBe(100 * 580);
    expect(quotes[2]!.recommendedTopupPaise).toBe(150 * 560);
    expect(quotes[3]!.recommendedTopupPaise).toBe(200 * 540);
    expect(quotes[4]!.recommendedTopupPaise).toBe(400 * 520);
    expect(quotes[5]!.recommendedTopupPaise).toBe(800 * 500);

    const custom = calculateGuestPackageQuote(350);
    expect(custom.tierId).toBe("pack-custom-mid");
    expect(custom.recommendedTopupPaise).toBe(350 * 520);
  });

  it("rounds 1-minute (45s) and multi-minute (61s) call durations correctly", () => {
    expect(billableMinutes(0)).toBe(0);
    expect(billableMinutes(45)).toBe(1);
    expect(billableMinutes(60)).toBe(1);
    expect(billableMinutes(61)).toBe(2);
    expect(billableMinutes(120)).toBe(2);
    expect(getMaxBillableMinutesPerCall()).toBe(2); // 60s + 30s Exotel TimeLimit -> 2 started mins
  });

  it("rejects campaign launch when wallet balance cannot cover max call exposure", async () => {
    const mockBilling = {
      assertCanAfford: vi.fn(async () => {
        throw new Error("INSUFFICIENT_BALANCE");
      }),
      chargeCompletedCall: vi.fn(async () => {}),
    };
    const mockRepo = {
      findCampaignById: vi.fn(async () => ({
        id: "cmp_1",
        userId: "usr_1",
        eventId: "evt_1",
        name: "Test",
        status: "DRAFT",
        languageCode: "hi-IN",
        scriptTemplate: null,
        startedAt: null,
        metadata: null,
        event: {
          id: "evt_1",
          title: "Event",
          startsAt: new Date(),
          venue: null,
          timezone: "Asia/Kolkata",
          languageCode: "hi-IN",
          scriptTemplate: null,
          deletedAt: null,
          user: { name: "Host" },
        },
        voiceProfile: null,
      })),
      findEligibleGuests: vi.fn(async () => [
        { id: "g_1", name: "Guest", phoneE164: "+919811112222", preferredLanguage: "hi-IN" },
      ]),
    } as never;

    const service = createCallsService({
      repository: mockRepo,
      billing: mockBilling,
      telephonyAdapter: {
        provider: "exotel",
        mode: "LIVE_PROVIDER",
        initiateCall: vi.fn(),
      },
      enqueueFn: async () => "db-fallback",
    });

    await expect(
      service.startDemoCampaign({ userId: "usr_1", role: "host" }, "cmp_1", {})
    ).rejects.toThrow("INSUFFICIENT_BALANCE");
    expect(mockBilling.assertCanAfford).toHaveBeenCalledWith("usr_1", 1);
  });

  it("requires explicit confirmPaidCall=true for Single Test Call", async () => {
    const service = createCallsService();
    await expect(
      service.startSingleTestCall!(
        { userId: "usr_1", role: "host" },
        { eventId: "evt_1", guestId: "g_1", confirmPaidCall: false }
      )
    ).rejects.toThrow(/Explicit confirmation is required/);
  });

  it("does not charge wallet for failed/unanswered calls or duplicate webhooks", async () => {
    const chargeCompletedCall = vi.fn(async () => {});
    const repo = {
      findWebhookEvent: vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: "we_1" }),
      createWebhookEvent: vi.fn(async () => ({ id: "we_1" })),
      markWebhookEventProcessed: vi.fn(async () => {}),
      findCallAttemptBySid: vi.fn(async () => ({
        id: "att_1",
        userId: "usr_1",
        callJobId: "job_1",
        provider: "exotel",
        status: "INITIATED",
        callJob: { eventId: "evt_1", guestId: "g_1", campaignId: "cmp_1", status: "INITIATED", completedAt: null },
      })),
      updateCallAttemptAndJob: vi.fn(async () => {}),
      recordCallOutcome: vi.fn(async () => {}),
    } as never;

    const webhooks = createWebhooksService(repo, {
      chargeCompletedCall,
    });

    // Failed call -> zero charge
    await webhooks.processExotelStatusWebhook(new Headers(), { CallSid: "cs_1", Status: "failed", Duration: "0", EventId: "ev_fail" });
    expect(chargeCompletedCall).not.toHaveBeenCalled();

    // Duplicate webhook -> zero charge
    await webhooks.processExotelStatusWebhook(new Headers(), { CallSid: "cs_1", Status: "completed", Duration: "45", EventId: "ev_fail" });
    expect(chargeCompletedCall).not.toHaveBeenCalled();
  });

  it("walletCallBilling exports billableMinutes and assertCanAfford", () => {
    expect(typeof walletCallBilling.assertCanAfford).toBe("function");
    expect(typeof walletCallBilling.chargeCompletedCall).toBe("function");
  });

  it("isInternalTeamEmail normalizes case/whitespace and uses exact matching", () => {
    const prev = process.env.INTERNAL_TEAM_EMAILS;
    process.env.INTERNAL_TEAM_EMAILS = " BakBakAI2026@gmail.com , founder@bakbak.ai ";
    try {
      expect(isInternalTeamEmail("bakbakai2026@gmail.com")).toBe(true);
      expect(isInternalTeamEmail("  FOUNDER@BAKBAK.AI ")).toBe(true);
      expect(isInternalTeamEmail("external@gmail.com")).toBe(false);
      expect(isInternalTeamEmail("bakbakai2026@gmail.com.evil.com")).toBe(false);
      expect(isInternalTeamEmail(null)).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.INTERNAL_TEAM_EMAILS;
      else process.env.INTERNAL_TEAM_EMAILS = prev;
    }
  });
});
