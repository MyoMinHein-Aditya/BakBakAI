import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getVoiceRegistry, listCompatibleVoices } from "@/modules/voice/tts-compatibility";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import { GET as getAnalytics } from "@/app/api/v1/super-admin/analytics/route";
import { GET as getAuditLogs } from "@/app/api/v1/super-admin/audit-logs/route";
import { GET as getBilling } from "@/app/api/v1/super-admin/billing/route";
import { GET as getSettings, PATCH as patchSettings } from "@/app/api/v1/super-admin/settings/route";
import { GET as getProviderCosts } from "@/app/api/v1/super-admin/provider-costs/route";
import { GET as getUsageMonitoring } from "@/app/api/v1/super-admin/usage-monitoring/route";
import { GET as getNotifications } from "@/app/api/v1/super-admin/notifications/route";
import { GET as getInvoices } from "@/app/api/v1/super-admin/invoices/route";
import { computeUnitCostPaise, verifyInvoicePayment } from "@/modules/organizations/cost-accounting.service";
import { MIN_INITIAL_TOPUP_PAISE, getAccountAccessStatus } from "@/modules/wallet/access";
import { POST as testEnvPostRoute } from "@/app/api/v1/super-admin/test-environment/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { parseUtcDateRange, toIstDayKey } from "@/lib/datetime";
import { clearApiErrorEventsForTest, listApiErrorEvents } from "@/lib/monitoring-events";
import { getOrganizationProviderConfig } from "@/modules/organizations/organizations.service";
import { POST as clientLoginRoute } from "@/app/api/v1/auth/login/route";
import { POST as superAdminLoginRoute } from "@/app/api/v1/super-admin/auth/login/route";
import { POST as startCampaignRoute } from "@/app/api/v1/campaigns/[campaignId]/start/route";
import { hashPassword } from "@/modules/accounts/password";
import {
  TEST_ENV_DEFAULT_RECIPIENTS,
  TEST_ENV_MAX_CONCURRENCY,
  TEST_ENV_MAX_RECIPIENTS,
  validateTestEnvironmentLimits,
} from "@/modules/super-admin-test/limits";
import { prisma } from "@/lib/prisma";

