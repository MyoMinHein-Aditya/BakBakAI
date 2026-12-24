import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mockPrismaQueryRaw = vi.fn();
const mockSessionDeleteMany = vi.fn();
const mockPingRedis = vi.fn();

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => mockPrismaQueryRaw(...args),
    session: {
      findUnique: vi.fn(),
      deleteMany: (...args: unknown[]) => mockSessionDeleteMany(...args),
    },
  },
}));

vi.mock("@/infrastructure/cache/redis", () => ({
  pingRedis: (...args: unknown[]) => mockPingRedis(...args),
}));

import { POST as logoutPost } from "@/app/api/v1/auth/logout/route";
import { GET as healthGet } from "@/app/api/v1/health/route";
import { ok, withApiHandler } from "@/shared/api/api-response";
import {
  BadGatewayError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { getRequestContext } from "@/shared/logging/request-context";
import { parseJsonBody } from "@/shared/validation/validation";
import {
  requireAuth,
  resetAuthProvider,
  revokeSessionByToken,
  SESSION_COOKIE_NAMES,
  setAuthProvider,
  type AuthActor,
} from "@/modules/auth";
import {
  createUserService,
  type UserProfile,
  type UserRepository,
} from "@/modules/users";

describe("Phase 1 Auth & API Foundation", () => {
  beforeEach(() => {
    mockPrismaQueryRaw.mockResolvedValue([{ "?column?": 1 }]);
    mockSessionDeleteMany.mockResolvedValue({ count: 1 });
    mockPingRedis.mockResolvedValue({ ok: true, latencyMs: 1 });
  });

  afterEach(() => {
    resetAuthProvider();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    delete process.env.LOG_LEVEL;
  });

  describe("requireAuth", () => {
    it("throws UnauthorizedError when no auth provider is configured", async () => {
      const req = new Request("http://localhost:3000/api/v1/events");
      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);
    });

    it("throws UnauthorizedError when provider returns null", async () => {
      setAuthProvider({
        name: "mock-null",
        authenticateRequest: async () => null,
      });
      const req = new Request("http://localhost:3000/api/v1/events");
      await expect(requireAuth(req)).rejects.toThrow(UnauthorizedError);
    });

    it("returns AuthActor when provider verifies the request", async () => {
      const expectedActor: AuthActor = { userId: "user_123", role: "host" };
      setAuthProvider({
        name: "mock-valid",
        authenticateRequest: async () => expectedActor,
      });

      const req = new Request("http://localhost:3000/api/v1/events");
      const actor = await requireAuth(req);
      expect(actor).toEqual(expectedActor);
    });
  });

  describe("parseJsonBody", () => {
    it("parses valid JSON body without schema", async () => {
      const req = new Request("http://localhost:3000/api/v1/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hello: "world" }),
      });

      const parsed = await parseJsonBody(req);
      expect(parsed).toEqual({ hello: "world" });
    });

    it("parses and validates JSON body with Zod schema", async () => {
      const schema = z.object({ name: z.string().min(2) }).strict();
      const req = new Request("http://localhost:3000/api/v1/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Aarav" }),
      });

      const parsed = await parseJsonBody(req, schema);
      expect(parsed).toEqual({ name: "Aarav" });
    });

    it("throws ValidationError on malformed JSON", async () => {
      const req = new Request("http://localhost:3000/api/v1/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{invalid-json",
      });

      await expect(parseJsonBody(req)).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError when schema validation fails", async () => {
      const schema = z.object({ name: z.string().min(2) }).strict();
      const req = new Request("http://localhost:3000/api/v1/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "A" }),
      });

      await expect(parseJsonBody(req, schema)).rejects.toThrow(ValidationError);
    });
  });

  describe("withApiHandler & x-request-id propagation", () => {
    it("generates x-request-id when missing and sets correlationId in request context", async () => {
      let capturedCorrelationId: string | undefined;
      const handler = withApiHandler(async () => {
        capturedCorrelationId = getRequestContext()?.correlationId;
        return ok({ ping: "pong" });
      });

      const res = await handler(new NextRequest("http://localhost:3000/api/v1/ping"), {
        params: Promise.resolve({}),
      });
      const headerId = res.headers.get("x-request-id");

      expect(res.status).toBe(200);
      expect(headerId).toBeTruthy();
      expect(capturedCorrelationId).toBe(headerId);
    });

    it("propagates incoming x-request-id on success and error responses", async () => {
      const handler = withApiHandler(async () => {
        throw new BadGatewayError("Upstream Sarvam failure");
      });

      const res = await handler(
        new NextRequest("http://localhost:3000/api/v1/fail", {
          headers: { "x-request-id": "req-trace-999" },
        }),
        { params: Promise.resolve({}) }
      );

      expect(res.status).toBe(502);
      expect(res.headers.get("x-request-id")).toBe("req-trace-999");
      const body = (await res.json()) as { ok: boolean; error: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("BAD_GATEWAY");
    });
  });

  describe("GET /api/v1/health", () => {
    it("returns 200 ok payload with dependency checks and x-request-id when healthy", async () => {
      const res = await healthGet(new NextRequest("http://localhost:3000/api/v1/health"), {
        params: Promise.resolve({}),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBeTruthy();

      const body = (await res.json()) as {
        ok: boolean;
        data: {
          status: string;
          service: string;
          timestamp: string;
          checks: { postgres: string; redis: string };
        };
      };

      expect(body.ok).toBe(true);
      expect(body.data.status).toBe("ok");
      expect(body.data.service).toBe("bakbak-web");
      expect(body.data.checks).toEqual({ postgres: "ok", redis: "ok" });
      expect(Number.isNaN(Date.parse(body.data.timestamp))).toBe(false);
    });

    it("returns 503 degraded without leaking connection strings when PostgreSQL is down", async () => {
      mockPrismaQueryRaw.mockRejectedValueOnce(
        new Error("connect ECONNREFUSED postgres://user:secret@db.internal:5432/bakbak")
      );

      const res = await healthGet(new NextRequest("http://localhost:3000/api/v1/health"), {
        params: Promise.resolve({}),
      });
      expect(res.status).toBe(503);

      const rawText = await res.text();
      expect(rawText).not.toContain("secret");
      expect(rawText).not.toContain("postgres://");

      const body = JSON.parse(rawText) as {
        ok: boolean;
        data: {
          status: string;
          checks: { postgres: string; redis: string };
        };
      };
      expect(body.data.status).toBe("degraded");
      expect(body.data.checks).toEqual({ postgres: "error", redis: "ok" });
    });

    it("returns 503 degraded without leaking connection strings when Redis is down", async () => {
      mockPingRedis.mockResolvedValueOnce({
        ok: false,
        error: "connect ECONNREFUSED redis://:supersecret@redis.internal:6379",
      });

      const res = await healthGet(new NextRequest("http://localhost:3000/api/v1/health"), {
        params: Promise.resolve({}),
      });
      expect(res.status).toBe(503);

      const rawText = await res.text();
      expect(rawText).not.toContain("supersecret");
      expect(rawText).not.toContain("redis://");

      const body = JSON.parse(rawText) as {
        ok: boolean;
        data: {
          status: string;
          checks: { postgres: string; redis: string };
        };
      };
      expect(body.data.status).toBe("degraded");
      expect(body.data.checks).toEqual({ postgres: "ok", redis: "error" });
    });
  });

  describe("Session revocation & POST /api/v1/auth/logout", () => {
    it("revokeSessionByToken deletes matching Session row and skips blank tokens", async () => {
      expect(await revokeSessionByToken("   ")).toBe(false);
      expect(mockSessionDeleteMany).not.toHaveBeenCalled();

      mockSessionDeleteMany.mockResolvedValueOnce({ count: 1 });
      expect(await revokeSessionByToken("tok_abc123")).toBe(true);
      expect(mockSessionDeleteMany).toHaveBeenCalledWith({
        where: { sessionToken: "tok_abc123" },
      });

      mockSessionDeleteMany.mockResolvedValueOnce({ count: 0 });
      expect(await revokeSessionByToken("tok_missing")).toBe(false);
    });

    it("POST /api/v1/auth/logout revokes session in PostgreSQL and clears Auth.js cookies", async () => {
      const req = new NextRequest("http://localhost:3000/api/v1/auth/logout", {
        method: "POST",
        headers: {
          cookie: "authjs.session-token=sess_tok_987",
        },
      });

      const res = await logoutPost(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBeTruthy();

      expect(mockSessionDeleteMany).toHaveBeenCalledTimes(1);
      expect(mockSessionDeleteMany).toHaveBeenCalledWith({
        where: { sessionToken: "sess_tok_987" },
      });

      const body = (await res.json()) as { ok: boolean; data: { loggedOut: boolean } };
      expect(body).toEqual({ ok: true, data: { loggedOut: true } });

      const setCookieHeader = res.headers.get("set-cookie") ?? "";
      for (const cookieName of SESSION_COOKIE_NAMES) {
        expect(setCookieHeader).toContain(`${cookieName}=`);
      }
      expect(setCookieHeader).toContain("Max-Age=0");
    });

    it("POST /api/v1/auth/logout is idempotent when no session cookie is present", async () => {
      const req = new NextRequest("http://localhost:3000/api/v1/auth/logout", {
        method: "POST",
      });

      const res = await logoutPost(req, { params: Promise.resolve({}) });
      expect(res.status).toBe(200);
      expect(mockSessionDeleteMany).not.toHaveBeenCalled();

      const body = (await res.json()) as { ok: boolean; data: { loggedOut: boolean } };
      expect(body).toEqual({ ok: true, data: { loggedOut: true } });
    });
  });

  describe("Errors, Logger & UserService isolation", () => {
    it("exposes 502 and 503 status codes on upstream error classes", () => {
      expect(new BadGatewayError().statusCode).toBe(502);
      expect(new ServiceUnavailableError().statusCode).toBe(503);
    });

    it("redacts PII keys, guards circular refs, and respects LOG_LEVEL", () => {
      process.env.LOG_LEVEL = "warn";
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      logger.info("should be filtered out");
      expect(logSpy).not.toHaveBeenCalled();

      const circular: Record<string, unknown> = {
        guestName: "Priya",
        email: "priya@example.com",
        recordingUrl: "https://s3.example.com/rec.wav",
        cookie: "session=abc",
        ipAddress: "127.0.0.1",
        userAgent: "Vitest",
      };
      circular.self = circular;

      logger.warn("pii and circular test", circular);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      const logged = JSON.parse(String(warnSpy.mock.calls[0]?.[0])) as {
        context: Record<string, unknown>;
      };
      expect(logged.context.guestName).toBe("[REDACTED]");
      expect(logged.context.email).toBe("[REDACTED]");
      expect(logged.context.recordingUrl).toBe("[REDACTED]");
      expect(logged.context.cookie).toBe("[REDACTED]");
      expect(logged.context.ipAddress).toBe("[REDACTED]");
      expect(logged.context.userAgent).toBe("[REDACTED]");
      expect(logged.context.self).toBe("[Circular]");
    });

    it("scopes UserService operations strictly by actor.userId", async () => {
      const findById = vi.fn<UserRepository["findById"]>().mockResolvedValue({
        id: "user_1",
        name: "Host One",
        email: "host@example.com",
        phoneE164: "+919876543210",
        role: "host",
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      } satisfies UserProfile);

      const repo: UserRepository = {
        findById,
        create: vi.fn(),
        updateById: vi.fn(),
        softDeleteById: vi.fn(),
      };

      const service = createUserService(repo);
      const profile = await service.getProfile({ userId: "user_1", role: "host" });

      expect(findById).toHaveBeenCalledWith("user_1");
      expect(profile.id).toBe("user_1");
    });
  });
});
