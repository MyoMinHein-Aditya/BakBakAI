import type { Prisma } from "@prisma/client";
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import type { AuthActor } from "@/modules/auth";
import { recordCallUsage } from "@/modules/billing/billing.service";
import { getInternalEventAgent } from "@/modules/event-agents";
import {
  createBolnaVoiceProvider,
  mapBolnaStatusToCallStatus,
} from "@/modules/voice-providers/bolna.adapter";
import { resolveVerifiedBolnaVoice } from "@/modules/voice-providers/bolna-catalog";
import { composeInvitationPromptWithStoredBase } from "@/modules/voice-providers/prompt-composer";
import { resolveVoiceProviderConfig } from "@/modules/voice-providers/provider-config";
import type { VoicePack } from "@/modules/voice-providers/voice-providers.types";
import type { CallStatus, RsvpStatus } from "@/shared/types/common";
import { buildIdempotencyKey } from "@/infrastructure/queue/queues";
import {
  enforceCallDurationLimit,
  recordCallAnsweredAndScheduleDeadline,
} from "@/modules/calls/call-duration.service";

const ACTIVE_CALL_STATUSES = new Set<CallStatus>([
  "QUEUED",
  "INITIATED",
  "RINGING",
  "ANSWERED",
]);

const TERMINAL_CALL_STATUSES = new Set<CallStatus>([
  "COMPLETED",
  "FAILED",
  "BUSY",
  "NO_ANSWER",
  "CANCELLED",
]);

/**
 * Normalizes a transcript / structured extraction result into a conservative RSVP status.
 * Never marks silence, uncertainty, or answered-only calls as CONFIRMED.
 */
export function extractRsvpFromTranscript(
  transcript?: string | null,
  extractedData?: Record<string, unknown> | null
): RsvpStatus | null {
  const rawStructured = extractedData?.rsvp ?? extractedData?.attending ?? extractedData?.status;
  if (typeof rawStructured === "string") {
    const s = rawStructured.trim().toLowerCase();
    if (["yes", "attending", "confirmed", "accepted", "coming", "true"].includes(s)) {
      return "CONFIRMED";
    }
    if (["no", "not_attending", "not attending", "declined", "cannot_attend", "false"].includes(s)) {
      return "DECLINED";
    }
    if (["callback", "call_back", "callback_requested", "call_later"].includes(s)) {
      return "CALLBACK_REQUESTED";
    }
    if (["maybe", "unsure", "tentative", "pending"].includes(s)) return "MAYBE";
  }

  if (!transcript || transcript.trim().length === 0) return null;

  const text = transcript.toLowerCase();
  const hasCallback =
    /\b(call back|callback|call me later|call later|busy right now|not a good time|not convenient)\b/.test(
      text
    ) || /(बाद में कॉल|दोबारा कॉल|व्यस्त हूँ|अभी समय नहीं|सुविधाजनक नहीं)/.test(text);
  const hasDecline =
    /\b(can't make it|cannot make it|won't be able|not coming|not attending|unable to attend|nahi aa|nahin aa|sorry.*no)\b/.test(
      text
    ) || /(नहीं आ|नही आ|आ नहीं पाऊँ|नहीं आ पाऊँ|नहीं आ सकती|नहीं आ सकता)/.test(text);
  const hasConfirm =
    /\b(i will come|i'll be there|yes i can|definitely coming|count me in|attending|haan aaunga|haan aaungi|zaroor aa)\b/.test(
      text
    ) || /(हाँ.*आ|आ रहा हूँ|आ रही हूँ|आ सकते हैं|ज़रूर आ|पक्का आ)/.test(text);
  const hasMaybe =
    /\b(later|let you know|confirm later|maybe|not sure|will tell you)\b/.test(text) ||
    /(बाद में बता|सोचकर बता|चेक करके बता|अभी पता नहीं|शायद)/.test(text);

  if (hasCallback && !hasConfirm && !hasDecline) return "CALLBACK_REQUESTED";
  if (hasDecline && !hasConfirm) return "DECLINED";
  if (hasConfirm && !hasDecline) return "CONFIRMED";
  if (hasMaybe && !hasConfirm && !hasDecline) return "MAYBE";
  return "UNCLEAR";
}

function isPermanentProviderError(message: string): boolean {
  return /trial account|verified phone number|invalid phone|unverified|not authorized/i.test(
    message
  );
}

