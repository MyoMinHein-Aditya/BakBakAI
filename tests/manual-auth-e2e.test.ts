import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  users: [] as Array<{
    id: string;
    name: string;
    email: string;
    phoneE164: string | null;
    passwordHash: string | null;
    role: string;
    deletedAt: Date | null;
  }>,
  sessions: new Map<
    string,
    {
      sessionToken: string;
      userId: string;
      expires: Date;
    }
  >(),
  auditLogs: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        return (
          state.users.find((u) => {
            if (where?.deletedAt === null && u.deletedAt !== null) return false;
            if (where?.id && u.id !== where.id) return false;
            if (Array.isArray(where?.OR)) {
              return where.OR.some((cond: Record<string, unknown>) => {
                const emailCond = cond.email as { equals?: string } | string | undefined;
                const emailVal = typeof emailCond === "string" ? emailCond : emailCond?.equals;
                if (emailVal && u.email.toLowerCase() === emailVal.toLowerCase()) return true;
                if (cond.phoneE164 && u.phoneE164 === cond.phoneE164) return true;
                return false;
              });
            }
            const emailCond = where?.email as { equals?: string } | string | undefined;
            const emailVal = typeof emailCond === "string" ? emailCond : emailCond?.equals;
            if (emailVal && u.email.toLowerCase() !== emailVal.toLowerCase()) return false;
            if (where?.phoneE164 && u.phoneE164 !== where.phoneE164) return false;
            return true;
          }) ?? null
        );
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        return (
          state.users.find((u) => {
            if (where.id && u.id !== where.id) return false;
            if (where.email && u.email.toLowerCase() !== where.email.toLowerCase()) return false;
            return true;
          }) ?? null
        );
      }),
      create: vi.fn(
        async ({
          data,
        }: {
          data: { name: string; email: string; phoneE164: string; passwordHash: string; role?: string };
        }) => {
          const user = {
            id: `user-${state.users.length + 1}`,
            name: data.name,
            email: data.email.toLowerCase(),
            phoneE164: data.phoneE164,
            passwordHash: data.passwordHash,
            role: data.role ?? "HOST",
            deletedAt: null,
          };
          state.users.push(user);
          return user;
        }
      ),
      upsert: vi.fn(async ({ where, create }: { where: { email: string }; create: Record<string, string> }) => {
        const existing = state.users.find((u) => u.email === where.email);
        if (existing) return existing;
        const user = {
          id: `user-${state.users.length + 1}`,
          name: create.name ?? "Super Admin",
          email: where.email,
          phoneE164: null,
          passwordHash: create.passwordHash ?? null,
          role: create.role ?? "ADMIN",
          deletedAt: null,
        };
        state.users.push(user);
        return user;
      }),
    },
    session: {
      create: vi.fn(async ({ data }: { data: { sessionToken: string; userId: string; expires: Date } }) => {
        state.sessions.set(data.sessionToken, data);
        return data;
      }),
      findUnique: vi.fn(async ({ where }: { where: { sessionToken: string } }) => {
        const sess = state.sessions.get(where.sessionToken);
        if (!sess) return null;
        const user = state.users.find((u) => u.id === sess.userId) ?? null;
        return { ...sess, user };
      }),
      deleteMany: vi.fn(async ({ where }: { where: { sessionToken: string } }) => {
        const existed = state.sessions.delete(where.sessionToken);
        return { count: existed ? 1 : 0 };
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.auditLogs.push(data);
        return data;
      }),
    },
  },
}));

vi.mock("@/modules/organizations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/organizations")>();
  return {
    ...actual,
    ensureUserOrganization: vi.fn(async () => ({ id: "org-1" })),
  };
});

import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { POST as logoutPost } from "@/app/api/v1/auth/logout/route";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { POST as superAdminLoginPost } from "@/app/api/v1/super-admin/auth/login/route";
import { GET as superAdminOverviewGet } from "@/app/api/v1/super-admin/overview/route";
import { shouldUseSecureCookies } from "@/modules/accounts/accounts.http";
import { hashPassword } from "@/modules/accounts/password";
import { AuthJsAuthProvider, resetAuthProvider, setAuthProvider } from "@/modules/auth";

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) return "";
  return setCookieHeader.split(";")[0] ?? "";
}

