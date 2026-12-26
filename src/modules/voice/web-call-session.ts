import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { getServerEnv, resolveSarvamLlmModel } from "@/config/env";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { getRedisConnection } from "@/lib/redis";
import type { AuthActor } from "@/modules/auth";
import type { CallRecord } from "@/modules/voice/session";
import { buildCallRecordFromEventContext } from "@/voice-bridge/call-record-builder";

export type WebCallExecutionMode = "BROWSER_WEB_TEST";
export type WebCallBillingCoverage = "NO_CLIENT_CHARGE";
export type WebCallTransportType = "BROWSER_WEB";

export interface BrowserWebCallSessionRecord {
  sessionId: string;
  userId: string;
  organizationId: string | null;
  eventId: string;
  guestId: string | null;
  transportType: WebCallTransportType;
  executionMode: WebCallExecutionMode;
  billingCoverage: WebCallBillingCoverage;
  status: "INITIALIZED" | "ACTIVE" | "ENDED" | "ERROR";
  promptId: string;
  promptVersion: string;
  sharedContractVersion: string;
  agentGender: "male" | "female";
  ttsSpeaker: string;
  eventType: string;
  createdAt: string;
  expiresAt: string;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  endReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  transcript: Array<{ role: "assistant" | "user"; text: string; at: string }>;
  record: CallRecord;
}

export interface WebCallTokenPayload {
  sessionId: string;
  userId: string;
  eventId: string;
  guestId?: string | null;
  executionMode: WebCallExecutionMode;
  exp: number;
}

const WEB_CALL_TTL_SECONDS = 600;
const WEB_CALL_REDIS_PREFIX = "bakbak:web-call:v1:";
const inMemorySessions = new Map<string, BrowserWebCallSessionRecord>();
const userRateBuckets = new Map<string, number[]>();

function getSigningSecret(): string {
  return (
    process.env.VOICE_BRIDGE_STREAM_TOKEN ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    "bakbak-local-web-call-signing-secret"
  );
}

export function signWebCallToken(payload: WebCallTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getSigningSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyWebCallToken(token: string | null | undefined): WebCallTokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = createHmac("sha256", getSigningSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as WebCallTokenPayload;
    if (!parsed.sessionId || !parsed.userId || !parsed.eventId || !parsed.exp) return null;
    if (parsed.executionMode !== "BROWSER_WEB_TEST") return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function saveSessionRecord(session: BrowserWebCallSessionRecord): Promise<void> {
  inMemorySessions.set(session.sessionId, session);
  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = getRedisConnection();
      await redis.set(
        `${WEB_CALL_REDIS_PREFIX}${session.sessionId}`,
        JSON.stringify(session),
        "EX",
        WEB_CALL_TTL_SECONDS
      );
    } catch {
      // Fall back to in-memory store when Redis is unavailable.
    }
  }
}