/**
 * Ensures each Event has one reusable internal container Campaign for direct calls
 * so CallJobs satisfy existing FK constraints without touching the Prisma schema
 * or invoking Bolna's Batch/Campaign Launch API.
 */
async function getOrCreateDirectCallsCampaign(userId: string, eventId: string, eventTitle: string) {
  const existing = await prisma.campaign.findFirst({
    where: {
      userId,
      eventId,
      name: `${eventTitle} — Direct Calls`,
    },
    select: { id: true },
  });
  if (existing) return existing;

  return prisma.campaign.create({
    data: {
      userId,
      eventId,
      name: `${eventTitle} — Direct Calls`,
      status: "ACTIVE",
      startedAt: new Date(),
      maxAttempts: 1,
      metadata: { mode: "direct-individual" },
    },
    select: { id: true },
  });
}

export type CustomerRsvpResult = "ATTENDING" | "NOT_ATTENDING" | "PENDING" | "UNCLEAR";

export function mapRsvpToCustomerResult(status?: RsvpStatus | null): CustomerRsvpResult | null {
  if (!status) return null;
  if (status === "CONFIRMED") return "ATTENDING";
  if (status === "DECLINED") return "NOT_ATTENDING";
  if (status === "UNCLEAR") return "UNCLEAR";
  return "PENDING";
}

export interface DirectCallItemResult {
  guestId: string;
  guestName: string;
  phoneE164: string;
  callJobId: string | null;
  status: CallStatus | "NOT_CALLED";
  isTerminal: boolean;
  isProcessingTranscript: boolean;
  /** Derived final RSVP status ONLY for connected/completed calls. Never invented on failure. */
  rsvpStatus: CustomerRsvpResult | null;
  recordingUrl: string | null;
  errorMessage: string | null;
  isPermanentError: boolean;
}

export interface InitiateDirectCallResult {
  callJobId: string;
  guestId: string;
  guestName: string;
  status: CallStatus;
  duplicate: boolean;
  isPermanentError: boolean;
  errorMessage: string | null;
}

/**
 * Initiates a single individual outbound call via Bolna's direct `POST /call` API.
 * Strictly prevents duplicate calls for the same (event, guest) unless `forceRetry` is true.
 */