describe("Voice Library Expansion (8 Voices) & Super Admin Control Panel", () => {
  beforeEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("AUTH_SECRET", "test-secret-at-least-32-characters-long");
    vi.stubEnv("DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:5432/bakbak_test");
  });

  it("1. provides 4 Male and 4 Female verified voices on sarvam bulbul:v4-flash with shubh_enhi_ads as default", () => {
    const registry = getVoiceRegistry({ activeOnly: true });
    expect(registry).toHaveLength(8);
    expect(registry.filter((v) => v.gender === "male")).toHaveLength(4);
    expect(registry.filter((v) => v.gender === "female")).toHaveLength(4);
    expect(registry.every((v) => v.provider === "sarvam" && v.model === "bulbul:v4-flash")).toBe(true);
    const defaultVoice = registry.find((v) => v.isDefault);
    expect(defaultVoice?.voiceId).toBe("shubh_enhi_ads");

    const compatible = listCompatibleVoices({
      allowedVoicesCsv: registry.map((v) => v.voiceId).join(","),
    });
    expect(compatible).toHaveLength(8);
  });

  it("2. enforces server-side SUPER_ADMIN authorization and blocks unauthenticated / normal HOST requests", async () => {
    const unauthReq = new NextRequest("http://localhost/api/v1/super-admin/analytics");
    const ctx = { params: Promise.resolve({}) };
    expect((await getAnalytics(unauthReq, ctx)).status).toBe(401);
    expect((await getAuditLogs(unauthReq, ctx)).status).toBe(401);
    expect((await getSettings(unauthReq, ctx)).status).toBe(401);

    setAuthProvider({
      name: "test-host",
      authenticateRequest: async () => ({ userId: "host-user-1", role: "host" }),
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "host-user-1",
      role: "HOST",
      email: "client@example.com",
    } as never);

    expect((await getAnalytics(unauthReq, ctx)).status).toBe(403);
    expect((await getAuditLogs(unauthReq, ctx)).status).toBe(403);
    expect((await getSettings(unauthReq, ctx)).status).toBe(403);
  });

  it("3. enforces strict Test Environment limits (default 2, max 5 recipients, concurrency 1)", async () => {
    expect(TEST_ENV_DEFAULT_RECIPIENTS).toBe(2);
    expect(TEST_ENV_MAX_RECIPIENTS).toBe(5);
    expect(TEST_ENV_MAX_CONCURRENCY).toBe(1);

    await expect(
      validateTestEnvironmentLimits({ recipientCount: 6 })
    ).rejects.toThrow(/maximum 5 recipients/i);

    await expect(
      validateTestEnvironmentLimits({ recipientCount: 2, requestedLimit: 6 })
    ).rejects.toThrow(/cannot exceed 5/i);

    await expect(
      validateTestEnvironmentLimits({ recipientCount: 5, requestedLimit: 5, voiceId: "kavya_hi_conversational" })
    ).resolves.toBeUndefined();
  });

  it("4. blocks campaign start with 403 when organization service is paused or suspended", async () => {
    setAuthProvider({
      name: "test-host",
      authenticateRequest: async () => ({ userId: "host-1", role: "host" }),
    });
    vi.spyOn(prisma.campaign, "findUnique").mockResolvedValue({
      event: { organization: { serviceEnabled: false, status: "ACTIVE" } },
    } as never);

    const req = new NextRequest("http://localhost/api/v1/campaigns/camp-1/start", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const res = await startCampaignRoute(req, { params: Promise.resolve({ campaignId: "camp-1" }) });
    expect(res.status).toBe(403);
  });

  it("5. persists Super Admin settings to PlatformSetting and writes AuditLog, and protects billing", async () => {
    setAuthProvider({
      name: "test-admin",
      authenticateRequest: async () => ({ userId: "admin-1", role: "admin" }),
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "admin-1",
      role: "ADMIN",
      email: "admin@bakbak.ai",
    } as never);
    vi.spyOn(prisma.platformSetting, "findUnique").mockResolvedValue(null);
    const upsertSpy = vi.spyOn(prisma.platformSetting, "upsert").mockResolvedValue({} as never);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({} as never);

    const req = new NextRequest("http://localhost/api/v1/super-admin/settings", {
      method: "PATCH",
      body: JSON.stringify({
        defaultTestRecipientLimit: 3,
        allowTestCalls: true,
        maintenanceNotice: "Scheduled window",
      }),
    });
    const res = await patchSettings(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy).toHaveBeenCalledTimes(1);

    // Verify normal HOST user cannot access billing
    setAuthProvider({
      name: "test-host",
      authenticateRequest: async () => ({ userId: "host-2", role: "host" }),
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "host-2",
      role: "HOST",
      email: "client@example.com",
    } as never);
    expect((await getBilling(new NextRequest("http://localhost/api/v1/super-admin/billing"), { params: Promise.resolve({}) })).status).toBe(403);
  });

  it("6. strictly separates Super Admin login vs normal client login server-side", async () => {
    const validHash = await hashPassword("SuperSecret123!");
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({} as never);

    // Case 1: Super Admin (ADMIN) on normal client login -> 401 "Invalid username or password." & NO session created
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "admin-1",
      name: "Super Admin",
      role: "ADMIN",
      passwordHash: validHash,
    } as never);
    const sessionSpy = vi.spyOn(prisma.session, "create").mockResolvedValue({} as never);

    const adminOnClientRes = await clientLoginRoute(
      new NextRequest("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: "super@example.com", password: "SuperSecret123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(adminOnClientRes.status).toBe(401);
    const adminOnClientBody = (await adminOnClientRes.json()) as { error?: { message?: string } };
    expect(adminOnClientBody.error?.message).toBe("Invalid username or password.");
    expect(sessionSpy).not.toHaveBeenCalled();

    // Case 2: Super Admin (ADMIN) on /api/v1/super-admin/auth/login -> 200 + session cookie
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: "admin-1",
      role: "ADMIN",
      email: "super@example.com",
      name: "Super Admin",
    } as never);
    const okAdminRes = await superAdminLoginRoute(
      new NextRequest("http://localhost/api/v1/super-admin/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier: "super@example.com", password: "SuperSecret123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(okAdminRes.status).toBe(200);
    expect(okAdminRes.headers.get("set-cookie")).toBeTruthy();

    // Case 3: Client (HOST) on normal client login -> 200 + session cookie
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "host-1",
      name: "Client User",
      role: "HOST",
      passwordHash: validHash,
    } as never);
    const okClientRes = await clientLoginRoute(
      new NextRequest("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: "client@example.com", password: "SuperSecret123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(okClientRes.status).toBe(200);
    expect(okClientRes.headers.get("set-cookie")).toBeTruthy();

    // Case 4: Client (HOST) on /api/v1/super-admin/auth/login -> 401 "Invalid username or password." & NO session created
    sessionSpy.mockClear();
    const hostOnAdminRes = await superAdminLoginRoute(
      new NextRequest("http://localhost/api/v1/super-admin/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier: "client@example.com", password: "SuperSecret123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(hostOnAdminRes.status).toBe(401);
    const hostOnAdminBody = (await hostOnAdminRes.json()) as { error?: { message?: string } };
    expect(hostOnAdminBody.error?.message).toBe("Invalid username or password.");
    expect(sessionSpy).not.toHaveBeenCalled();
  });

  it("7. computes provider unit costs accurately, protects new admin APIs, and requires verified payment ref for invoices", async () => {
    expect(computeUnitCostPaise(250, "PER_1K_CHARS", 200)).toBe(50);
    expect(computeUnitCostPaise(60, "PER_SECOND", 1)).toBe(60);

    const unauth = new NextRequest("http://localhost/api/v1/super-admin/provider-costs");
    const ctx = { params: Promise.resolve({}) };
    expect((await getProviderCosts(unauth, ctx)).status).toBe(401);
    expect((await getUsageMonitoring(unauth, ctx)).status).toBe(401);
    expect((await getNotifications(unauth, ctx)).status).toBe(401);
    expect((await getInvoices(unauth, ctx)).status).toBe(401);

    await expect(
      verifyInvoicePayment(
        { invoiceId: "inv-1", verifiedPaymentRef: "   " },
        { userId: "admin-1", role: "admin", platformRole: "SUPER_ADMIN", email: "a@b.c" }
      )
    ).rejects.toThrow(/verified payment reference is required/i);
  });

  it("8. enforces ₹300 top-up for HOST users while allowing free zero-credit test events for Super Admin", async () => {
    expect(MIN_INITIAL_TOPUP_PAISE).toBe(30_000);

    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      email: "kalpataru05aug@gmail.com",
      balancePaise: 0,
    } as never);
    vi.spyOn(prisma.walletTransaction, "aggregate").mockResolvedValue({
      _sum: { amountPaise: 0 },
    } as never);

    const hostAccess = await getAccountAccessStatus("user-host-1");
    expect(hostAccess.topupVerified).toBe(false);
    expect(hostAccess.minTopupPaise).toBe(30_000);

    setAuthProvider({
      name: "test-admin",
      authenticateRequest: async () => ({
        userId: "admin-1",
        role: "admin",
        email: "bakbakai2026@gmail.com",
      }),
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "admin-1",
      email: "bakbakai2026@gmail.com",
      role: "ADMIN",
    } as never);
    vi.spyOn(prisma.voiceProfile, "findFirst").mockResolvedValue({
      id: "vp-1",
      gender: "male",
      languageCode: "hi-IN",
    } as never);
    const createEventSpy = vi.spyOn(prisma.event, "create").mockResolvedValue({
      id: "test-ev-1",
      userId: "admin-1",
      title: "[TEST] Super Admin Free Test Event",
      eventType: "birthday_party",
      organizerName: "Super Admin",
      venue: "BakBak Hall",
      languageCode: "hi-IN",
    } as never);
    vi.spyOn(prisma.guest, "createMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "audit-1" } as never);

    const createRes = await testEnvPostRoute(
      new NextRequest("http://localhost/api/v1/super-admin/test-environment", {
        method: "POST",
        body: JSON.stringify({
          action: "CREATE_DEMO",
          title: "Super Admin Free Test Event",
          organizerName: "Super Admin",
          venue: "BakBak Hall",
          voiceId: "shubh_enhi_ads",
          recipients: [{ name: "Mahesh", phoneE164: "+919876543210" }],
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(createRes.status).toBe(201);
    expect(createEventSpy).toHaveBeenCalledTimes(1);
  });

  it("9. blocks Super Admin email/role from normal signup and normal login with InvalidCredentials", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "bakbakai2026@gmail.com");

    const signupRes = await registerRoute(
      new NextRequest("http://localhost/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Fake Admin",
          phone: "9876543210",
          email: "bakbakai2026@gmail.com",
          password: "SuperSecret123!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(signupRes.status).toBe(401);
    const signupBody = (await signupRes.json()) as { error?: { message?: string } };
    expect(signupBody.error?.message).toBe("Invalid username or password.");
  });

  it("10. validates date ranges (400 on invalid dates), buckets IST midnight boundaries, records 4xx/5xx monitoring events, and isolates org provider modes", async () => {
    clearApiErrorEventsForTest();
    expect(() => parseUtcDateRange({ from: "not-a-date" })).toThrow(/Invalid 'from' date/i);
    expect(() => parseUtcDateRange({ from: "2026-12-26", to: "2026-12-20" })).toThrow(/earlier than or equal/i);
    // 20:00 UTC = 01:30 AM IST next day
    expect(toIstDayKey("2026-12-25T20:00:00.000Z")).toBe("2026-12-26");

    // Unauthenticated call records a 401 monitoring event with requestId
    const unauthRes = await getAnalytics(
      new NextRequest("http://localhost/api/v1/super-admin/analytics"),
      { params: Promise.resolve({}) }
    );
    expect(unauthRes.status).toBe(401);
    const events = listApiErrorEvents({ module: "platform-api" });
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]?.statusCode).toBe(401);

    vi.spyOn(prisma.organization, "findFirst").mockResolvedValueOnce({
      id: "org-prod-1",
      isDemo: false,
    } as never);
    vi.spyOn(prisma.platformSetting, "findUnique").mockResolvedValueOnce(null as never);
    const prodCfg = await getOrganizationProviderConfig("org-prod-1");
    expect(prodCfg.accountMode).toBe("production");
    expect(prodCfg.voiceProvider).toBe("sarvam_exotel");
    expect(prodCfg.requiresMinimumTopupPaise).toBe(30_000);

    vi.spyOn(prisma.organization, "findFirst").mockResolvedValueOnce({
      id: "org-demo-1",
      isDemo: true,
    } as never);
    vi.spyOn(prisma.platformSetting, "findUnique").mockResolvedValueOnce(null as never);
    const demoCfg = await getOrganizationProviderConfig("org-demo-1");
    expect(demoCfg.accountMode).toBe("demo");
    expect(demoCfg.voiceProvider).toBe("bolna_demo");
    expect(demoCfg.requiresMinimumTopupPaise).toBe(0);
  });
});