export async function getBrowserWebCallSession(
  sessionId: string
): Promise<BrowserWebCallSessionRecord | null> {
  const mem = inMemorySessions.get(sessionId);
  if (mem) return mem;
  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = getRedisConnection();
      const raw = await redis.get(`${WEB_CALL_REDIS_PREFIX}${sessionId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as BrowserWebCallSessionRecord;
        inMemorySessions.set(sessionId, parsed);
        return parsed;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function updateBrowserWebCallSession(
  sessionId: string,
  patch: Partial<BrowserWebCallSessionRecord>
): Promise<BrowserWebCallSessionRecord | null> {
  const existing = await getBrowserWebCallSession(sessionId);
  if (!existing) return null;
  const updated: BrowserWebCallSessionRecord = { ...existing, ...patch };
  await saveSessionRecord(updated);
  return updated;
}

export function clearInMemoryWebCallSessionsForTest(): void {
  inMemorySessions.clear();
  userRateBuckets.clear();
}

function checkRateLimit(userId: string): void {
  const now = Date.now();
  const recent = (userRateBuckets.get(userId) ?? []).filter((ts) => now - ts < 60_000);
  if (recent.length >= 10) {
    throw new AppError("TOO_MANY_REQUESTS", "Too many web call test sessions. Please wait a minute.", 429);
  }
  recent.push(now);
  userRateBuckets.set(userId, recent);
}

/**
 * Creates a strictly isolated BROWSER_WEB_TEST session.
 * Never initiates Exotel, never deducts trial credits or paid wallet balance.
 */
export async function createBrowserWebCallSession(
  actor: AuthActor,
  input: { eventId: string; guestId?: string | null; requestOrigin?: string | null }
): Promise<{
  sessionId: string;
  token: string;
  wsUrl: string;
  expiresAt: string;
  transportType: WebCallTransportType;
  executionMode: WebCallExecutionMode;
  billingCoverage: WebCallBillingCoverage;
  diagnostics: {
    eventType: string;
    agentGender: "male" | "female";
    ttsSpeaker: string;
    ttsModel: string;
    llmModel: string;
    promptId: string;
    promptVersion: string;
    sharedContractVersion: string;
    eventFacts: CallRecord["eventFacts"];
    promptAudit: CallRecord["promptAudit"];
  };
}> {
  checkRateLimit(actor.userId);

  const event = await prisma.event.findFirst({
    where: { id: input.eventId, deletedAt: null },
    select: {
      id: true,
      userId: true,
      organizationId: true,
      title: true,
      eventType: true,
      description: true,
      organizerName: true,
      startsAt: true,
      endsAt: true,
      venue: true,
      venueAddress: true,
      dressCode: true,
      eventTheme: true,
      additionalEventDetails: true,
      agentGender: true,
      timezone: true,
      scriptTemplate: true,
      languageCode: true,
      defaultVoiceProfile: { select: { speakerId: true, languageCode: true, gender: true } },
      organization: { select: { name: true } },
      user: { select: { name: true } },
    },
  });
  if (!event) {
    throw new NotFoundError("Event not found");
  }
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have access to this event");
  }

  let guest: { id: string; name: string | null; preferredLanguage: string | null } | null = null;
  if (input.guestId) {
    guest = await prisma.guest.findFirst({
      where: { id: input.guestId, eventId: event.id, deletedAt: null },
      select: { id: true, name: true, preferredLanguage: true },
    });
    if (!guest) {
      throw new NotFoundError("Guest not found for this event");
    }
  }

  const sessionId = `web_${randomUUID()}`;
  const record = buildCallRecordFromEventContext({
    attemptId: sessionId,
    guest: guest ?? { name: "Test Guest", preferredLanguage: event.languageCode ?? "hi-IN" },
    event,
  });

  const now = new Date();
  const expiresAtDate = new Date(now.getTime() + WEB_CALL_TTL_SECONDS * 1000);
  const expiresAt = expiresAtDate.toISOString();

  const sessionRecord: BrowserWebCallSessionRecord = {
    sessionId,
    userId: actor.userId,
    organizationId: event.organizationId ?? null,
    eventId: event.id,
    guestId: guest?.id ?? null,
    transportType: "BROWSER_WEB",
    executionMode: "BROWSER_WEB_TEST",
    billingCoverage: "NO_CLIENT_CHARGE",
    status: "INITIALIZED",
    promptId: record.promptId ?? "unknown",
    promptVersion: record.promptVersion ?? "v1",
    sharedContractVersion: record.sharedContractVersion ?? "1.0.0",
    agentGender: record.agentGender ?? "male",
    ttsSpeaker: record.ttsSpeaker ?? "shubh_enhi_ads",
    eventType: String(record.promptAudit?.category ?? event.eventType ?? "birthday_party"),
    createdAt: now.toISOString(),
    expiresAt,
    startedAt: null,
    endedAt: null,
    durationSeconds: null,
    endReason: null,
    errorCode: null,
    errorMessage: null,
    transcript: [],
    record,
  };
  await saveSessionRecord(sessionRecord);

  const token = signWebCallToken({
    sessionId,
    userId: actor.userId,
    eventId: event.id,
    guestId: guest?.id ?? null,
    executionMode: "BROWSER_WEB_TEST",
    exp: expiresAtDate.getTime(),
  });

  const env = getServerEnv();
  const baseWs = env.VOICE_BRIDGE_PUBLIC_URL?.trim()
    ? env.VOICE_BRIDGE_PUBLIC_URL.trim().replace(/^http/i, "ws").replace(/\/+$/, "")
    : `ws://127.0.0.1:${env.VOICE_BRIDGE_PORT}`;
  const wsUrl = `${baseWs}/web-call?token=${encodeURIComponent(token)}`;

  return {
    sessionId,
    token,
    wsUrl,
    expiresAt,
    transportType: "BROWSER_WEB",
    executionMode: "BROWSER_WEB_TEST",
    billingCoverage: "NO_CLIENT_CHARGE",
    diagnostics: {
      eventType: sessionRecord.eventType,
      agentGender: sessionRecord.agentGender,
      ttsSpeaker: sessionRecord.ttsSpeaker,
      ttsModel: record.ttsModel ?? env.SARVAM_TTS_MODEL,
      llmModel: record.llmModel ?? resolveSarvamLlmModel(env),
      promptId: sessionRecord.promptId,
      promptVersion: sessionRecord.promptVersion,
      sharedContractVersion: sessionRecord.sharedContractVersion,
      eventFacts: record.eventFacts,
      promptAudit: record.promptAudit,
    },
  };
}