export async function initiateIndividualCall(
  actor: AuthActor,
  params: { eventId: string; guestId: string; forceRetry?: boolean }
): Promise<InitiateDirectCallResult> {
  const event = await prisma.event.findFirst({
    where: { id: params.eventId, deletedAt: null },
    select: {
      id: true,
      userId: true,
      title: true,
      eventType: true,
      hostName: true,
      description: true,
      scriptTemplate: true,
      languageCode: true,
      venue: true,
      venueAddress: true,
      startsAt: true,
      timezone: true,
      eventSpecificData: true,
    },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to call guests for this event");
  }

  const guest = await prisma.guest.findFirst({
    where: { id: params.guestId, eventId: event.id, deletedAt: null },
    select: {
      id: true,
      userId: true,
      name: true,
      phoneE164: true,
      preferredLanguage: true,
    },
  });
  if (!guest) throw new NotFoundError("Guest not found for this event");
  if (guest.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to call this guest");
  }

  // Duplicate prevention: return existing in-flight or completed call unless explicitly retried.
  const latestJob = await prisma.callJob.findFirst({
    where: { userId: event.userId, eventId: event.id, guestId: guest.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, lastErrorMessage: true },
  });

  if (latestJob) {
    const isActive = ACTIVE_CALL_STATUSES.has(latestJob.status);
    const isCompleted = latestJob.status === "COMPLETED";
    if (isActive || (isCompleted && !params.forceRetry)) {
      return {
        callJobId: latestJob.id,
        guestId: guest.id,
        guestName: guest.name || "Guest",
        status: latestJob.status,
        duplicate: true,
        isPermanentError: false,
        errorMessage: null,
      };
    }
    if (
      latestJob.status === "FAILED" &&
      latestJob.lastErrorMessage &&
      isPermanentProviderError(latestJob.lastErrorMessage) &&
      !params.forceRetry
    ) {
      return {
        callJobId: latestJob.id,
        guestId: guest.id,
        guestName: guest.name || "Guest",
        status: "FAILED",
        duplicate: true,
        isPermanentError: true,
        errorMessage: latestJob.lastErrorMessage,
      };
    }
  }

  const providerCfg = resolveVoiceProviderConfig();
  if (providerCfg.provider !== "bolna") {
    throw new ServiceUnavailableError(
      "Direct individual calling requires VOICE_PROVIDER=bolna."
    );
  }
  if (!providerCfg.telephonyEnabled) {
    throw new ServiceUnavailableError(
      "Outbound calling is disabled (set BOLNA_TELEPHONY_ENABLED=true)."
    );
  }

  const eventAgent = await getInternalEventAgent(event.id);
  if (!eventAgent || eventAgent.status !== "PROVISIONED" || !eventAgent.providerAgentId) {
    throw new ValidationError(
      "The invitation assistant for this event is not ready yet. Save your voice and try again."
    );
  }

  const campaign = await getOrCreateDirectCallsCampaign(event.userId, event.id, event.title);
  const idempotencyKey = buildIdempotencyKey("calljob", campaign.id, guest.id);

  const job = await prisma.callJob.upsert({
    where: { idempotencyKey },
    update: {},
    create: {
      userId: event.userId,
      eventId: event.id,
      campaignId: campaign.id,
      guestId: guest.id,
      idempotencyKey,
      status: "QUEUED",
      attemptCount: 0,
      maxAttempts: 3,
    },
    select: { id: true, attemptCount: true },
  });

  const attemptNo = job.attemptCount + 1;
  const attemptKey = buildIdempotencyKey("attempt", job.id, attemptNo);
  const attempt = await prisma.callAttempt.upsert({
    where: { idempotencyKey: attemptKey },
    update: {},
    create: {
      userId: event.userId,
      callJobId: job.id,
      attemptNo,
      idempotencyKey: attemptKey,
      provider: "bolna",
      status: "INITIATED",
      startedAt: new Date(),
    },
    select: { id: true },
  });

  const bolna = createBolnaVoiceProvider(providerCfg);
  const selectedVoicePack = (eventAgent.voicePack as VoicePack) || "ritu";
  let voiceLabel: string | null = null;
  let voiceCategory: string | null = null;
  try {
    const entry = resolveVerifiedBolnaVoice(
      selectedVoicePack,
      guest.preferredLanguage ?? eventAgent.languageCode ?? event.languageCode ?? "hi-IN"
    );
    voiceLabel = entry.label;
    voiceCategory = entry.category;
  } catch {
    voiceLabel = null;
    voiceCategory = null;
  }

  const composed = await composeInvitationPromptWithStoredBase({
    event: {
      eventType: event.eventType,
      eventTitle: event.title,
      hostName: event.hostName,
      eventDate: event.startsAt,
      timezone: event.timezone,
      venue: event.venue,
      venueAddress: event.venueAddress,
      description: event.description,
      customerScript: event.scriptTemplate,
      eventSpecificData:
        event.eventSpecificData &&
        typeof event.eventSpecificData === "object" &&
        !Array.isArray(event.eventSpecificData)
          ? (event.eventSpecificData as Record<string, unknown>)
          : null,
    },
    guest: { guestName: guest.name },
    voicePack: selectedVoicePack,
    voiceLabel,
    voiceCategory,
  });

  try {
    const callRes = await bolna.createCall({
      callJobId: job.id,
      attemptNo,
      idempotencyKey: attemptKey,
      eventId: event.id,
      guestId: guest.id,
      providerAgentId: eventAgent.providerAgentId,
      recipientPhoneE164: guest.phoneE164,
      guestName: composed.resolvedVariables.guestName || null,
      promptTemplate: composed.finalPrompt,
      variables: {
        guestName: composed.resolvedVariables.guestName,
        hostName: composed.resolvedVariables.hostName,
        eventName: composed.resolvedVariables.eventName,
        eventType: composed.resolvedVariables.eventType,
        eventDate: composed.resolvedVariables.eventDate,
        eventTime: composed.resolvedVariables.eventTime,
        venueName: composed.resolvedVariables.venueName,
        venueAddress: composed.resolvedVariables.venueAddress,
        venue: composed.resolvedVariables.venue,
        eventDescription: composed.resolvedVariables.eventDescription,
        agentGender: composed.resolvedVariables.agentGender,
      },
      voicePack: selectedVoicePack,
      languageCode: guest.preferredLanguage ?? eventAgent.languageCode ?? event.languageCode ?? "hi-IN",
    });

    await prisma.callAttempt.update({
      where: { id: attempt.id },
      data: {
        provider: "bolna",
        providerCallSid: callRes.providerCallId,
        status: callRes.status,
        globalPromptKey: composed.metadata.globalPromptKey,
        globalPromptVersion: composed.metadata.globalPromptVersion,
        eventPromptVersion: composed.metadata.eventPromptVersion,
        agentGender: composed.metadata.agentGender,
      },
    });
    await prisma.callJob.update({
      where: { id: job.id },
      data: {
        status: callRes.status,
        attemptCount: attemptNo,
        lastErrorCode: null,
        lastErrorMessage: null,
      },
    });

    logger.info("Direct Bolna call initiated", {
      eventId: event.id,
      guestId: guest.id,
      callJobId: job.id,
      status: callRes.status,
    });

    return {
      callJobId: job.id,
      guestId: guest.id,
      guestName: guest.name || "Guest",
      status: callRes.status,
      duplicate: false,
      isPermanentError: false,
      errorMessage: null,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Failed to initiate call";
    const permanent = isPermanentProviderError(errMsg);

    await prisma.callAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "FAILED",
        errorCode: permanent ? "PERMANENT_PROVIDER_REJECTION" : "BOLNA_DISPATCH_FAILED",
        errorMessage: errMsg,
        endedAt: new Date(),
      },
    });
    await prisma.callJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        attemptCount: attemptNo,
        lastErrorCode: permanent ? "PERMANENT_PROVIDER_REJECTION" : "BOLNA_DISPATCH_FAILED",
        lastErrorMessage: errMsg,
        completedAt: new Date(),
      },
    });

    logger.warn("Direct Bolna call rejected", {
      eventId: event.id,
      guestId: guest.id,
      callJobId: job.id,
      permanent,
      error: errMsg,
    });

    return {
      callJobId: job.id,
      guestId: guest.id,
      guestName: guest.name || "Guest",
      status: "FAILED",
      duplicate: false,
      isPermanentError: permanent,
      errorMessage: errMsg,
    };
  }
}

