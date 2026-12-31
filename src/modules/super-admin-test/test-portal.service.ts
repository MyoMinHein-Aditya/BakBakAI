import { randomUUID } from "node:crypto";
import { getServerEnv, type ServerEnv } from "@/config/env";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { preloadCallContext } from "@/voice-bridge/runtime";
import type { SuperAdminActor } from "@/modules/organizations";
import { runCallPreflightValidation } from "@/modules/super-admin-test/preflight";
import { createTelephonyAdapter } from "@/modules/telephony/factory";
import type { TelephonyAdapter } from "@/modules/telephony/telephony.types";

const INDIA_MOBILE_REGEX = /^\+91[6-9]\d{9}$/;
const ACTIVE_CALL_STATUSES = ["QUEUED", "INITIATED", "RINGING", "ANSWERED"] as const;

let dispatchLock = false;
const recentSubmissionByKey = new Map<string, { testRunId: string; at: number }>();

export function normalizeIndiaPhoneE164(raw: string): string {
  const cleaned = raw.replace(/[\s\-().]/g, "");
  let normalized = cleaned;
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    normalized = `+91${cleaned}`;
  } else if (/^0[6-9]\d{9}$/.test(cleaned)) {
    normalized = `+91${cleaned.slice(1)}`;
  } else if (/^91[6-9]\d{9}$/.test(cleaned)) {
    normalized = `+${cleaned}`;
  }
  if (!INDIA_MOBILE_REGEX.test(normalized)) {
    throw new ValidationError("Enter a valid 10-digit Indian mobile number (+91XXXXXXXXXX).");
  }
  return normalized;
}

export function maskPhoneE164(phoneE164: string): string {
  return phoneE164.length >= 4 ? `***${phoneE164.slice(-4)}` : "***";
}

export function getSuperAdminTestPreflight(envOverride?: Partial<ServerEnv>) {
  const env = { ...getServerEnv(), ...envOverride };
  return runCallPreflightValidation(env, {
    languageCode: "hi-IN",
    outputFormat: "linear16",
    sampleRate: 16000,
    maxCallSeconds: 50,
  });
}

