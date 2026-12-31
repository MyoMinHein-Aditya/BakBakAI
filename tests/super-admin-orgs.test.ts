import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as superAdminOverviewGet } from "@/app/api/v1/super-admin/overview/route";
import { GET as superAdminOrgsGet } from "@/app/api/v1/super-admin/organizations/route";
import { ForbiddenError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import {
  getOrganizationDetailForSuperAdmin,
  requireOrganizationAccess,
  requirePlatformSuperAdmin,
} from "@/modules/organizations";

describe("Super Admin Multi-Organization Portal, RBAC & Tenant Isolation", () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
    process.env.AUTH_SECRET ??= "x".repeat(32);
    process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
  });

  afterEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
  });

  it("blocks unauthenticated (401) and non-super-admin users (403) from Super Admin APIs", async () => {
    const unauthRes = await superAdminOverviewGet(
      new NextRequest("http://localhost:3000/api/v1/super-admin/overview"),
      { params: Promise.resolve({}) }
    );
    expect(unauthRes.status).toBe(401);

    // Authenticated normal HOST user
    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "host-1", role: "host" }),
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "host-1",
      role: "HOST",
      email: "client@example.com",
    } as never);

    await expect(
      requirePlatformSuperAdmin(new NextRequest("http://localhost:3000/api/v1/super-admin/overview"))
    ).rejects.toThrow(ForbiddenError);

    const forbiddenOverview = await superAdminOverviewGet(
      new NextRequest("http://localhost:3000/api/v1/super-admin/overview"),
      { params: Promise.resolve({}) }
    );
    expect(forbiddenOverview.status).toBe(403);

    const forbiddenOrgs = await superAdminOrgsGet(
      new NextRequest("http://localhost:3000/api/v1/super-admin/organizations"),
      { params: Promise.resolve({}) }
    );
    expect(forbiddenOrgs.status).toBe(403);
  });

  it("enforces organization-level tenant isolation and role hierarchy", async () => {
    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "user-org-a", role: "host" }),
    });

    // Org A member trying to access Org B -> no membership row -> 403 Forbidden
    const findMembership = vi.spyOn(prisma.organizationMember, "findUnique");
    findMembership.mockResolvedValueOnce(null);
    await expect(
      requireOrganizationAccess(
        new NextRequest("http://localhost:3000/api/v1/events"),
        "org-b-id"
      )
    ).rejects.toThrow(ForbiddenError);

    // ORGANIZATION_USER trying ORGANIZATION_ADMIN-only action -> 403 Forbidden
    findMembership.mockResolvedValueOnce({
      role: "ORGANIZATION_USER",
      organization: { deletedAt: null, status: "ACTIVE" },
    } as never);
    await expect(
      requireOrganizationAccess(
        new NextRequest("http://localhost:3000/api/v1/events"),
        "org-a-id",
        { requiredRole: "ORGANIZATION_ADMIN" }
      )
    ).rejects.toThrow(ForbiddenError);

    // ORGANIZATION_ADMIN accessing their own Org A -> allowed
    findMembership.mockResolvedValueOnce({
      role: "ORGANIZATION_ADMIN",
      organization: { deletedAt: null, status: "ACTIVE" },
    } as never);
    const access = await requireOrganizationAccess(
      new NextRequest("http://localhost:3000/api/v1/events"),
      "org-a-id",
      { requiredRole: "ORGANIZATION_ADMIN" }
    );
    expect(access.memberRole).toBe("ORGANIZATION_ADMIN");
  });

  it("returns tenant-privacy-safe organization detail without private transcripts or guest phones", async () => {
    vi.spyOn(prisma.organization, "findFirst").mockResolvedValue({
      id: "org-1",
      name: "Client A Organization",
      slug: "client-a",
      status: "ACTIVE",
      lastActiveAt: new Date("2026-12-25T10:00:00Z"),
      createdAt: new Date("2026-12-20T10:00:00Z"),
      updatedAt: new Date("2026-12-25T10:00:00Z"),
      owner: {
        id: "u1",
        email: "clienta@example.com",
        name: "Client A",
        balancePaise: 50000,
        _count: { events: 2, campaigns: 1, callAttempts: 5 },
      },
      members: [
        {
          id: "m1",
          role: "ORGANIZATION_ADMIN",
          createdAt: new Date("2026-12-20T10:00:00Z"),
          user: { id: "u1", email: "clienta@example.com", name: "Client A" },
        },
      ],
    } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "a1" } as never);

    const detail = await getOrganizationDetailForSuperAdmin("org-1", {
      userId: "sa-1",
      role: "admin",
      platformRole: "SUPER_ADMIN",
      email: "bakbakai2026@gmail.com",
    });

    expect(detail.name).toBe("Client A Organization");
    expect(detail.aggregateUsage).toEqual({
      eventsCount: 2,
      campaignsCount: 1,
      callsCount: 5,
      memberCount: 1,
    });
    expect(detail.privacyNotice).toContain("Tenant privacy enforced");
    expect("transcripts" in detail).toBe(false);
    expect("guests" in detail).toBe(false);
    expect("recordingKey" in detail).toBe(false);
  });

  it("removes Admin navigation link from normal user-facing sidebars", () => {
    const dashboardNav = readFileSync(resolve("public/dashboard.html"), "utf8").match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    const billingNav = readFileSync(resolve("public/billing.html"), "utf8").match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(dashboardNav).not.toContain('id="nav-admin"');
    expect(dashboardNav).not.toContain('href="admin.html"');
    expect(billingNav).not.toContain('id="nav-admin"');
    expect(billingNav).not.toContain('href="admin.html"');
  });
});
