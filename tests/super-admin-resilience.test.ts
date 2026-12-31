import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SuperAdminApiError,
  createLatestRequestGuard,
  fetchSuperAdminJson,
  normalizeAnalyticsData,
  normalizeAuditLogsList,
  normalizeBillingOverview,
  normalizeInvoicesList,
  normalizeMonitoringData,
  normalizeOrganizationDetail,
  normalizeOrganizationsList,
  normalizeOverviewData,
  normalizeProviderCostDashboard,
  normalizeServiceControlData,
  normalizeSettingsData,
} from "@/lib/super-admin-api";
import { SectionErrorBanner } from "@/components/super-admin/AdminControls";

// Mock next/navigation and next/link for SSR rendering tests of Super Admin components
vi.mock("next/navigation", () => ({
  usePathname: () => "/super-admin/dashboard",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useParams: () => ({ organizationId: "org-1" }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...props }, children),
}));

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Super Admin Frontend Resilience & Undefined.length Regression Suite", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. handles empty arrays across all five Super Admin sections", async () => {
    const overview = await fetchSuperAdminJson(
      "/api/v1/super-admin/overview",
      normalizeOverviewData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              counts: {
                totalOrganizations: 0,
                activeOrganizations: 0,
                inactiveOrganizations: 0,
                suspendedOrganizations: 0,
                recentlyActiveOrganizations: 0,
              },
              aggregateUsage: {
                totalRegisteredUsers: 0,
                totalEvents: 0,
                totalCampaigns: 0,
                totalCalls: 0,
                successfulCalls: 0,
                failedCalls: 0,
                pendingCalls: 0,
                totalCallDurationSeconds: 0,
                totalBilledPaise: 0,
                pendingPaymentsCount: 0,
                pendingPaymentsPaise: 0,
                totalWalletBalancePaise: 0,
              },
              dailySeries: [],
              recentCriticalAlerts: [],
              recentOrganizations: [],
            },
          }),
      }
    );
    expect(overview.dailySeries).toEqual([]);
    expect(overview.recentCriticalAlerts).toEqual([]);
    expect(overview.recentOrganizations).toEqual([]);

    const orgs = await fetchSuperAdminJson(
      "/api/v1/super-admin/organizations",
      normalizeOrganizationsList,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: { items: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 } },
          }),
      }
    );
    expect(orgs.items).toEqual([]);
    expect(orgs.pagination.totalPages).toBe(1);

    const billing = await fetchSuperAdminJson(
      "/api/v1/super-admin/billing",
      normalizeBillingOverview,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: { callPricePaise: 600, users: [], paymentRequests: [], transactions: [] },
          }),
      }
    );
    expect(billing.users).toEqual([]);
    expect(billing.paymentRequests).toEqual([]);
    expect(billing.transactions).toEqual([]);

    const invoices = await fetchSuperAdminJson(
      "/api/v1/super-admin/invoices",
      normalizeInvoicesList,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: { invoices: [] } }),
      }
    );
    expect(invoices.invoices).toEqual([]);

    const monitoring = await fetchSuperAdminJson(
      "/api/v1/super-admin/monitoring",
      normalizeMonitoringData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              checkedAt: "2026-12-26T04:00:00.000Z",
              services: [],
              recentErrors: [],
              recentWebhookFailures: [],
              aggregateCallStatuses: [],
            },
          }),
      }
    );
    expect(monitoring.services).toEqual([]);
    expect(monitoring.recentErrors).toEqual([]);

    const settings = await fetchSuperAdminJson(
      "/api/v1/super-admin/settings",
      normalizeSettingsData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              frozenVoiceEngine: {
                sttProvider: "sarvam",
                sttModel: "saaras:v4",
                llmProvider: "sarvam",
                llmModel: "sarvam-105b",
                ttsProvider: "sarvam",
                ttsModel: "bulbul:v4-flash",
                voiceProvider: "exotel",
              },
              voiceRegistry: [],
              savedConfig: {
                defaultTestRecipientLimit: 2,
                allowTestCalls: true,
                maintenanceNotice: "",
              },
            },
          }),
      }
    );
    expect(settings.voiceRegistry).toEqual([]);
  });

  it("2. handles populated arrays across all five Super Admin sections", async () => {
    const overview = await fetchSuperAdminJson(
      "/api/v1/super-admin/overview",
      normalizeOverviewData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              counts: {
                totalOrganizations: 2,
                activeOrganizations: 2,
                inactiveOrganizations: 0,
                suspendedOrganizations: 0,
                recentlyActiveOrganizations: 1,
              },
              aggregateUsage: {
                totalRegisteredUsers: 5,
                totalEvents: 3,
                totalCampaigns: 2,
                totalCalls: 10,
                successfulCalls: 8,
                failedCalls: 2,
                pendingCalls: 0,
                totalCallDurationSeconds: 600,
                totalBilledPaise: 6000,
                pendingPaymentsCount: 1,
                pendingPaymentsPaise: 50000,
                totalWalletBalancePaise: 100000,
              },
              dailySeries: [
                { date: "2026-12-25", calls: 5, completed: 4, failed: 1, durationSeconds: 300 },
              ],
              recentCriticalAlerts: [
                {
                  id: "err-1",
                  requestId: "req-1",
                  endpoint: "/api/v1/test",
                  statusCode: 500,
                  safeMessage: "Server error",
                  module: "billing",
                  timestamp: "2026-12-26T00:00:00.000Z",
                },
              ],
              recentOrganizations: [
                {
                  id: "org-1",
                  name: "Acme Events",
                  status: "ACTIVE",
                  lastActiveAt: null,
                  createdAt: "2026-12-20T00:00:00.000Z",
                  ownerEmail: "owner@acme.test",
                  walletBalancePaise: 50000,
                  memberCount: 2,
                  eventsCount: 3,
                },
              ],
            },
          }),
      }
    );
    expect(overview.dailySeries).toHaveLength(1);
    expect(overview.recentCriticalAlerts).toHaveLength(1);
    expect(overview.recentOrganizations).toHaveLength(1);

    const settings = await fetchSuperAdminJson(
      "/api/v1/super-admin/settings",
      normalizeSettingsData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              frozenVoiceEngine: {
                sttProvider: "sarvam",
                sttModel: "saaras:v4",
                llmProvider: "sarvam",
                llmModel: "sarvam-105b",
                ttsProvider: "sarvam",
                ttsModel: "bulbul:v4-flash",
                voiceProvider: "exotel",
              },
              voiceRegistry: [
                {
                  voiceId: "shubh_enhi_ads",
                  displayName: "Shubh",
                  gender: "male",
                  provider: "sarvam",
                  model: "bulbul:v4-flash",
                  languageSupport: ["en-IN", "hi-IN", "ta-IN", "te-IN", "kn-IN"],
                  active: true,
                  isDefault: true,
                },
              ],
              savedConfig: {
                defaultTestRecipientLimit: 2,
                allowTestCalls: true,
                maintenanceNotice: "",
              },
            },
          }),
      }
    );
    expect(settings.voiceRegistry).toHaveLength(1);
    expect(settings.voiceRegistry[0]?.languageSupport).toHaveLength(5);
  });

  it("3. normalizes omitted array properties safely without undefined.length crashes", async () => {
    const overview = await fetchSuperAdminJson(
      "/api/v1/super-admin/overview",
      normalizeOverviewData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              counts: { totalOrganizations: 1 },
              aggregateUsage: { totalCalls: 0 },
              // dailySeries, recentCriticalAlerts, recentOrganizations intentionally omitted
            },
          }),
      }
    );
    expect(overview.dailySeries).toEqual([]);
    expect(overview.recentCriticalAlerts).toEqual([]);
    expect(overview.recentOrganizations).toEqual([]);

    const orgs = await fetchSuperAdminJson(
      "/api/v1/super-admin/organizations",
      normalizeOrganizationsList,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(orgs.items).toEqual([]);
    expect(orgs.pagination.totalPages).toBe(1);

    const invoices = await fetchSuperAdminJson(
      "/api/v1/super-admin/invoices",
      normalizeInvoicesList,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(invoices.invoices).toEqual([]);

    const analytics = await fetchSuperAdminJson(
      "/api/v1/super-admin/analytics",
      normalizeAnalyticsData,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(analytics.byOrganization).toEqual([]);

    const costs = await fetchSuperAdminJson(
      "/api/v1/super-admin/provider-costs",
      normalizeProviderCostDashboard,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(costs.rateCards).toEqual([]);
    expect(costs.callCosts).toEqual([]);

    const monitoring = await fetchSuperAdminJson(
      "/api/v1/super-admin/monitoring",
      normalizeMonitoringData,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(monitoring.recentErrors).toEqual([]);
    expect(monitoring.recentWebhookFailures).toEqual([]);

    const audit = await fetchSuperAdminJson(
      "/api/v1/super-admin/audit-logs",
      normalizeAuditLogsList,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(audit.items).toEqual([]);

    const serviceControl = await fetchSuperAdminJson(
      "/api/v1/super-admin/service-control",
      normalizeServiceControlData,
      {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: {} }),
      }
    );
    expect(serviceControl.campaigns).toEqual([]);
    expect(serviceControl.organizations).toEqual([]);
  });

  it("4. handles null values for optional collections safely", async () => {
    const overview = await fetchSuperAdminJson(
      "/api/v1/super-admin/overview",
      normalizeOverviewData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              counts: { totalOrganizations: 1 },
              aggregateUsage: { totalCalls: 1 },
              dailySeries: null,
              recentCriticalAlerts: null,
              recentOrganizations: null,
            },
          }),
      }
    );
    expect(overview.dailySeries).toEqual([]);
    expect(overview.recentCriticalAlerts).toEqual([]);
    expect(overview.recentOrganizations).toEqual([]);

    const settings = await fetchSuperAdminJson(
      "/api/v1/super-admin/settings",
      normalizeSettingsData,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              voiceRegistry: [
                {
                  voiceId: "shubh_enhi_ads",
                  displayName: "Shubh",
                  gender: "male",
                  languageSupport: null,
                },
              ],
            },
          }),
      }
    );
    expect(settings.voiceRegistry[0]?.languageSupport).toEqual([]);

    const orgDetail = await fetchSuperAdminJson(
      "/api/v1/super-admin/organizations/org-1",
      normalizeOrganizationDetail,
      {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: {
              id: "org-1",
              name: "Acme",
              recentActivity: null,
            },
          }),
      }
    );
    expect(orgDetail.recentActivity).toEqual([]);
  });

  it("5. logs and reports malformed API responses instead of silently faking empty success", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    // Non-array where array is expected
    await expect(
      fetchSuperAdminJson("/api/v1/super-admin/invoices", normalizeInvoicesList, {
        fetchImpl: async () =>
          makeJsonResponse({ ok: true, data: { invoices: "not-an-array" } }),
      })
    ).rejects.toMatchObject({ kind: "malformed_response" });

    // Missing required root object in overview
    await expect(
      fetchSuperAdminJson("/api/v1/super-admin/overview", normalizeOverviewData, {
        fetchImpl: async () => makeJsonResponse({ ok: true, data: { dailySeries: [] } }),
      })
    ).rejects.toMatchObject({ kind: "malformed_response" });

    // Non-JSON HTML response with HTTP 200
    await expect(
      fetchSuperAdminJson("/api/v1/super-admin/settings", normalizeSettingsData, {
        fetchImpl: async () => new Response("<html>Bad Gateway</html>", { status: 200 }),
      })
    ).rejects.toMatchObject({ kind: "malformed_response" });

    expect(errSpy).toHaveBeenCalled();
  });

  it("6. classifies HTTP 500 as recoverable server_error and isolates widget failures", async () => {
    const results = await Promise.allSettled([
      fetchSuperAdminJson("/api/v1/super-admin/billing", normalizeBillingOverview, {
        fetchImpl: async () =>
          makeJsonResponse({
            ok: true,
            data: { callPricePaise: 600, users: [], paymentRequests: [], transactions: [] },
          }),
      }),
      fetchSuperAdminJson("/api/v1/super-admin/invoices", normalizeInvoicesList, {
        fetchImpl: async () =>
          makeJsonResponse(
            { ok: false, error: { code: "INTERNAL_ERROR", message: "Database timeout" } },
            500
          ),
      }),
    ]);

    expect(results[0]?.status).toBe("fulfilled");
    expect(results[1]?.status).toBe("rejected");
    if (results[1]?.status === "rejected") {
      expect(results[1].reason).toBeInstanceOf(SuperAdminApiError);
      expect((results[1].reason as SuperAdminApiError).kind).toBe("server_error");
      expect((results[1].reason as SuperAdminApiError).statusCode).toBe(500);
      expect((results[1].reason as SuperAdminApiError).message).toBe("Database timeout");
    }
  });

  it("7. detects HTTP 401 after session expiry and invokes onAuthExpired", async () => {
    const onAuthExpired = vi.fn();
    await expect(
      fetchSuperAdminJson("/api/v1/super-admin/monitoring", normalizeMonitoringData, {
        onAuthExpired,
        fetchImpl: async () =>
          makeJsonResponse(
            { ok: false, error: { code: "UNAUTHORIZED", message: "Session expired" } },
            401
          ),
      })
    ).rejects.toMatchObject({ kind: "auth_expired", statusCode: 401 });

    expect(onAuthExpired).toHaveBeenCalledTimes(1);
  });

  it("8. renders all five Super Admin sections cleanly without runtime crashes during navigation", async () => {
    // Dynamically import all 5 section pages and verify SSR render with SuperAdminAuthProvider
    const { SuperAdminAuthProvider } = await import(
      "@/components/super-admin/SuperAdminAuthProvider"
    );
    const [
      { default: DashboardPage },
      { default: OrganizationsPage },
      { default: BillingPage },
      { default: MonitoringPage },
      { default: SettingsPage },
    ] = await Promise.all([
      import("@/app/super-admin/dashboard/page"),
      import("@/app/super-admin/organizations/page"),
      import("@/app/super-admin/billing/page"),
      import("@/app/super-admin/monitoring/page"),
      import("@/app/super-admin/settings/page"),
    ]);

    for (const PageComponent of [
      DashboardPage,
      OrganizationsPage,
      BillingPage,
      MonitoringPage,
      SettingsPage,
    ]) {
      const html = renderToStaticMarkup(
        React.createElement(
          SuperAdminAuthProvider,
          null,
          React.createElement(PageComponent)
        )
      );
      expect(html).toContain("Verifying Super Admin session");
      expect(html).not.toContain("Super Admin View Error");
    }

    const bannerHtml = renderToStaticMarkup(
      React.createElement(SectionErrorBanner, {
        error: { kind: "server_error", message: "Temporary failure" },
        onRetry: () => undefined,
      })
    );
    expect(bannerHtml).toContain("Temporary failure");
    expect(bannerHtml).toContain("Retry");
  });

  it("9. prevents out-of-order concurrent requests from overwriting newer state", async () => {
    const guard = createLatestRequestGuard();
    const first = guard.next();
    expect(first.isLatest()).toBe(true);
    expect(first.signal?.aborted).toBe(false);

    // Second request starts before first resolves
    const second = guard.next();
    expect(first.signal?.aborted).toBe(true);
    expect(first.isLatest()).toBe(false);
    expect(second.isLatest()).toBe(true);

    // Simulate out-of-order resolution: second resolves first, first resolves second
    let state = "initial";
    const resolveSecond = async () => {
      if (second.isLatest()) state = "newer-data";
    };
    const resolveFirst = async () => {
      if (first.isLatest()) state = "stale-data";
    };

    await resolveSecond();
    await resolveFirst();
    expect(state).toBe("newer-data");
  });

  it("10. succeeds on retry after a temporary API failure", async () => {
    let attempt = 0;
    const mockFetch: typeof fetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        return makeJsonResponse(
          { ok: false, error: { message: "Temporary upstream outage" } },
          503
        );
      }
      return makeJsonResponse({
        ok: true,
        data: {
          items: [
            {
              id: "org-1",
              name: "Recovered Org",
              status: "ACTIVE",
              billingStatus: "PAID",
              serviceEnabled: true,
              createdAt: "2026-12-26T00:00:00.000Z",
              lastActiveAt: null,
              ownerEmail: "admin@recovered.test",
              ownerName: "Admin",
              walletBalancePaise: 50000,
              memberCount: 1,
              aggregateUsage: { eventsCount: 2, campaignsCount: 1, callsCount: 4 },
            },
          ],
          pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        },
      });
    };

    await expect(
      fetchSuperAdminJson("/api/v1/super-admin/organizations", normalizeOrganizationsList, {
        fetchImpl: mockFetch,
      })
    ).rejects.toMatchObject({ kind: "server_error", statusCode: 503 });

    const retried = await fetchSuperAdminJson(
      "/api/v1/super-admin/organizations",
      normalizeOrganizationsList,
      { fetchImpl: mockFetch }
    );
    expect(retried.items).toHaveLength(1);
    expect(retried.items[0]?.name).toBe("Recovered Org");
  });
});
