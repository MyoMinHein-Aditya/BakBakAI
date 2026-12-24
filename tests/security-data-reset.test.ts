import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cacheKeys } from "@/infrastructure/cache/cache";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import { POST as resetRoute } from "@/app/api/v1/data/reset/route";
import { GET as statusRoute } from "@/app/api/v1/data/status/route";

describe("Security Hardening & Data/Reset safeguards", () => {
  afterEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated access to /api/v1/data/status and /api/v1/data/reset", async () => {
    setAuthProvider({ name: "test", authenticateRequest: async () => null });

    const sRes = await statusRoute(
      new NextRequest("http://localhost:3000/api/v1/data/status"),
      { params: Promise.resolve({}) }
    );
    expect(sRes.status).toBe(401);

    const rRes = await resetRoute(
      new NextRequest("http://localhost:3000/api/v1/data/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "all_user_data", confirmation: "RESET", secondConfirmation: true }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(rRes.status).toBe(401);
  });

  it("rejects reset when confirmation text is not exactly RESET", async () => {
    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "user_a", role: "host" }),
    });

    const res = await resetRoute(
      new NextRequest("http://localhost:3000/api/v1/data/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "all_user_data", confirmation: "reset", secondConfirmation: true }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(400);
  });

  it("rejects all_user_data reset when secondConfirmation is missing", async () => {
    setAuthProvider({
      name: "test",
      authenticateRequest: async () => ({ userId: "user_a", role: "host" }),
    });

    const res = await resetRoute(
      new NextRequest("http://localhost:3000/api/v1/data/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: "all_user_data", confirmation: "RESET" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(400);
  });

  it("uses tenant-isolated cache key format", () => {
    expect(cacheKeys.userDashboard("u1")).toBe("bakbak:user:u1:dashboard");
    expect(cacheKeys.userEvents("u1")).toBe("bakbak:user:u1:events");
    expect(cacheKeys.eventSummary("e1")).toBe("bakbak:event:e1:summary");
  });
});
