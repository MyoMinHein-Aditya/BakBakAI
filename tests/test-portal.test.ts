import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as testCallGet, POST as testCallPost } from "@/app/api/v1/super-admin/test-call/route";
import { ConflictError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import {
  dispatchSuperAdminTestCall,
  getSuperAdminTestRunResult,
  normalizeIndiaPhoneE164,
} from "@/modules/super-admin-test/test-portal.service";

const VALID_TEST_ENV = {
  VOICE_PROVIDER: "exotel" as const,
  EXOTEL_TELEPHONY_ENABLED: true,
  EXOTEL_ACCOUNT_SID: "acc_test",
  EXOTEL_API_KEY: "key_test",
  EXOTEL_API_TOKEN: "tok_test",
  EXOTEL_CALLER_ID: "09513886363",
  EXOTEL_APP_ID: "1428912",
  SARVAM_API_KEY: "sk_test",
  TTS_PROVIDER: "sarvam",
  TTS_MODEL: "bulbul:v4-flash",
  SARVAM_TTS_MODEL: "bulbul:v4-flash",
  SARVAM_TTS_SPEAKER: "shubh_enhi_ads",
  SARVAM_ESTIMATED_BUDGET_PAISE: 8000,
};

describe("Temporary Super Admin Test Portal", () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
    process.env.AUTH_SECRET ??= "x".repeat(32);
    process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
  });

  afterEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
  });

  it("rejects non-admin and unauthenticated requests on /api/v1/super-admin/test-call", async () => {
    const unauthPost = await testCallPost(
      new NextRequest("http://localhost:3000/api/v1/super-admin/test-call", {
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(unauthPost.status).toBe(401);

    setAuthProvider({
      name: "test-auth",
      async authenticateRequest() {
        return { userId: "host-1", role: "host" };
      },
    });
    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "host-1",
      role: "HOST",
      email: "host@example.com",
    } as never);

    const forbiddenPost = await testCallPost(
      new NextRequest("http://localhost:3000/api/v1/super-admin/test-call", {
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(forbiddenPost.status).toBe(403);

    const forbiddenGet = await testCallGet(
      new NextRequest("http://localhost:3000/api/v1/super-admin/test-call?testRunId=run-1"),
      { params: Promise.resolve({}) }
    );
    expect(forbiddenGet.status).toBe(403);
  });

  it("validates and normalizes Indian mobile numbers", () => {
    expect(normalizeIndiaPhoneE164("9876543210")).toBe("+919876543210");
    expect(normalizeIndiaPhoneE164("098765 43210")).toBe("+919876543210");
    expect(normalizeIndiaPhoneE164("+91-9876543210")).toBe("+919876543210");
    expect(() => normalizeIndiaPhoneE164("12345")).toThrow(ValidationError);
    expect(() => normalizeIndiaPhoneE164("+14155552671")).toThrow(ValidationError);
  });

  it("enforces single active test call concurrency lock", async () => {
    vi.spyOn(prisma.callAttempt, "findFirst").mockResolvedValue({
      id: "att-active",
      idempotencyKey: "test-portal:existing",
      status: "RINGING",
    } as never);

    await expect(
      dispatchSuperAdminTestCall(
        { userId: "sa-1", role: "admin", platformRole: "SUPER_ADMIN", email: "bakbakai2026@gmail.com" },
        { phone: "9876543210" },
        { envOverride: VALID_TEST_ENV }
      )
    ).rejects.toThrow(ConflictError);
  });

  it("dispatches a single hardcoded Birthday Invitation test call with mocked Exotel and correlates results", async () => {
    vi.spyOn(prisma.callAttempt, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.event, "findFirst").mockResolvedValue({ id: "ev-bday" } as never);
    vi.spyOn(prisma.guest, "findFirst").mockResolvedValue({ id: "g-1" } as never);
    vi.spyOn(prisma.campaign, "create").mockResolvedValue({ id: "camp-1" } as never);
    vi.spyOn(prisma.callJob, "create").mockResolvedValue({ id: "job-1" } as never);
    vi.spyOn(prisma.callAttempt, "create").mockResolvedValue({ id: "att-1" } as never);
    vi.spyOn(prisma.callAttempt, "update").mockResolvedValue({ id: "att-1" } as never);
    vi.spyOn(prisma.callJob, "update").mockResolvedValue({ id: "job-1" } as never);
    vi.spyOn(prisma.campaign, "update").mockResolvedValue({ id: "camp-1" } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud-1" } as never);

    const mockInitiate = vi.fn(async () => ({
      provider: "exotel",
      providerCallSid: "MOCK_EXO_SID_1",
      status: "INITIATED" as const,
      durationSeconds: null,
    }));

    const dispatched = await dispatchSuperAdminTestCall(
      { userId: "sa-1", role: "admin", platformRole: "SUPER_ADMIN", email: "bakbakai2026@gmail.com" },
      { phone: "9876543210", clientRequestId: "req-unique-1" },
      { telephony: { provider: "exotel", mode: "LIVE_PROVIDER", initiateCall: mockInitiate }, skipTransaction: true, envOverride: VALID_TEST_ENV }
    );

    expect(mockInitiate).toHaveBeenCalledTimes(1);
    expect(dispatched.scenario).toBe("BIRTHDAY_INVITATION");
    expect(dispatched.maxCallSeconds).toBe(50);
    expect(dispatched.dispatchStatus).toBe("INITIATED");
    expect(dispatched.phoneMasked).toBe("***3210");

    // Duplicate clientRequestId rejected
    await expect(
      dispatchSuperAdminTestCall(
        { userId: "sa-1", role: "admin", platformRole: "SUPER_ADMIN", email: "bakbakai2026@gmail.com" },
        { phone: "9876543210", clientRequestId: "req-unique-1" },
        { envOverride: VALID_TEST_ENV }
      )
    ).rejects.toThrow(ConflictError);

    // Correlate test-run result without fabricating recording URLs
    vi.spyOn(prisma.callAttempt, "findUnique").mockResolvedValue({
      id: "att-1",
      provider: "exotel",
      providerCallSid: "MOCK_EXO_SID_1",
      status: "COMPLETED",
      durationSeconds: 32,
      startedAt: new Date(),
      answeredAt: new Date(),
      endedAt: new Date(),
      endReason: "HANGUP",
      errorCode: null,
      errorMessage: null,
      recordingKey: null,
      callJob: {
        guestId: "g-1",
        guest: { phoneE164: "+919876543210" },
      },
      transcript: {
        rawText: "assistant: Namaste!\nuser: Haan ji, main aaunga.",
        extractedRsvpStatus: "CONFIRMED",
      },
    } as never);
    vi.spyOn(prisma.rsvp, "findUnique").mockResolvedValue({
      status: "CONFIRMED",
      headcount: 2,
      source: "VOICE_AI",
      respondedAt: new Date(),
      latestCallAttemptId: "att-1",
    } as never);
    vi.spyOn(prisma.webhookEvent, "findFirst").mockResolvedValue({
      eventType: "terminal",
      receivedAt: new Date(),
      processedAt: new Date(),
      processingError: null,
    } as never);

    const res = await getSuperAdminTestRunResult(dispatched.testRunId);
    expect(res.rsvp.attendanceStatus).toBe("YES");
    expect(res.rsvp.attendeeCount).toBe(2);
    expect(res.rsvp.persistenceStatus).toBe("RECORDED");
    expect(res.recording.available).toBe(false);
    expect(res.recording.url).toBeNull();
    expect(res.webhook.status).toBe("PROCESSED");
  });

  it("blocks dispatch before any paid provider call when preflight detects priya + bulbul:v4-flash", async () => {
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud-fail" } as never);
    const mockInitiate = vi.fn();

    await expect(
      dispatchSuperAdminTestCall(
        { userId: "sa-1", role: "admin", platformRole: "SUPER_ADMIN", email: "bakbakai2026@gmail.com" },
        { phone: "9876543210" },
        {
          telephony: { provider: "exotel", mode: "LIVE_PROVIDER", initiateCall: mockInitiate },
          envOverride: {
            ...VALID_TEST_ENV,
            SARVAM_TTS_SPEAKER: "priya",
          },
        }
      )
    ).rejects.toThrow(/Preflight validation failed/i);

    expect(mockInitiate).not.toHaveBeenCalled();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "SUPER_ADMIN_TEST_CALL_PREFLIGHT_FAILED",
        }),
      })
    );
  });

  it("blocks Exotel dispatch if the Birthday Invitation event has a stale incompatible DB VoiceProfile (priya)", async () => {
    vi.spyOn(prisma.callAttempt, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.event, "findFirst").mockResolvedValue({
      id: "ev-bday",
      languageCode: "hi-IN",
      defaultVoiceProfile: {
        id: "vp-stale-priya",
        speakerId: "priya",
        provider: "sarvam",
        languageCode: "hi-IN",
      },
    } as never);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud-stale" } as never);
    const mockInitiate = vi.fn();

    await expect(
      dispatchSuperAdminTestCall(
        { userId: "sa-1", role: "admin", platformRole: "SUPER_ADMIN", email: "bakbakai2026@gmail.com" },
        { phone: "9876543210" },
        {
          telephony: { provider: "exotel", mode: "LIVE_PROVIDER", initiateCall: mockInitiate },
          envOverride: VALID_TEST_ENV,
        }
      )
    ).rejects.toThrow(/Preflight validation failed/i);

    expect(mockInitiate).not.toHaveBeenCalled();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "SUPER_ADMIN_TEST_CALL_PREFLIGHT_FAILED",
          entityId: "vp-stale-priya",
        }),
      })
    );
  });
});
