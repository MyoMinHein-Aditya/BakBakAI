import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mock next-auth (whose ESM dist imports "next/server" without .js under Vitest Node SSR)
// and @/lib/prisma (whose Prisma 7 client requires a driver adapter at runtime).
vi.mock("next-auth", () => ({
  default: () => ({
    handlers: {
      GET: vi.fn(),
      POST: vi.fn(),
    },
    auth: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("next-auth/providers/google", () => ({
  default: (options: Record<string, unknown>) => ({
    id: "google",
    name: "Google",
    type: "oidc",
    options,
  }),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    account: { create: vi.fn(), findUnique: vi.fn() },
    session: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

import { POST as authLogoutPost } from "@/app/api/v1/auth/logout/route";
import { GET as authMeGet } from "@/app/api/v1/auth/me/route";
import { GET as nextAuthGet, POST as nextAuthPost } from "@/app/api/auth/[...nextauth]/route";
import * as envModule from "@/config/env";
import { envSchema, parseEnv } from "@/config/env";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  AuthJsAuthProvider,
  requireAuth,
  resetAuthProvider,
  revokeSessionByToken,
  SESSION_COOKIE_NAMES,
  setAuthProvider,
  type AuthActor,
  type AuthJsSessionRecord,
} from "@/modules/auth";
import { buildAuthConfig } from "@/modules/auth/auth.config";
import {
  createUserService,
  PrismaUserRepository,
  type UserProfile,
  type UserRepository,
} from "@/modules/users";

/**
 * Auth.js v5 Security & QA Test Suite.
 *
 * Note on test environment:
 * Live PostgreSQL and Google OAuth are not connected in unit/CI runs.
 * Database session lookups (`findSessionByToken`) and `UserRepository` / Prisma
 * client calls are mocked in-memory to verify fail-closed auth, session expiry,
 * ownership isolation, schema constraints, and secret isolation deterministically.
 */

const BASE_ENV: Record<string, string> = {
  NODE_ENV: "test",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bakbak_test",
  REDIS_URL: "redis://localhost:6379",
  AUTH_SECRET: "super-secret-auth-key-at-least-32-chars-long",
  AUTH_GOOGLE_ID: "google-client-id-123",
  AUTH_GOOGLE_SECRET: "google-client-secret-xyz-very-secret",
  SARVAM_API_KEY: "sarvam-test-key",
};

function createMockUserProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  const now = new Date("2026-12-22T10:00:00.000Z");
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Aarav Mehta",
    email: "aarav@example.com",
    phoneE164: null,
    role: "host",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function createInMemoryUserRepo(initialUsers: UserProfile[]): UserRepository {
  const users = new Map(initialUsers.map((u) => [u.id, u]));
  return {
    findById: async (userId: string) => users.get(userId) ?? null,
    create: async (input) => {
      const profile = createMockUserProfile({
        id: `user-${users.size + 1}`,
        name: input.name ?? null,
        email: input.email ?? null,
        phoneE164: input.phoneE164 ?? null,
        role: input.role ?? "host",
      });
      users.set(profile.id, profile);
      return profile;
    },
    updateById: async (userId, input) => {
      const existing = users.get(userId);
      if (!existing) {
        throw new Error("User not found");
      }
      const updated = { ...existing, ...input, updatedAt: new Date() };
      users.set(userId, updated);
      return updated;
    },
    softDeleteById: async (userId) => {
      const existing = users.get(userId);
      if (existing) {
        users.set(userId, { ...existing, deletedAt: new Date() });
      }
    },
  };
}

describe("Auth.js v5 Security & QA Suite", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  describe("1. Login — PostgreSQL-backed session to AuthActor mapping", () => {
    it("maps a valid HOST database session to AuthActor { userId, role: 'host' }", async () => {
      const sessionStore = new Map<string, AuthJsSessionRecord>([
        [
          "valid-host-token",
          {
            sessionToken: "valid-host-token",
            expires: new Date(Date.now() + 60 * 60 * 1000),
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              role: "HOST",
              deletedAt: null,
            },
          },
        ],
      ]);

      const provider = new AuthJsAuthProvider({
        findSessionByToken: async (token) => sessionStore.get(token) ?? null,
      });
      setAuthProvider(provider);

      const req = new Request("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=valid-host-token" },
      });

      const actor = await requireAuth(req);
      expect(actor).toEqual({
        userId: "11111111-1111-4111-8111-111111111111",
        role: "host",
      });
    });

    it("maps a valid ADMIN database session (__Secure- cookie) to AuthActor { userId, role: 'admin' }", async () => {
      const provider = new AuthJsAuthProvider({
        findSessionByToken: async (token) =>
          token === "valid-admin-token"
            ? {
                sessionToken: token,
                expires: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                  id: "22222222-2222-4222-8222-222222222222",
                  role: "ADMIN",
                  deletedAt: null,
                },
              }
            : null,
      });
      setAuthProvider(provider);

      const req = new Request("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "__Secure-authjs.session-token=valid-admin-token" },
      });

      const actor = await requireAuth(req);
      expect(actor).toEqual({
        userId: "22222222-2222-4222-8222-222222222222",
        role: "admin",
      });
    });

    it("GET /api/v1/auth/me returns 200 with { userId, role, email, name } for valid session", async () => {
      const userId = "11111111-1111-4111-8111-111111111111";
      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) =>
            token === "me-valid-token"
              ? {
                  sessionToken: token,
                  expires: new Date(Date.now() + 60 * 60 * 1000),
                  user: { id: userId, role: "HOST", deletedAt: null },
                }
              : null,
        })
      );

      const profile = createMockUserProfile({ id: userId, email: "host@bakbak.ai", name: "Host" });
      const { prismaUserRepository } = await import("@/modules/users");
      vi.spyOn(prismaUserRepository, "findById").mockResolvedValue(profile);

      const res = await authMeGet(
        new NextRequest("http://localhost:3000/api/v1/auth/me", {
          headers: { cookie: "authjs.session-token=me-valid-token" },
        }),
        { params: Promise.resolve({}) }
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        data: Record<string, unknown>;
      };
      expect(body.ok).toBe(true);
      expect(body.data).toEqual({
        userId,
        role: "host",
        email: "host@bakbak.ai",
        name: "Host",
        isSuperAdmin: false,
      });
    });
  });

  describe("2. Logout — deleted or missing session fails closed", () => {
    it("throws UnauthorizedError and returns 401 on /api/v1/auth/me after session deletion", async () => {
      const sessionStore = new Map<string, AuthJsSessionRecord>([
        [
          "logout-token",
          {
            sessionToken: "logout-token",
            expires: new Date(Date.now() + 60 * 60 * 1000),
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              role: "HOST",
              deletedAt: null,
            },
          },
        ],
      ]);

      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) => sessionStore.get(token) ?? null,
        })
      );

      // Simulate logout by deleting the PostgreSQL session row
      sessionStore.delete("logout-token");

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=logout-token" },
      });

      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);

      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { ok: boolean; error: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("UNAUTHORIZED");
    });

    it("fails closed when user is soft-deleted (deletedAt !== null)", async () => {
      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) => ({
            sessionToken: token,
            expires: new Date(Date.now() + 60 * 60 * 1000),
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              role: "HOST",
              deletedAt: new Date("2026-12-20T00:00:00.000Z"),
            },
          }),
        })
      );

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=soft-deleted-token" },
      });

      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);
      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
    });

    it("POST /api/v1/auth/logout revokes PostgreSQL session and clears all Auth.js session cookies", async () => {
      const { prisma } = await import("@/lib/prisma");
      const deleteManySpy = vi.mocked(prisma.session.deleteMany);
      deleteManySpy.mockReset();
      deleteManySpy.mockResolvedValue({ count: 1 } as never);

      const req = new NextRequest("http://localhost:3000/api/v1/auth/logout", {
        method: "POST",
        headers: { cookie: "authjs.session-token=active-logout-token" },
      });

      const res = await authLogoutPost(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; data: { loggedOut: boolean } };
      expect(body).toEqual({ ok: true, data: { loggedOut: true } });

      expect(deleteManySpy).toHaveBeenCalledTimes(1);
      expect(deleteManySpy).toHaveBeenCalledWith({
        where: { sessionToken: "active-logout-token" },
      });

      const setCookies = res.headers.getSetCookie();
      for (const cookieName of SESSION_COOKIE_NAMES) {
        const header = setCookies.find((c) => c.startsWith(`${cookieName}=`));
        expect(header).toBeDefined();
        expect(header).toMatch(/Max-Age=0/i);
        expect(header).toMatch(/HttpOnly/i);
        expect(header).toMatch(/SameSite=Lax/i);
        expect(header).toMatch(/Path=\//i);
        if (cookieName.startsWith("__Secure-")) {
          expect(header).toMatch(/;\s*Secure/i);
        }
      }
    });

    it("POST /api/v1/auth/logout is idempotent when no session cookie is present", async () => {
      const { prisma } = await import("@/lib/prisma");
      const deleteManySpy = vi.mocked(prisma.session.deleteMany);
      deleteManySpy.mockReset();

      const req = new NextRequest("http://localhost:3000/api/v1/auth/logout", {
        method: "POST",
      });

      const res = await authLogoutPost(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(200);
      expect(deleteManySpy).not.toHaveBeenCalled();

      const setCookies = res.headers.getSetCookie();
      expect(setCookies.length).toBe(SESSION_COOKIE_NAMES.length);
    });

    it("revokeSessionByToken ignores empty tokens and reports deletion count accurately", async () => {
      const deleteSpy = vi.fn(async () => 1);
      expect(await revokeSessionByToken("   ", deleteSpy)).toBe(false);
      expect(deleteSpy).not.toHaveBeenCalled();

      expect(await revokeSessionByToken("  tok-123  ", deleteSpy)).toBe(true);
      expect(deleteSpy).toHaveBeenCalledWith("tok-123");

      const emptyDeleteSpy = vi.fn(async () => 0);
      expect(await revokeSessionByToken("missing-tok", emptyDeleteSpy)).toBe(false);
    });
  });

  describe("3. Session expiry — expired session fails closed (401)", () => {
    it("rejects sessions with expires < now", async () => {
      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) => ({
            sessionToken: token,
            expires: new Date(Date.now() - 1000),
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              role: "HOST",
              deletedAt: null,
            },
          }),
        })
      );

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=expired-token" },
      });

      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);

      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
    });

    it("rejects sessions expiring at exact boundary (expires <= now)", async () => {
      const now = 1_700_000_000_000;
      vi.spyOn(Date, "now").mockReturnValue(now);

      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) => ({
            sessionToken: token,
            expires: new Date(now),
            user: {
              id: "11111111-1111-4111-8111-111111111111",
              role: "HOST",
              deletedAt: null,
            },
          }),
        })
      );

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=boundary-token" },
      });

      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("4. Unauthorized access — missing or malformed cookie/header returns 401", () => {
    it("returns 401 when Cookie header is missing", async () => {
      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: vi.fn(),
        })
      );

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me");
      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
    });

    it("returns 401 when Cookie header has malformed percent-encoding", async () => {
      const lookupSpy = vi.fn();
      setAuthProvider(new AuthJsAuthProvider({ findSessionByToken: lookupSpy }));

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=%E0%A4%A" },
      });

      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
      expect(lookupSpy).not.toHaveBeenCalled();
    });

    it("returns 401 when Authorization header is sent without a valid session cookie", async () => {
      const lookupSpy = vi.fn();
      setAuthProvider(new AuthJsAuthProvider({ findSessionByToken: lookupSpy }));

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { authorization: "Bearer forged-jwt-token" },
      });

      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
      expect(lookupSpy).not.toHaveBeenCalled();
    });

    it("returns 401 when cookie has empty session token value", async () => {
      const lookupSpy = vi.fn();
      setAuthProvider(new AuthJsAuthProvider({ findSessionByToken: lookupSpy }));

      const req = new NextRequest("http://localhost:3000/api/v1/auth/me", {
        headers: { cookie: "authjs.session-token=   ; other=123" },
      });

      const res = await authMeGet(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(401);
      expect(lookupSpy).not.toHaveBeenCalled();
    });
  });

  describe("5. Account linking — Account uniqueness & User.id mapping", () => {
    it("enforces @@unique([provider, providerAccountId]) and User.id foreign key in prisma/schema.prisma", () => {
      const schemaPath = resolve(process.cwd(), "prisma/schema.prisma");
      const schema = readFileSync(schemaPath, "utf8");

      expect(schema).toMatch(/model User \{[\s\S]*?id\s+String\s+@id\s+@default\(uuid\(\)\)/);
      expect(schema).toMatch(/model User \{[\s\S]*?role\s+UserRole\s+@default\(HOST\)/);
      expect(schema).toMatch(
        /model Account \{[\s\S]*?userId\s+String\s+@map\("user_id"\)[\s\S]*?@@unique\(\[provider,\s*providerAccountId\]\)/
      );
      expect(schema).toMatch(
        /model Account \{[\s\S]*?user\s+User\s+@relation\(fields:\s*\[userId\],\s*references:\s*\[id\],\s*onDelete:\s*Cascade\)/
      );
      expect(schema).toMatch(
        /model Session \{[\s\S]*?sessionToken\s+String\s+@unique\s+@map\("session_token"\)[\s\S]*?user\s+User\s+@relation\(fields:\s*\[userId\],\s*references:\s*\[id\],\s*onDelete:\s*Cascade\)/
      );
    });

    it("links OAuth account to User.id via PrismaAdapter and rejects duplicate (provider, providerAccountId)", async () => {
      process.env = { ...process.env, ...BASE_ENV };
      const config = buildAuthConfig();
      expect(config.adapter).toBeDefined();
      expect(config.session?.strategy).toBe("database");

      // Simulate adapter linkAccount + getUserByAccount against an in-memory unique store
      const accounts = new Map<string, { userId: string; provider: string; providerAccountId: string }>();
      const linkAccount = (input: { userId: string; provider: string; providerAccountId: string }) => {
        const key = `${input.provider}:${input.providerAccountId}`;
        if (accounts.has(key)) {
          throw new Error("Unique constraint failed on (provider, provider_account_id)");
        }
        accounts.set(key, input);
        return input;
      };

      const userId = "11111111-1111-4111-8111-111111111111";
      linkAccount({ userId, provider: "google", providerAccountId: "google-sub-001" });
      expect(accounts.get("google:google-sub-001")?.userId).toBe(userId);
      expect(() =>
        linkAccount({ userId: "other-user", provider: "google", providerAccountId: "google-sub-001" })
      ).toThrow(/Unique constraint/);
    });
  });

  describe("6. Cross-user access — ForbiddenError (403) on actor.userId !== targetUserId", () => {
    it("UserService.getUserById rejects host accessing another user's profile with ForbiddenError (403)", async () => {
      const hostA = createMockUserProfile({ id: "host-a", role: "host" });
      const hostB = createMockUserProfile({ id: "host-b", role: "host" });
      const repo = createInMemoryUserRepo([hostA, hostB]);
      const service = createUserService(repo);

      const actorA: AuthActor = { userId: "host-a", role: "host" };

      await expect(service.getUserById(actorA, "host-b")).rejects.toThrow(ForbiddenError);
      try {
        await service.getUserById(actorA, "host-b");
      } catch (err) {
        expect(err).toBeInstanceOf(ForbiddenError);
        expect((err as ForbiddenError).statusCode).toBe(403);
      }

      // Same-user access succeeds
      const ownProfile = await service.getUserById(actorA, "host-a");
      expect(ownProfile.id).toBe("host-a");
    });

    it("PrismaUserRepository.findById(actor, targetUserId) throws ForbiddenError (403) without querying DB", async () => {
      const findFirstSpy = vi.fn();
      const mockPrisma = {
        user: { findFirst: findFirstSpy },
      } as unknown as import("@prisma/client").PrismaClient;

      const repo = new PrismaUserRepository(mockPrisma);
      const actorA: AuthActor = { userId: "host-a", role: "host" };

      await expect(repo.findById(actorA, "host-b")).rejects.toThrow(ForbiddenError);
      expect(findFirstSpy).not.toHaveBeenCalled();
    });
  });

  describe("7. Secret isolation — AUTH_SECRET & AUTH_GOOGLE_SECRET never exposed", () => {
    it("envSchema keeps AUTH_SECRET and AUTH_GOOGLE_SECRET server-only (no NEXT_PUBLIC_ prefix)", () => {
      const shapeKeys = Object.keys(envSchema.shape);
      expect(shapeKeys).toContain("AUTH_SECRET");
      expect(shapeKeys).toContain("AUTH_GOOGLE_SECRET");
      expect(shapeKeys.some((k) => k.startsWith("NEXT_PUBLIC_AUTH"))).toBe(false);

      expect(() =>
        parseEnv({
          ...BASE_ENV,
          AUTH_SECRET: "too-short",
        })
      ).toThrow(/AUTH_SECRET/);
    });

    it("Auth.js route exports only GET/POST handlers and session callback strips secrets & OAuth tokens", async () => {
      expect(typeof nextAuthGet).toBe("function");
      expect(typeof nextAuthPost).toBe("function");

      process.env = { ...process.env, ...BASE_ENV };
      const config = buildAuthConfig();
      const sessionCallback = config.callbacks?.session;
      expect(sessionCallback).toBeDefined();

      const result = await sessionCallback!({
        session: {
          user: { id: "", role: "host", email: null, name: null, image: null },
          expires: new Date(Date.now() + 3600_000).toISOString(),
          sessionToken: "raw-session-token",
        } as never,
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          role: "HOST",
          email: "host@bakbak.ai",
          name: "Host",
          image: null,
          deletedAt: null,
        } as never,
        token: {
          access_token: "oauth-access-token",
          refresh_token: "oauth-refresh-token",
        } as never,
        newSession: undefined,
        trigger: "update",
      });

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(BASE_ENV.AUTH_SECRET);
      expect(serialized).not.toContain(BASE_ENV.AUTH_GOOGLE_SECRET);
      expect(serialized).not.toContain("oauth-access-token");
      expect(serialized).not.toContain("oauth-refresh-token");
    });

    it("GET /api/v1/auth/me never leaks AUTH_SECRET, AUTH_GOOGLE_SECRET, or session tokens", async () => {
      process.env = { ...process.env, ...BASE_ENV };
      const userId = "11111111-1111-4111-8111-111111111111";

      setAuthProvider(
        new AuthJsAuthProvider({
          findSessionByToken: async (token) => ({
            sessionToken: token,
            expires: new Date(Date.now() + 3600_000),
            user: { id: userId, role: "HOST", deletedAt: null },
          }),
        })
      );

      const { prismaUserRepository } = await import("@/modules/users");
      vi.spyOn(prismaUserRepository, "findById").mockResolvedValue(
        createMockUserProfile({ id: userId, email: "host@bakbak.ai", name: "Host" })
      );

      const res = await authMeGet(
        new NextRequest("http://localhost:3000/api/v1/auth/me", {
          headers: { cookie: "authjs.session-token=secret-session-token-123" },
        }),
        { params: Promise.resolve({}) }
      );

      const rawText = await res.text();
      expect(rawText).not.toContain(BASE_ENV.AUTH_SECRET);
      expect(rawText).not.toContain(BASE_ENV.AUTH_GOOGLE_SECRET);
      expect(rawText).not.toContain("secret-session-token-123");
    });

    it("logger redacts secret, token, cookie, and authorization fields", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      logger.warn("auth debug check", {
        secret: BASE_ENV.AUTH_SECRET,
        token: BASE_ENV.AUTH_GOOGLE_SECRET,
        cookie: "authjs.session-token=raw-token",
        authorization: "Bearer raw-token",
      });

      const logged = String(warnSpy.mock.calls[0]?.[0]);
      expect(logged).not.toContain(BASE_ENV.AUTH_SECRET);
      expect(logged).not.toContain(BASE_ENV.AUTH_GOOGLE_SECRET);
      expect(logged).not.toContain("raw-token");
    });
  });

  describe("8. Google OAuth provider & secure cookie configuration", () => {
    it("configures Google OAuth provider with server-only clientId and clientSecret", () => {
      process.env = { ...process.env, ...BASE_ENV };
      const config = buildAuthConfig();

      expect(config.providers).toHaveLength(1);
      const googleProvider = config.providers[0] as unknown as {
        id: string;
        options: { clientId: string; clientSecret: string };
      };
      expect(googleProvider.id).toBe("google");
      expect(googleProvider.options.clientId).toBe(BASE_ENV.AUTH_GOOGLE_ID);
      expect(googleProvider.options.clientSecret).toBe(BASE_ENV.AUTH_GOOGLE_SECRET);
    });

    it("sets httpOnly, sameSite=lax, path=/, maxAge, and environment-appropriate secure cookie attributes", () => {
      vi.spyOn(envModule, "getServerEnv").mockReturnValue(
        parseEnv({ ...BASE_ENV, NODE_ENV: "test" })
      );
      const testConfig = buildAuthConfig();
      expect(testConfig.useSecureCookies).toBe(false);
      expect(testConfig.session?.strategy).toBe("database");
      expect(testConfig.session?.maxAge).toBe(30 * 24 * 60 * 60);
      expect(testConfig.session?.updateAge).toBe(24 * 60 * 60);
      expect(testConfig.cookies?.sessionToken?.name).toBe("authjs.session-token");
      expect(testConfig.cookies?.sessionToken?.options).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: false,
        maxAge: 30 * 24 * 60 * 60,
      });

      vi.spyOn(envModule, "getServerEnv").mockReturnValue(
        parseEnv({ ...BASE_ENV, NODE_ENV: "production" })
      );
      const prodConfig = buildAuthConfig();
      expect(prodConfig.useSecureCookies).toBe(true);
      expect(prodConfig.cookies?.sessionToken?.name).toBe("__Secure-authjs.session-token");
      expect(prodConfig.cookies?.sessionToken?.options).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: true,
        maxAge: 30 * 24 * 60 * 60,
      });
    });

    it("disables secure cookie prefixes when AUTH_URL is plain http://localhost even in production NODE_ENV", async () => {
      const { buildAuthConfig } = await import("@/modules/auth/auth.config");
      const envModule = await import("@/config/env");

      vi.spyOn(envModule, "getServerEnv").mockReturnValue(
        parseEnv({
          ...BASE_ENV,
          NODE_ENV: "production",
          AUTH_URL: "http://localhost:3000",
        })
      );
      const localProdConfig = buildAuthConfig();
      expect(localProdConfig.useSecureCookies).toBe(false);
      expect(localProdConfig.cookies?.sessionToken?.name).toBe("authjs.session-token");
      expect(localProdConfig.cookies?.sessionToken?.options).toMatchObject({
        secure: false,
      });
      expect(localProdConfig.pages).toEqual({
        signIn: "/signin",
        error: "/signin",
      });
    });

    it("enforces same-email check when linking Google OAuth to an authenticated session", async () => {
      const { buildAuthConfig } = await import("@/modules/auth/auth.config");
      const envModule = await import("@/config/env");

      vi.spyOn(envModule, "getServerEnv").mockReturnValue(parseEnv({ ...BASE_ENV }));
      const config = buildAuthConfig();
      const signIn = config.callbacks?.signIn;
      expect(signIn).toBeDefined();

      expect(
        signIn!({
          user: { id: "u1", email: "bakbakai2026@gmail.com" },
          account: { provider: "google", type: "oidc", providerAccountId: "g1" },
          profile: { email: "BakBakAI2026@gmail.com" },
        })
      ).toBe(true);

      expect(
        signIn!({
          user: { id: "u1", email: "bakbakai2026@gmail.com" },
          account: { provider: "google", type: "oidc", providerAccountId: "g2" },
          profile: { email: "other@gmail.com" },
        })
      ).toBe(false);

      expect(
        signIn!({
          user: { id: "admin-1", email: "bakbakai2026@gmail.com", role: "ADMIN" },
          account: { provider: "google", type: "oidc", providerAccountId: "g3" },
          profile: { email: "bakbakai2026@gmail.com" },
        })
      ).toBe("/signin?error=InvalidCredentials");
    });
  });
});