describe("Manual Authentication End-to-End (Phase 1)", () => {
  beforeEach(() => {
    state.users = [];
    state.sessions.clear();
    state.auditLogs = [];
    vi.stubEnv("NODE_ENV", "test");
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
    process.env.AUTH_SECRET = "test-auth-secret-32-chars-minimum-1234";
    process.env.SARVAM_API_KEY = "sk-test";
    process.env.SUPER_ADMIN_EMAILS = "superadmin@bakbak.ai";
    delete process.env.AUTH_URL;
    setAuthProvider(new AuthJsAuthProvider());
  });

  afterEach(() => {
    resetAuthProvider();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("1-4. handles registration, duplicate email, valid manual login, invalid password, unknown email, and missing credentials", async () => {
    // Registration creates HOST user and sets session cookie
    const regRes = await registerPost(
      new NextRequest("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Asha Rao",
          email: "asha@example.com",
          phone: "9876543210",
          password: "SecurePassword123!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(regRes.status).toBe(201);
    expect(state.users[0]?.role).toBe("HOST");

    // Duplicate email rejected with 409
    const dupRes = await registerPost(
      new NextRequest("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Asha Duplicate",
          email: "ASHA@example.com",
          phone: "9876543211",
          password: "SecurePassword123!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(dupRes.status).toBe(409);

    // Role injection rejected with 400
    const roleInjRes = await registerPost(
      new NextRequest("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Attacker",
          email: "attacker@example.com",
          phone: "9876543212",
          password: "SecurePassword123!",
          role: "ADMIN",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(roleInjRes.status).toBe(400);

    // Valid manual login
    const loginRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: "asha@example.com",
          password: "SecurePassword123!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(loginRes.status).toBe(200);
    const cookie = extractCookiePair(loginRes.headers.get("set-cookie"));
    expect(cookie).toContain("authjs.session-token=");

    // Invalid password
    const badPwRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: "asha@example.com",
          password: "WrongPassword!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(badPwRes.status).toBe(401);

    // Unknown email
    const unknownRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: "nobody@example.com",
          password: "SecurePassword123!",
        }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(unknownRes.status).toBe(401);

    // Missing credentials
    const missingRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "", password: "" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(missingRes.status).toBe(400);
  });

  it("5-8. persists session across refresh, rejects unauthenticated/expired sessions, and invalidates on logout", async () => {
    const hash = await hashPassword("ValidPass123!");
    state.users.push({
      id: "host-1",
      name: "Ravi",
      email: "ravi@example.com",
      phoneE164: "+919876543210",
      passwordHash: hash,
      role: "HOST",
      deletedAt: null,
    });

    // Unauthenticated protected route
    const unauthMe = await meGet(
      new NextRequest("http://localhost:3000/api/v1/auth/me"),
      { params: Promise.resolve({}) }
    );
    expect(unauthMe.status).toBe(401);

    // Login
    const loginRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "ravi@example.com", password: "ValidPass123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    const cookie = extractCookiePair(loginRes.headers.get("set-cookie"));

    // Simulated refresh: /api/v1/auth/me succeeds with cookie
    const authedMe = await meGet(
      new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(authedMe.status).toBe(200);
    const authedJson = (await authedMe.json()) as { data: { userId: string; isSuperAdmin: boolean } };
    expect(authedJson.data.userId).toBe("host-1");
    expect(authedJson.data.isSuperAdmin).toBe(false);

    // Logout invalidates DB session & clears cookie
    const logoutRes = await logoutPost(
      new NextRequest("http://localhost:3000/api/v1/auth/logout", {
        method: "POST",
        headers: { cookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(logoutRes.status).toBe(200);
    expect(state.sessions.size).toBe(0);

    // Subsequent request with old cookie fails
    const afterLogoutMe = await meGet(
      new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(afterLogoutMe.status).toBe(401);

    // Expired session rejected
    state.sessions.set("expired-tok", {
      sessionToken: "expired-tok",
      userId: "host-1",
      expires: new Date(Date.now() - 10_000),
    });
    const expiredMe = await meGet(
      new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=expired-tok" },
      }),
      { params: Promise.resolve({}) }
    );
    expect(expiredMe.status).toBe(401);
  });

  it("9-10. enforces RBAC: client cannot access super-admin portal, super-admin retains authorization", async () => {
    state.users.push({
      id: "host-1",
      name: "Client Host",
      email: "client@example.com",
      phoneE164: "+919876543210",
      passwordHash: await hashPassword("ClientPass123!"),
      role: "HOST",
      deletedAt: null,
    });
    state.users.push({
      id: "sa-1",
      name: "Super Admin",
      email: "superadmin@bakbak.ai",
      phoneE164: null,
      passwordHash: await hashPassword("SuperAdminPass123!"),
      role: "ADMIN",
      deletedAt: null,
    });

    // Client login succeeds on client portal, denied on super-admin portal
    const clientSaLogin = await superAdminLoginPost(
      new NextRequest("http://localhost:3000/api/v1/super-admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "client@example.com", password: "ClientPass123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(clientSaLogin.status).toBe(401);

    // Client session cannot access super-admin API
    const clientLogin = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "client@example.com", password: "ClientPass123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    const clientCookie = extractCookiePair(clientLogin.headers.get("set-cookie"));
    const forbiddenSa = await superAdminOverviewGet(
      new NextRequest("http://localhost:3000/api/v1/super-admin/overview", {
        headers: { cookie: clientCookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(forbiddenSa.status).toBe(403);

    // Super admin cannot login on client portal, succeeds on super-admin portal
    const saOnClient = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "superadmin@bakbak.ai", password: "SuperAdminPass123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(saOnClient.status).toBe(401);

    const saLogin = await superAdminLoginPost(
      new NextRequest("http://localhost:3000/api/v1/super-admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "superadmin@bakbak.ai", password: "SuperAdminPass123!" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(saLogin.status).toBe(200);
    const saCookie = extractCookiePair(saLogin.headers.get("set-cookie"));

    const saMe = await meGet(
      new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: saCookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(saMe.status).toBe(200);
    const saMeJson = (await saMe.json()) as { data: { isSuperAdmin: boolean } };
    expect(saMeJson.data.isSuperAdmin).toBe(true);
  });

  it("11. aligns session cookie Secure flag with AUTH_URL / request protocol in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_URL", "http://localhost:3000");
    expect(shouldUseSecureCookies()).toBe(false);

    vi.stubEnv("AUTH_URL", "https://app.bakbak.ai");
    expect(shouldUseSecureCookies()).toBe(true);

    delete process.env.AUTH_URL;
    expect(shouldUseSecureCookies(new Request("http://localhost:3000/api/v1/auth/login"))).toBe(false);
    expect(shouldUseSecureCookies(new Request("https://app.bakbak.ai/api/v1/auth/login"))).toBe(true);
  });
});