/**
 * Fetches execution result from Bolna `GET /executions/{execution_id}` and persists
 * status, duration, cost (in rawPayload), recordingUrl, transcript, and RSVP extraction.
 */
export async function syncCallExecution(
  actor: AuthActor,
  callJobId: string
): Promise<DirectCallItemResult> {
  const job = await prisma.callJob.findUnique({
    where: { id: callJobId },
    include: {
      guest: { select: { id: true, name: true, phoneE164: true } },
      attempts: {
        orderBy: { attemptNo: "desc" },
        take: 1,
        include: { transcript: true },
      },
    },
  });

  if (!job) throw new NotFoundError("Call record not found");
  if (job.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this call record");
  }

  const attempt = job.attempts[0];
  const executionId = attempt?.providerCallSid;

  // No Bolna execution yet — return current persisted DB state.
  if (!attempt || !executionId || attempt.provider !== "bolna") {
    const existingRsvp = await prisma.rsvp.findUnique({
      where: { guestId: job.guestId },
      select: { status: true },
    });
    return {
      guestId: job.guest.id,
      guestName: job.guest.name || "Guest",
      phoneE164: job.guest.phoneE164,
      callJobId: job.id,
      status: job.status,
      isTerminal: TERMINAL_CALL_STATUSES.has(job.status),
      isProcessingTranscript: false,
      rsvpStatus: job.status === "COMPLETED" ? mapRsvpToCustomerResult(existingRsvp?.status) : null,
      recordingUrl: attempt?.recordingKey ?? null,
      errorMessage: job.lastErrorMessage ?? attempt?.errorMessage ?? null,
      isPermanentError: Boolean(
        job.lastErrorMessage && isPermanentProviderError(job.lastErrorMessage)
      ),
    };
  }

  const providerCfg = resolveVoiceProviderConfig();
  if (providerCfg.provider !== "bolna") {
    throw new ServiceUnavailableError("Execution sync requires VOICE_PROVIDER=bolna.");
  }

  const res = await fetch(
    `${providerCfg.baseUrl}/executions/${encodeURIComponent(executionId)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${providerCfg.apiKey}` },
    }
  );

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !data) {
    throw new ServiceUnavailableError(`Could not fetch call result (HTTP ${res.status})`);
  }

  const rawStatus = typeof data.status === "string" ? data.status.trim().toLowerCase() : "failed";
  const mappedStatus = mapBolnaStatusToCallStatus(rawStatus);
  const transcriptText =
    typeof data.transcript === "string" && data.transcript.trim().length > 0
      ? data.transcript.trim()
      : null;

  const telephonyData =
    data.telephony_data && typeof data.telephony_data === "object"
      ? (data.telephony_data as Record<string, unknown>)
      : undefined;
  const recordingUrl =
    typeof telephonyData?.recording_url === "string" && telephonyData.recording_url.trim().length > 0
      ? telephonyData.recording_url.trim()
      : attempt.recordingKey ?? null;
  const toPositiveSeconds = (val: unknown): number | null => {
    const n = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  const durationSeconds =
    toPositiveSeconds(data.conversation_duration) ??
    toPositiveSeconds(telephonyData?.duration) ??
    attempt.durationSeconds;
  const errorMsg =
    typeof data.termination_reason === "string" && data.termination_reason.trim().length > 0
      ? data.termination_reason.trim()
      : typeof data.error_message === "string" && data.error_message.trim().length > 0
        ? data.error_message.trim()
        : null;

  // Do NOT treat `call-disconnected` as COMPLETED before Bolna finalizes transcript & duration.
  const isDisconnectedPendingTranscript =
    rawStatus === "call-disconnected" && (!transcriptText || !durationSeconds || durationSeconds <= 0);
  const effectiveStatus: CallStatus = isDisconnectedPendingTranscript ? "ANSWERED" : mappedStatus;
  const isTerminal = TERMINAL_CALL_STATUSES.has(effectiveStatus);

  await prisma.callAttempt.update({
    where: { id: attempt.id },
    data: {
      status: effectiveStatus,
      durationSeconds,
      recordingKey: recordingUrl,
      errorMessage: effectiveStatus === "FAILED" ? errorMsg : attempt.errorMessage,
      ...(isTerminal && !attempt.endedAt ? { endedAt: new Date() } : {}),
    },
  });

  await prisma.callJob.update({
    where: { id: job.id },
    data: {
      status: effectiveStatus,
      lastErrorMessage: effectiveStatus === "FAILED" ? errorMsg : job.lastErrorMessage,
      ...(isTerminal && !job.completedAt ? { completedAt: new Date() } : {}),
    },
  });

  // Server-side 60s call-duration enforcement on ANSWERED calls
  if (effectiveStatus === "ANSWERED") {
    await recordCallAnsweredAndScheduleDeadline({ callAttemptId: attempt.id });
    const deadlineCheck = await enforceCallDurationLimit(attempt.id);
    if (deadlineCheck.enforced) {
      return {
        guestId: job.guest.id,
        guestName: job.guest.name || "Guest",
        phoneE164: job.guest.phoneE164,
        callJobId: job.id,
        status: "COMPLETED",
        isTerminal: true,
        isProcessingTranscript: false,
        rsvpStatus: mapRsvpToCustomerResult("UNCLEAR"),
        recordingUrl,
        errorMessage: null,
        isPermanentError: false,
      };
    }
  }

  // Postpaid usage metering: record exactly once per completed billable execution.
  if (effectiveStatus === "COMPLETED" && durationSeconds && durationSeconds > 0 && executionId) {
    try {
      const rawCost =
        typeof data.total_cost === "number"
          ? Math.round(data.total_cost * 100)
          : null;
      await recordCallUsage({
        userId: job.userId,
        eventId: job.eventId,
        guestId: job.guestId,
        callJobId: job.id,
        callAttemptId: attempt.id,
        providerExecutionId: executionId,
        billableSeconds: durationSeconds,
        completedAt: attempt.endedAt ?? new Date(),
        providerCostPaise: rawCost,
      });
    } catch (err) {
      logger.warn("Postpaid usage metering skipped", {
        callJobId: job.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (transcriptText) {
    const extractedData =
      data.extracted_data && typeof data.extracted_data === "object"
        ? (data.extracted_data as Record<string, unknown>)
        : undefined;
    const extractedRsvp = extractRsvpFromTranscript(transcriptText, extractedData);

    await prisma.transcript.upsert({
      where: { callAttemptId: attempt.id },
      create: {
        userId: job.userId,
        callAttemptId: attempt.id,
        provider: "bolna",
        rawText: transcriptText,
        extractedRsvpStatus: extractedRsvp,
        rawPayload: data as Prisma.InputJsonValue,
      },
      update: {
        rawText: transcriptText,
        extractedRsvpStatus: extractedRsvp,
        rawPayload: data as Prisma.InputJsonValue,
      },
    });

    if (extractedRsvp) {
      // Data integrity: never overwrite an existing CONFIRMED or DECLINED RSVP with UNCLEAR.
      const existingRsvp = await prisma.rsvp.findUnique({
        where: { guestId: job.guestId },
        select: { status: true },
      });
      const isFinalExisting =
        existingRsvp?.status === "CONFIRMED" || existingRsvp?.status === "DECLINED";
      const shouldSkipOverwrite = isFinalExisting && extractedRsvp === "UNCLEAR";

      if (!shouldSkipOverwrite) {
        await prisma.rsvp.upsert({
          where: { guestId: job.guestId },
          create: {
            userId: job.userId,
            eventId: job.eventId,
            guestId: job.guestId,
            latestCallAttemptId: attempt.id,
            status: extractedRsvp,
            source: "AI_EXTRACTED",
            needsManualReview: extractedRsvp === "UNCLEAR",
            respondedAt: new Date(),
          },
          update: {
            latestCallAttemptId: attempt.id,
            status: extractedRsvp,
            source: "AI_EXTRACTED",
            needsManualReview: extractedRsvp === "UNCLEAR",
            respondedAt: new Date(),
          },
        });
      }
    }
  }

  const finalRsvpRecord = await prisma.rsvp.findUnique({
    where: { guestId: job.guestId },
    select: { status: true },
  });
  const finalRsvpStatus =
    effectiveStatus === "COMPLETED"
      ? mapRsvpToCustomerResult(finalRsvpRecord?.status ?? "UNCLEAR")
      : null;

  return {
    guestId: job.guest.id,
    guestName: job.guest.name || "Guest",
    phoneE164: job.guest.phoneE164,
    callJobId: job.id,
    status: effectiveStatus,
    isTerminal,
    isProcessingTranscript: isDisconnectedPendingTranscript,
    rsvpStatus: finalRsvpStatus,
    recordingUrl,
    errorMessage: effectiveStatus === "FAILED" ? errorMsg : null,
    isPermanentError: Boolean(errorMsg && isPermanentProviderError(errorMsg)),
  };
}

/**
 * Lists all guests for an event paired with their latest direct call status and
 * final RSVP result ONLY (transcripts stay stored in PostgreSQL and are never exposed).
 */
export async function listEventDirectResults(
  actor: AuthActor,
  eventId: string
): Promise<DirectCallItemResult[]> {
  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this event");
  }

  const guests = await prisma.guest.findMany({
    where: { eventId: event.id, userId: event.userId, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      phoneE164: true,
      rsvp: { select: { status: true } },
      callJobs: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          status: true,
          lastErrorMessage: true,
          attempts: {
            orderBy: { attemptNo: "desc" },
            take: 1,
            select: {
              recordingKey: true,
              errorMessage: true,
              transcript: { select: { id: true } },
            },
          },
        },
      },
    },
  });

  return guests.map((g) => {
    const job = g.callJobs[0];
    const attempt = job?.attempts[0];
    const status = job?.status ?? "NOT_CALLED";
    const errMsg = job?.lastErrorMessage ?? attempt?.errorMessage ?? null;
    const isConnectedDone = status === "COMPLETED";
    return {
      guestId: g.id,
      guestName: g.name || "Guest",
      phoneE164: g.phoneE164,
      callJobId: job?.id ?? null,
      status,
      isTerminal: status === "NOT_CALLED" ? false : TERMINAL_CALL_STATUSES.has(status),
      isProcessingTranscript:
        status === "ANSWERED" && !(attempt?.transcript?.id),
      rsvpStatus: isConnectedDone
        ? mapRsvpToCustomerResult(g.rsvp?.status ?? "UNCLEAR")
        : null,
      recordingUrl: attempt?.recordingKey ?? null,
      errorMessage: status === "FAILED" ? errMsg : null,
      isPermanentError: Boolean(errMsg && isPermanentProviderError(errMsg)),
    };
  });
}