export async function dispatchSuperAdminTestCall(
  admin: SuperAdminActor,
  input: { phone: string; clientRequestId?: string; eventId?: string; guestName?: string },
  deps: { telephony?: TelephonyAdapter; skipTransaction?: boolean; envOverride?: Partial<ServerEnv> } = {}
) {
  const phoneE164 = normalizeIndiaPhoneE164(input.phone);
  const env = { ...getServerEnv(), ...deps.envOverride };
  const preflight = runCallPreflightValidation(env, {
    languageCode: "hi-IN",
    outputFormat: "linear16",
    sampleRate: 16000,
    maxCallSeconds: 50,
  });
  if (!preflight.ready) {
    await prisma.auditLog
      .create({
        data: {
          userId: admin.userId,
          actorId: admin.userId,
          action: "SUPER_ADMIN_TEST_CALL_PREFLIGHT_FAILED",
          entityType: "CallPreflight",
          entityId: "test-portal",
          metadata: {
            scenario: "BIRTHDAY_INVITATION",
            phoneMasked: maskPhoneE164(phoneE164),
            failures: preflight.failures,
            config: preflight.config,
          },
        },
      })
      .catch(() => undefined);
    throw new ValidationError(`Preflight validation failed: ${preflight.failures.join(" ")}`);
  }

  // Deduplicate rapid double-clicks with same clientRequestId
  if (input.clientRequestId) {
    const prev = recentSubmissionByKey.get(input.clientRequestId);
    if (prev && Date.now() - prev.at < 30_000) {
      throw new ConflictError(`Duplicate test-call submission ignored (testRunId: ${prev.testRunId}).`);
    }
  }

  if (dispatchLock) {
    throw new ConflictError("Another Super Admin test call dispatch is already in progress.");
  }
  dispatchLock = true;

  try {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const activeCall = await prisma.callAttempt.findFirst({
      where: {
        idempotencyKey: { startsWith: "test-portal:" },
        status: { in: [...ACTIVE_CALL_STATUSES] },
        startedAt: { gte: twoMinutesAgo },
      },
      select: { id: true, idempotencyKey: true, status: true },
    });
    if (activeCall) {
      throw new ConflictError(
        `Only one active test call is allowed at a time (current status: ${activeCall.status}).`
      );
    }

    const testRunId = randomUUID();
    const idempotencyKey = `test-portal:${testRunId}`;
    if (input.clientRequestId) {
      recentSubmissionByKey.set(input.clientRequestId, { testRunId, at: Date.now() });
    }

    // Use selected Super Admin test event when provided; otherwise fallback to isolated Birthday Invitation scenario
    let event = input.eventId
      ? await prisma.event.findFirst({
          where: {
            id: input.eventId,
            userId: admin.userId,
            deletedAt: null,
          },
          select: {
            id: true,
            title: true,
            eventType: true,
            languageCode: true,
            defaultVoiceProfile: {
              select: { id: true, speakerId: true, provider: true, languageCode: true },
            },
          },
        })
      : await prisma.event.findFirst({
          where: {
            userId: admin.userId,
            title: "Birthday Invitation",
            deletedAt: null,
          },
          select: {
            id: true,
            title: true,
            eventType: true,
            languageCode: true,
            defaultVoiceProfile: {
              select: { id: true, speakerId: true, provider: true, languageCode: true },
            },
          },
        });
    if (input.eventId && !event) {
      throw new NotFoundError("Test event not found.");
    }
    if (!event) {
      event = await prisma.event.create({
        data: {
          userId: admin.userId,
          title: "Birthday Invitation",
          eventType: "birthday",
          description: "Hardcoded Super Admin Test Portal Birthday Invitation scenario",
          venue: "BakBak Celebration Hall",
          startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          timezone: "Asia/Kolkata",
          languageCode: "hi-IN",
          status: "ACTIVE",
        },
        select: {
          id: true,
          title: true,
          eventType: true,
          languageCode: true,
          defaultVoiceProfile: {
            select: { id: true, speakerId: true, provider: true, languageCode: true },
          },
        },
      });
    }

    // Re-validate with the authoritative DB VoiceProfile if one is attached to the event.
    if (event.defaultVoiceProfile) {
      const profilePreflight = runCallPreflightValidation(env, {
        speakerId: event.defaultVoiceProfile.speakerId,
        languageCode: event.defaultVoiceProfile.languageCode || event.languageCode || "hi-IN",
        outputFormat: "linear16",
        sampleRate: 16000,
        maxCallSeconds: 50,
      });
      if (!profilePreflight.ready) {
        await prisma.auditLog
          .create({
            data: {
              userId: admin.userId,
              actorId: admin.userId,
              action: "SUPER_ADMIN_TEST_CALL_PREFLIGHT_FAILED",
              entityType: "VoiceProfile",
              entityId: event.defaultVoiceProfile.id,
              metadata: {
                scenario: "BIRTHDAY_INVITATION",
                phoneMasked: maskPhoneE164(phoneE164),
                failures: profilePreflight.failures,
                config: profilePreflight.config,
              },
            },
          })
          .catch(() => undefined);
        throw new ValidationError(`Preflight validation failed: ${profilePreflight.failures.join(" ")}`);
      }
    }

    let guest = await prisma.guest.findFirst({
      where: { eventId: event.id, phoneE164, deletedAt: null },
      select: { id: true, name: true },
    });
    const resolvedGuestName = input.guestName?.trim() || "Test Guest";
    if (!guest) {
      guest = await prisma.guest.create({
        data: {
          userId: admin.userId,
          eventId: event.id,
          name: resolvedGuestName,
          phoneE164,
          preferredLanguage: event.languageCode || "hi-IN",
          isEligible: true,
        },
        select: { id: true, name: true },
      });
    }

    const campaign = await prisma.campaign.create({
      data: {
        userId: admin.userId,
        eventId: event.id,
        voiceProfileId: event.defaultVoiceProfile?.id ?? null,
        name: `[TEST_PORTAL] ${event.title || "Birthday Invitation"} (${testRunId.slice(0, 8)})`,
        status: "ACTIVE",
        languageCode: event.defaultVoiceProfile?.languageCode ?? event.languageCode ?? "hi-IN",
        startedAt: new Date(),
      },
      select: { id: true },
    });

    const callJob = await prisma.callJob.create({
      data: {
        userId: admin.userId,
        campaignId: campaign.id,
        eventId: event.id,
        guestId: guest.id,
        status: "QUEUED",
        maxAttempts: 1,
        attemptCount: 1,
        idempotencyKey: `test-job:${testRunId}`,
      },
      select: { id: true },
    });

    const attempt = await prisma.callAttempt.create({
      data: {
        userId: admin.userId,
        callJobId: callJob.id,
        attemptNo: 1,
        idempotencyKey,
        provider: "exotel",
        status: "QUEUED",
        startedAt: new Date(),
      },
      select: { id: true },
    });

    const adapter =
      deps.telephony ??
      createTelephonyAdapter({
        ...getServerEnv(),
        MAX_CALL_SECONDS: 50,
      });
    const result = await adapter.initiateCall({
      callJobId: callJob.id,
      attemptNo: 1,
      idempotencyKey,
      toPhoneE164: phoneE164,
      guestName: guest.name || resolvedGuestName,
      scriptTemplate: null,
      languageCode: event.defaultVoiceProfile?.languageCode || event.languageCode || "hi-IN",
      mode: "LIVE_PROVIDER",
    });

    const postDispatchUpdates = [
      prisma.callAttempt.update({
        where: { id: attempt.id },
        data: {
          provider: result.provider,
          providerCallSid: result.providerCallSid,
          status: result.status,
          errorCode: result.errorCode ?? null,
          errorMessage: result.errorMessage ?? null,
          ...(result.status === "FAILED" ? { endedAt: new Date() } : {}),
        },
      }),
      prisma.callJob.update({
        where: { id: callJob.id },
        data: { status: result.status },
      }),
      prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          status: result.status === "FAILED" ? "COMPLETED" : "ACTIVE",
          ...(result.status === "FAILED" ? { completedAt: new Date() } : {}),
        },
      }),
      prisma.auditLog.create({
        data: {
          userId: admin.userId,
          actorId: admin.userId,
          action: "SUPER_ADMIN_TEST_CALL_DISPATCH",
          entityType: "CallAttempt",
          entityId: attempt.id,
          metadata: {
            testRunId,
            scenario: "BIRTHDAY_INVITATION",
            phoneMasked: maskPhoneE164(phoneE164),
            dispatchStatus: result.status,
            maxCallSeconds: 50,
          },
        },
      }),
    ];
    if (deps.skipTransaction) {
      await Promise.all(postDispatchUpdates);
    } else {
      await prisma.$transaction(postDispatchUpdates);

    if (result.status === "INITIATED") {
      void preloadCallContext(result.providerCallSid).catch(() => undefined);
    }
    }

    return {
      testRunId,
      scenario: "BIRTHDAY_INVITATION",
      phoneMasked: maskPhoneE164(phoneE164),
      callAttemptId: attempt.id,
      provider: result.provider,
      providerCallSid: result.providerCallSid,
      dispatchStatus: result.status,
      errorCode: result.errorCode ?? null,
      errorMessage: result.errorMessage ?? null,
      maxCallSeconds: 50,
    };
  } finally {
    dispatchLock = false;
  }
}

export async function getSuperAdminTestRunResult(testRunId: string) {
  const idempotencyKey = `test-portal:${testRunId.trim()}`;
  const attempt = await prisma.callAttempt.findUnique({
    where: { idempotencyKey },
    select: {
      id: true,
      provider: true,
      providerCallSid: true,
      status: true,
      durationSeconds: true,
      startedAt: true,
      answeredAt: true,
      endedAt: true,
      endReason: true,
      recordingKey: true,
      errorCode: true,
      errorMessage: true,
      callJob: {
        select: {
          guestId: true,
          guest: { select: { phoneE164: true } },
        },
      },
      transcript: {
        select: {
          rawText: true,
          detectedLanguage: true,
          extractedRsvpStatus: true,
          confidence: true,
        },
      },
    },
  });

  if (!attempt) {
    throw new NotFoundError(`Test run ${testRunId} not found`);
  }

  const [rsvp, latestWebhook] = await Promise.all([
    prisma.rsvp.findUnique({
      where: { guestId: attempt.callJob.guestId },
      select: {
        status: true,
        headcount: true,
        source: true,
        respondedAt: true,
        latestCallAttemptId: true,
      },
    }),
    attempt.providerCallSid
      ? prisma.webhookEvent.findFirst({
          where: { providerCallSid: attempt.providerCallSid },
          orderBy: { receivedAt: "desc" },
          select: {
            eventType: true,
            receivedAt: true,
            processedAt: true,
            processingError: true,
          },
        })
      : Promise.resolve(null),
  ]);

  const rawTranscript = attempt.transcript?.rawText ?? "";
  const lines = rawTranscript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sttTranscript = lines.filter((l) => l.startsWith("user:")).map((l) => l.replace(/^user:\s*/, ""));
  const aiResponses = lines
    .filter((l) => l.startsWith("assistant:"))
    .map((l) => l.replace(/^assistant:\s*/, ""));

  const mappedAttendance: "YES" | "NO" | "MAYBE" | "UNKNOWN" =
    rsvp?.status === "CONFIRMED"
      ? "YES"
      : rsvp?.status === "DECLINED"
        ? "NO"
        : rsvp?.status === "MAYBE"
          ? "MAYBE"
          : attempt.transcript?.extractedRsvpStatus === "CONFIRMED"
            ? "YES"
            : attempt.transcript?.extractedRsvpStatus === "DECLINED"
              ? "NO"
              : attempt.transcript?.extractedRsvpStatus === "MAYBE"
                ? "MAYBE"
                : "UNKNOWN";

  return {
    testRunId,
    scenario: "BIRTHDAY_INVITATION",
    phoneMasked: maskPhoneE164(attempt.callJob.guest.phoneE164),
    callAttemptId: attempt.id,
    provider: attempt.provider,
    providerCallSid: attempt.providerCallSid,
    providerCallStatus: attempt.status,
    durationSeconds: attempt.durationSeconds,
    startedAt: attempt.startedAt,
    answeredAt: attempt.answeredAt,
    endedAt: attempt.endedAt,
    endReason: attempt.endReason,
    sttTranscript,
    aiResponses,
    rawTranscript,
    latency: {
      llmLatencyMs: null,
      timeToFirstAudioMs: null,
    },
    rsvp: {
      attendanceStatus: mappedAttendance,
      attendeeCount:
        mappedAttendance === "YES"
          ? (rsvp?.headcount ?? null)
          : mappedAttendance === "NO"
            ? 0
            : null,
      persistenceStatus:
        rsvp && rsvp.latestCallAttemptId === attempt.id ? "RECORDED" : "NOT_RECORDED",
      source: rsvp?.source ?? null,
      confirmedAt: rsvp?.respondedAt ?? null,
    },
    recording: {
      available: Boolean(attempt.recordingKey),
      url: null,
    },
    webhook: latestWebhook
      ? {
          status: latestWebhook.processingError
            ? "ERROR"
            : latestWebhook.processedAt
              ? "PROCESSED"
              : "PENDING",
          eventType: latestWebhook.eventType,
          receivedAt: latestWebhook.receivedAt,
          processedAt: latestWebhook.processedAt,
          error: latestWebhook.processingError,
        }
      : {
          status: "NOT_RECEIVED",
          eventType: null,
          receivedAt: null,
          processedAt: null,
          error: null,
        },
    actionableError:
      attempt.errorCode || attempt.errorMessage
        ? `${attempt.errorCode ?? "ERROR"}: ${attempt.errorMessage ?? "Call failed"}`
        : null,
  };
}
