/**
 * Shared voice bridge logic. Used by two front doors:
 *   - src/app/api/voice/media/route.ts  (Vercel / `vc dev`)
 *   - src/voice-bridge/server.ts        (standalone Node process, local with a tunnel)
 * Per call: guest <-> Exotel <-> bridge <-> Sarvam STT / LLM / TTS
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import { getServerEnv, resolveSarvamLlmModel } from "@/config/env";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { hangupExotelCall } from "@/modules/telephony/exotel.adapter";
import { normalizeAudioToPcm16 } from "@/modules/voice/audio";
import { CallContextCache, sharedCallContextCache } from "@/modules/voice/context-cache";
import { sharedTtsAudioCache } from "@/modules/voice/tts-audio-cache";
import { chatStructuredStreamWithSarvam } from "@/modules/voice/sarvam";
import {
  getBrowserWebCallSession,
  updateBrowserWebCallSession,
  type WebCallTokenPayload,
} from "@/modules/voice/web-call-session";
import { hangupPlivoCall, verifyPlivoStreamToken } from "@/modules/telephony/plivo.adapter";
import { plivoStreamProtocol } from "@/modules/voice/plivo-protocol";
import { exotelStreamProtocol } from "@/modules/voice/stream-protocol";
import { buildCallRecordFromEventContext } from "@/voice-bridge/call-record-builder";
import { CallSession, type CallRecord } from "@/modules/voice/session";
import { createDefaultProviderRegistry, type AiProviderBundle } from "@/modules/voice/providers/registry";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import { createWebhooksService } from "@/modules/webhooks";

function requireEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Voice bridge is not configured: ${name} is not set`);
  return value;
}

export function getRuntime() {
  const env = getServerEnv();
  const providers: AiProviderBundle = createDefaultProviderRegistry().resolve(env);
  // Exotel is optional: a Plivo-only bridge runs without its credentials.
  const exotel =
    env.VOICE_PROVIDER === "plivo" && !env.EXOTEL_ACCOUNT_SID
      ? null
      : {
          accountSid: requireEnv("EXOTEL_ACCOUNT_SID", env.EXOTEL_ACCOUNT_SID),
          apiKey: requireEnv("EXOTEL_API_KEY", env.EXOTEL_API_KEY),
          apiToken: requireEnv("EXOTEL_API_TOKEN", env.EXOTEL_API_TOKEN),
          subdomain: env.EXOTEL_SUBDOMAIN,
        };
  return { env, providers, exotel };
}

let usageGuardSingleton: SarvamUsageGuard | null = null;
export function getUsageGuard(): SarvamUsageGuard {
  if (usageGuardSingleton) return usageGuardSingleton;
  const env = getServerEnv();
  usageGuardSingleton = new SarvamUsageGuard({
    maxSttSecondsPerCall: env.SARVAM_MAX_STT_SECONDS_PER_CALL,
    maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
    maxTtsCharsPerCall: env.SARVAM_MAX_TTS_CHARS_PER_CALL,
    maxTurnsPerCall: env.VOICE_MAX_TURNS_PER_CALL,
    maxConcurrentRequests: env.SARVAM_MAX_CONCURRENT_REQUESTS,
    estimatedBudgetPaise: env.SARVAM_ESTIMATED_BUDGET_PAISE,
    estSttPaisePerMin: env.SARVAM_EST_STT_PAISE_PER_MIN,
    estTtsPaisePer1kChars: env.SARVAM_EST_TTS_PAISE_PER_1K_CHARS,
  });
  return usageGuardSingleton;
}

const webhooks = createWebhooksService();

/* ------------------------------ health signals ------------------------------ */

export const health = {
  startedAt: Date.now(),
  activeCalls: 0,
  totalCalls: 0,
  rejectedCalls: 0,
  failedCalls: 0,
  maxDurationHits: 0,
  sweeperHangups: 0,
  timeToFirstAudioMs: [] as number[],
};

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? null;
}

/* ------------------------------ database access ------------------------------ */

export async function loadCallFromDb(callSid: string): Promise<{
  record: CallRecord;
  eventId: string;
  campaignId: string;
  organizationId: string | null;
  version: string;
} | null> {
  let attempt;
  try {
    attempt = await prisma.callAttempt.findFirst({
      where: { providerCallSid: callSid, provider: { in: ["exotel", "plivo"] } },
      select: {
        id: true,
        callJob: {
          select: {
            campaignId: true,
            guest: { select: { name: true, preferredLanguage: true } },
            campaign: {
              select: {
                updatedAt: true,
                scriptTemplate: true,
                languageCode: true,
                voiceProfile: { select: { speakerId: true, languageCode: true } },
              },
            },
            event: {
              select: {
                id: true,
                organizationId: true,
                updatedAt: true,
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
            },
          },
        },
      },
    });
  } catch (error) {
    logger.warn("Voice bridge failed to query CallAttempt", {
      callSid,
      errorName: error instanceof Error ? error.name : "Error",
    });
    return null;
  }
  if (!attempt) return null;
  const { guest, campaign, event } = attempt.callJob;
  const record = buildCallRecordFromEventContext({
    attemptId: attempt.id,
    guest,
    campaign,
    event,
  });
  const version = `${event.updatedAt.getTime()}:${campaign.updatedAt.getTime()}`;
  return {
    record,
    eventId: event.id,
    campaignId: attempt.callJob.campaignId,
    organizationId: event.organizationId ?? null,
    version,
  };
}

/**
 * Preloads a call's validated context into Redis before Exotel connects to the Voice Bridge.
 */
export async function preloadCallContext(
  callSid: string,
  cache: CallContextCache = sharedCallContextCache
): Promise<boolean> {
  const loaded = await loadCallFromDb(callSid);
  if (!loaded) return false;
  return cache.setCallContext({
    callSid,
    eventId: loaded.eventId,
    campaignId: loaded.campaignId,
    organizationId: loaded.organizationId,
    version: loaded.version,
    record: loaded.record,
  });
}

/**
 * Loads call context from Redis first (< 50ms), falling back to PostgreSQL only on cache miss.
 */
export async function loadCall(
  callSid: string,
  cache: CallContextCache = sharedCallContextCache
): Promise<CallRecord | null> {
  const start = Date.now();
  const cached = await cache.getCallContext(callSid);
  if (cached) {
    logger.info("Voice bridge context cache hit", {
      callSid,
      source: "redis_cache",
      retrievalMs: Date.now() - start,
    });
    return cached.record;
  }

  const loaded = await loadCallFromDb(callSid);
  if (!loaded) return null;
  void cache.setCallContext({
    callSid,
    eventId: loaded.eventId,
    campaignId: loaded.campaignId,
    organizationId: loaded.organizationId,
    version: loaded.version,
    record: loaded.record,
  });
  logger.info("Voice bridge context loaded from PostgreSQL fallback", {
    callSid,
    source: "postgres_fallback",
    retrievalMs: Date.now() - start,
  });
  return loaded.record;
}

/** Basic auth check. Exotel sends the API key and token as a Basic header on the handshake. */
export function isAuthorisedHeader(header: string | null | undefined): boolean {
  const env = getServerEnv();
  const apiKey = requireEnv("EXOTEL_API_KEY", env.EXOTEL_API_KEY);
  const apiToken = requireEnv("EXOTEL_API_TOKEN", env.EXOTEL_API_TOKEN);
  if (!header || !header.toLowerCase().startsWith("basic ")) return false;
  const expected = Buffer.from(`${apiKey}:${apiToken}`);
  const actual = Buffer.from(Buffer.from(header.slice(6), "base64").toString("utf8"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Constant-time check for a dedicated Voice Bridge stream token. */
export function isAuthorisedStreamToken(
  candidate: string | null | undefined,
  expectedToken: string | null | undefined
): boolean {
  if (!candidate || !expectedToken) return false;
  const expected = Buffer.from(expectedToken, "utf8");
  const actual = Buffer.from(candidate, "utf8");
  return expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type UpgradeAuthFailureReason =
  | "MISSING_CREDENTIALS"
  | "INVALID_BASIC_AUTH"
  | "STREAM_TOKEN_NOT_CONFIGURED"
  | "INVALID_STREAM_TOKEN"
  | "TOKEN_EXPIRED"
  | "TOKEN_REVOKED";

export interface UpgradeAuthResult {
  authorized: boolean;
  method?: "basic" | "query_token" | "path_token" | "header_token";
  reason?: UpgradeAuthFailureReason;
}

/**
 * Builds the canonical Exotel Voicebot WebSocket URL using `/media/t/:token?sample-rate=16000`.
 */
export function buildVoiceBridgeMediaUrl(
  baseMediaUrl: string,
  streamToken: string,
  sampleRate: 8000 | 16000 = 16000
): string {
  const cleanBase = baseMediaUrl.replace(/\/+$/, "");
  const cleanToken = streamToken.trim();
  if (!cleanToken) {
    throw new Error("VOICE_BRIDGE_STREAM_TOKEN is required to build the Voice Bridge media URL");
  }
  return `${cleanBase}/t/${encodeURIComponent(cleanToken)}?sample-rate=${sampleRate}`;
}

/**
 * Authorizes a Voice Bridge WebSocket upgrade and returns structured diagnostic metadata
 * without ever exposing secrets.
 */
export function authorizeUpgrade(input: {
  authorization?: string | null;
  requestUrl?: string | null;
  tokenHeader?: string | null;
}): UpgradeAuthResult {
  if (input.authorization) {
    if (isAuthorisedHeader(input.authorization)) {
      return { authorized: true, method: "basic" };
    }
    return { authorized: false, reason: "INVALID_BASIC_AUTH" };
  }

  const env = getServerEnv();
  const expectedToken = process.env.VOICE_BRIDGE_STREAM_TOKEN?.trim() || env.VOICE_BRIDGE_STREAM_TOKEN;
  if (!expectedToken) {
    return { authorized: false, reason: "STREAM_TOKEN_NOT_CONFIGURED" };
  }

  const expiresAtRaw = process.env.VOICE_BRIDGE_STREAM_TOKEN_EXPIRES_AT?.trim();
  if (expiresAtRaw) {
    const expiresMs = Date.parse(expiresAtRaw);
    if (Number.isFinite(expiresMs) && Date.now() > expiresMs) {
      return { authorized: false, reason: "TOKEN_EXPIRED" };
    }
  }

  let queryToken: string | null = null;
  let pathToken: string | null = null;
  if (input.requestUrl) {
    try {
      const parsed = new URL(input.requestUrl, "http://localhost");
      queryToken = parsed.searchParams.get("token");
      const pathMatch = parsed.pathname.match(/\/t\/([^/]+)\/?$/);
      if (pathMatch?.[1]) {
        pathToken = decodeURIComponent(pathMatch[1]);
      }
    } catch {
      queryToken = null;
      pathToken = null;
    }
  }

  const candidate = queryToken ?? pathToken ?? input.tokenHeader ?? null;
  if (!candidate) {
    return { authorized: false, reason: "MISSING_CREDENTIALS" };
  }

  const revokedRaw = process.env.VOICE_BRIDGE_REVOKED_STREAM_TOKENS ?? "";
  if (revokedRaw.trim()) {
    const revoked = revokedRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (revoked.some((r) => isAuthorisedStreamToken(candidate, r))) {
      return { authorized: false, reason: "TOKEN_REVOKED" };
    }
  }

  if (!isAuthorisedStreamToken(candidate, expectedToken)) {
    return { authorized: false, reason: "INVALID_STREAM_TOKEN" };
  }

  const method = queryToken ? "query_token" : pathToken ? "path_token" : "header_token";
  return { authorized: true, method };
}

/**
 * Boolean wrapper over `authorizeUpgrade` for existing callers.
 */
export function isAuthorisedUpgrade(input: {
  authorization?: string | null;
  requestUrl?: string | null;
  tokenHeader?: string | null;
}): boolean {
  return authorizeUpgrade(input).authorized;
}

/** What the front doors need from a WebSocket (works for `ws` and Vercel's upgradeWebSocket). */
export interface SocketLike {
  readonly OPEN: number;
  readyState: number;
  send(data: string): void;
  close(): void;
  on(event: "message", cb: (data: unknown, isBinary?: boolean) => void): unknown;
  on(event: "close", cb: () => void): unknown;
  on(event: "error", cb: () => void): unknown;
}

/** Calls the bridge talks on right now, counted from the database so it holds across instances. */
export async function countOpenCalls(): Promise<number> {
  return prisma.callAttempt.count({
    where: {
      provider: { in: ["exotel", "plivo"] },
      answeredAt: { not: null },
      endReason: null,
      deadlineAt: { gt: new Date() },
    },
  });
}

export type StreamProvider = "exotel" | "plivo";

/** Plivo credentials, read only when a Plivo call needs them so Exotel-only setups still start. */
function getPlivoCredentials(): { authId: string; authToken: string } {
  const env = getServerEnv();
  return {
    authId: requireEnv("PLIVO_AUTH_ID", env.PLIVO_AUTH_ID),
    authToken: requireEnv("PLIVO_AUTH_TOKEN", env.PLIVO_AUTH_TOKEN),
  };
}

/** Checks the signed stream URL that our Plivo answer XML produced. */
export function isAuthorisedPlivoStream(requestUuid: string | null, token: string | null): boolean {
  const env = getServerEnv();
  if (!env.PLIVO_AUTH_TOKEN || !requestUuid || !token) return false;
  return verifyPlivoStreamToken(env.PLIVO_AUTH_TOKEN, requestUuid, token);
}

export interface AttachOptions {
  provider?: StreamProvider;
  /** The stored providerCallSid for this call (Plivo: the RequestUUID from the signed stream URL). */
  providerCallKey?: string;
}

export function attachCall(ws: SocketLike, options: AttachOptions = {}): void {
  const provider = options.provider ?? "exotel";
  const { env, providers, exotel } = getRuntime();
  const usageGuard = getUsageGuard();
  const sessionId = randomUUID();
  const usageTracker = usageGuard.createCallSessionTracker(sessionId);
  health.activeCalls += 1;
  health.totalCalls += 1;
  const session = new CallSession({
    protocol: provider === "plivo" ? plivoStreamProtocol : exotelStreamProtocol,
    providerCallKey: options.providerCallKey,
    send: (text) => {
      if (ws.readyState === ws.OPEN) ws.send(text);
    },
    closeSocket: () => ws.close(),
    loadCall,
    markAnswered: async (attemptId, answeredAt, deadlineAt) => {
      await prisma.callAttempt.update({ where: { id: attemptId }, data: { answeredAt, deadlineAt } });
    },
    markEnded: async (attemptId, reason) => {
      if (reason === "MAX_DURATION_REACHED") health.maxDurationHits += 1;
      if (reason === "BRIDGE_ERROR" || reason === "UNSUPPORTED_AUDIO") health.failedCalls += 1;
      await prisma.callAttempt.update({ where: { id: attemptId }, data: { endReason: reason } });
    },
    finish: async ({ callSid, transcript, endReason, rsvp: capturedRsvp }) => {
      const rsvp = capturedRsvp ? { ...capturedRsvp, confidence: null } : null;
      await webhooks.recordBridgeOutcome({ providerCallSid: callSid, provider, transcript, rsvp, endReason });
    },
    hangup: async (callSid) => {
      if (provider === "plivo") {
        // callSid is the stream's CallUUID here, which is what Plivo's hangup needs.
        const result = await hangupPlivoCall(getPlivoCredentials(), callSid);
        if (!result.ok) logger.warn("Plivo hangup did not confirm", { error: result.error });
        return;
      }
      if (!exotel) return;
      const result = await hangupExotelCall(exotel, callSid);
      if (!result.ok) {
        logger.warn("Exotel hangup did not confirm", {
          callSid,
          errorCode: result.errorCode ?? null,
          diagnosticCategory: result.diagnosticCategory ?? null,
          httpStatus: result.httpStatus ?? null,
          subdomain: exotel.subdomain,
          fallbackUsed: "WEBSOCKET_CLOSE",
          error: result.error,
        });
      }
    },
    openStt: (rate, onEvent, options) =>
      providers.stt.openStream(
        { sampleRate: rate, languageCode: options?.languageCode, correlationId: sessionId },
        onEvent
      ),
    speak: (rate, text, onPcm, options) => {
      const releasePermit = usageGuard.acquireConcurrencyPermit();
      if (!releasePermit) {
        usageTracker.recordFailure("sarvam-tts", "ERROR");
        return {
          done: Promise.reject(new Error("Provider concurrency limit reached")),
          cancel: () => undefined,
        };
      }
      let handle: ReturnType<typeof providers.tts.synthesizeStream>;
      try {
        handle = providers.tts.synthesizeStream(
          {
            text,
            sampleRate: rate,
            languageCode: options?.languageCode,
            speaker: options?.speaker,
            correlationId: sessionId,
            requestId: options?.requestId,
            signal: options?.signal,
          },
          (chunk) => {
            const normalizedPcm = normalizeAudioToPcm16(
              chunk.audio,
              chunk.format,
              chunk.sampleRate,
              rate
            );
            onPcm(normalizedPcm, chunk.firstChunk);
          }
        );
      } catch (err) {
        releasePermit();
        throw err;
      }
      const done = handle.done.finally(() => releasePermit());
      return {
        done,
        cancel: (reason?: string) => {
          try {
            handle.cancel(reason);
          } finally {
            releasePermit();
          }
        },
      };
    },
    chat: async (messages, options) => {
      const res = await providers.llm.generateStructuredReply({
        messages,
        maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
        correlationId: sessionId,
        signal: options?.signal,
      });
      if (!session.isEnded) {
        usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
      }
      return res.reply.response_text;
    },
    chatStructured: async (messages, options) => {
      const res = await providers.llm.generateStructuredReply({
        messages,
        maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
        correlationId: sessionId,
        signal: options?.signal,
      });
      if (!session.isEnded) {
        usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
      }
      return res.reply;
    },
    chatStructuredStream: async (messages, options) => {
      const res = await chatStructuredStreamWithSarvam(
        {
          apiKey: requireEnv("SARVAM_API_KEY", env.SARVAM_API_KEY),
          baseUrl: env.SARVAM_BASE_URL,
          sttModel: env.SARVAM_STT_MODEL,
          ttsModel: env.SARVAM_TTS_MODEL,
          ttsSpeaker: env.SARVAM_DEFAULT_SPEAKER,
          llmModel: resolveSarvamLlmModel(env),
        },
        messages,
        {
          maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
          correlationId: sessionId,
          signal: options?.signal,
          onFirstToken: options?.onFirstToken,
          onSentence: options?.onSentence,
        }
      );
      if (!session.isEnded) {
        usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
      }
      return { ...res.reply, streamedSentences: res.streamedSentences };
    },
    usageTracker,
    maxCallSeconds: env.MAX_CALL_SECONDS,
    greetingDelayMs: env.VOICE_GREETING_DELAY_MS,
    // Never log guest speech or phone numbers: only ids and reasons.
    log: (message, fields) => logger.info(message, fields),
  });

  ws.on("message", (data, isBinary) => {
    if (isBinary) return; // Exotel sends JSON text frames
    void session.onMessage(String(data));
  });
  ws.on("close", () => {
    health.activeCalls = Math.max(0, health.activeCalls - 1);
    health.timeToFirstAudioMs.push(...session.metrics.timeToFirstAudioMs);
    if (health.timeToFirstAudioMs.length > 1000) health.timeToFirstAudioMs.splice(0, 500);
    void session.onSocketClosed();
  });
  ws.on("error", () => ws.close());
}

/**
 * BROWSER_WEB transport: connects a browser microphone/speaker WebSocket
 * to the exact same CallSession conversation engine, Prompt Registry, and Sarvam STT/LLM/TTS
 * WITHOUT touching Exotel, trial credits, or client billing.
 */
export function attachBrowserWebCall(
  ws: SocketLike,
  tokenPayload: WebCallTokenPayload,
  providersOverride?: AiProviderBundle
): void {
  const env = getServerEnv();
  const providers: AiProviderBundle =
    providersOverride ?? createDefaultProviderRegistry().resolve(env);
  const { sessionId } = tokenPayload;
  health.activeCalls += 1;
  health.totalCalls += 1;

  const usageGuard = getUsageGuard();
  const usageTracker = usageGuard.createCallSessionTracker(sessionId);

  const sendBrowserEvent = (payload: Record<string, unknown>) => {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      /* socket already closed */
    }
  };

  let webStartedAt = 0;
  const session = new CallSession({
    send: (rawExotelJson) => {
      try {
        const frame = JSON.parse(rawExotelJson) as {
          event?: string;
          media?: { payload?: string };
        };
        if (frame.event === "media" && frame.media?.payload) {
          sendBrowserEvent({
            type: "audio",
            pcm16Base64: frame.media.payload,
            sampleRate: 16000,
          });
        } else if (frame.event === "clear") {
          sendBrowserEvent({ type: "clear" });
        } else if (frame.event === "stop") {
          sendBrowserEvent({ type: "ended", reason: "SESSION_STOPPED" });
        }
      } catch {
        /* ignore malformed internal frame */
      }
    },
    closeSocket: () => ws.close(),
    loadCall: async () => {
      const webSess = await getBrowserWebCallSession(sessionId);
      if (webSess) {
        if (webSess.userId !== tokenPayload.userId || webSess.eventId !== tokenPayload.eventId) {
          return null;
        }
        return webSess.record;
      }
      // Cross-process fallback when Next.js and Voice Bridge run separately without Redis:
      // check versioned EventContext cache first, and run DB queries in parallel on cold cache.
      const cachedEvent = await sharedCallContextCache.getEventContext<
        Parameters<typeof buildCallRecordFromEventContext>[0]["event"] & { userId: string }
      >(tokenPayload.eventId);
      const guestPromise = tokenPayload.guestId
        ? prisma.guest.findFirst({
            where: { id: tokenPayload.guestId, eventId: tokenPayload.eventId, deletedAt: null },
            select: { name: true, preferredLanguage: true },
          })
        : Promise.resolve(null);
      const eventPromise = cachedEvent
        ? Promise.resolve(cachedEvent.data)
        : prisma.event.findFirst({
            where: { id: tokenPayload.eventId, deletedAt: null },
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
              updatedAt: true,
              defaultVoiceProfile: { select: { speakerId: true, languageCode: true, gender: true } },
              organization: { select: { name: true } },
              user: { select: { name: true } },
            },
          });
      const [event, guest] = await Promise.all([eventPromise, guestPromise]);
      if (!event) return null;
      if (!cachedEvent) {
        const eventVersion =
          "updatedAt" in event && event.updatedAt instanceof Date
            ? event.updatedAt.toISOString()
            : String(Date.now());
        await sharedCallContextCache.setEventContext(event.id, eventVersion, event);
      }
      if (event.userId !== tokenPayload.userId) {
        const caller = await prisma.user.findUnique({
          where: { id: tokenPayload.userId },
          select: { role: true },
        });
        if (caller?.role !== "ADMIN") return null;
      }
      return buildCallRecordFromEventContext({
        attemptId: sessionId,
        guest: guest ?? { name: "Test Guest", preferredLanguage: event.languageCode ?? "hi-IN" },
        event,
      });
    },
    markAnswered: async (_id, answeredAt) => {
      webStartedAt = answeredAt.getTime();
      await updateBrowserWebCallSession(sessionId, {
        status: "ACTIVE",
        startedAt: answeredAt.toISOString(),
      });
      sendBrowserEvent({ type: "state", status: "ACTIVE", phase: "IDENTITY_PLAYING" });
    },
    markEnded: async (_id, reason) => {
      const endedAt = new Date();
      const durationSeconds = webStartedAt
        ? Math.max(1, Math.round((endedAt.getTime() - webStartedAt) / 1000))
        : 0;
      await updateBrowserWebCallSession(sessionId, {
        status: "ENDED",
        endedAt: endedAt.toISOString(),
        durationSeconds,
        endReason: reason,
      });
      sendBrowserEvent({ type: "ended", reason, durationSeconds, usage: usageTracker.snapshot() });
    },
    // Web calls NEVER invoke Exotel hangup!
    hangup: async () => undefined,
    // Web calls NEVER write Exotel CallAttempt / TrialCreditTransaction / WalletTransaction!
    finish: async (outcome) => {
      const lines = (outcome.transcript ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const isUser = l.startsWith("user:");
          return {
            role: (isUser ? "user" : "assistant") as "user" | "assistant",
            text: l.replace(/^(user|assistant):\s*/, ""),
            at: new Date().toISOString(),
          };
        });
      await updateBrowserWebCallSession(sessionId, {
        transcript: lines,
        endReason: outcome.endReason,
      });
    },
    openStt: (rate, onEvent, opts) =>
      providers.stt.openStream(
        { sampleRate: rate, languageCode: opts?.languageCode, correlationId: sessionId },
        (ev) => {
          if (ev.type === "final" && ev.text.trim()) {
            sendBrowserEvent({ type: "transcript", role: "user", text: ev.text.trim() });
          } else if (ev.type === "error") {
            sendBrowserEvent({ type: "error", code: "SARVAM_STT_ERROR", message: ev.message });
          }
          onEvent(ev);
        }
      ),
    speak: (rate, text, onPcm, opts) => {
      sendBrowserEvent({ type: "transcript", role: "assistant", text });
      const cacheKeyInput = {
        text,
        languageCode: opts?.languageCode ?? "hi-IN",
        ttsModel: providers.tts.model,
        speaker: opts?.speaker ?? env.SARVAM_DEFAULT_SPEAKER,
        sampleRate: rate,
        format: "pcm_s16le" as const,
      };
      let cancelled = false;
      let innerHandle: ReturnType<typeof providers.tts.synthesizeStream> | null = null;
      let releasePermit: (() => void) | null = null;

      const done = (async () => {
        const cached = await sharedTtsAudioCache.get(cacheKeyInput);
        if (cancelled) return;
        if (cached && cached.pcm.length > 0) {
          onPcm(cached.pcm, true);
          sharedTtsAudioCache.recordSavedLatency(300);
          return;
        }
        releasePermit = usageGuard.acquireConcurrencyPermit();
        if (!releasePermit) {
          usageTracker.recordFailure("sarvam-tts", "ERROR");
          throw new Error("Provider concurrency limit reached");
        }
        const collectedChunks: Buffer[] = [];
        try {
          innerHandle = providers.tts.synthesizeStream(
            {
              text,
              sampleRate: rate,
              languageCode: opts?.languageCode,
              speaker: opts?.speaker,
              correlationId: sessionId,
              requestId: opts?.requestId,
              signal: opts?.signal,
            },
            (chunk) => {
              const normalizedPcm = normalizeAudioToPcm16(
                chunk.audio,
                chunk.format,
                chunk.sampleRate,
                rate
              );
              collectedChunks.push(normalizedPcm);
              onPcm(normalizedPcm, chunk.firstChunk);
            }
          );
          await innerHandle.done;
          if (!cancelled && collectedChunks.length > 0) {
            const fullPcm = Buffer.concat(collectedChunks);
            if (fullPcm.length > 0) {
              await sharedTtsAudioCache.set(cacheKeyInput, fullPcm);
            }
          }
        } finally {
          releasePermit?.();
          releasePermit = null;
        }
      })();

      return {
        done,
        cancel: (reason?: string) => {
          if (cancelled) return;
          cancelled = true;
          try {
            innerHandle?.cancel(reason);
          } finally {
            releasePermit?.();
            releasePermit = null;
          }
        },
      };
    },
    chat: async (messages, options) => {
      const res = await providers.llm.generateStructuredReply({
        messages,
        maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
        correlationId: sessionId,
        signal: options?.signal,
      });
      if (!session.isEnded) {
        usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
      }
      return res.reply.response_text;
    },
    chatStructured: async (messages, options) => {
      const res = await providers.llm.generateStructuredReply({
        messages,
        maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
        correlationId: sessionId,
        signal: options?.signal,
      });
      if (!session.isEnded) {
        usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
      }
      sendBrowserEvent({
        type: "diagnostics",
        llmUsage: res.usage,
        usageSnapshot: usageTracker.snapshot(),
      });
      return res.reply;
    },
    chatStructuredStream: providersOverride
      ? undefined
      : async (messages, options) => {
          const res = await chatStructuredStreamWithSarvam(
            {
              apiKey: requireEnv("SARVAM_API_KEY", env.SARVAM_API_KEY),
              baseUrl: env.SARVAM_BASE_URL,
              sttModel: env.SARVAM_STT_MODEL,
              ttsModel: env.SARVAM_TTS_MODEL,
              ttsSpeaker: env.SARVAM_DEFAULT_SPEAKER,
              llmModel: resolveSarvamLlmModel(env),
            },
            messages,
            {
              maxTtsCharsPerResponse: env.SARVAM_MAX_TTS_CHARS_PER_RESPONSE,
              correlationId: sessionId,
              signal: options?.signal,
              onFirstToken: options?.onFirstToken,
              onSentence: options?.onSentence,
            }
          );
          if (!session.isEnded) {
            usageTracker.recordLlmUsage("sarvam-llm", res.usage.promptTokens, res.usage.completionTokens);
          }
          sendBrowserEvent({
            type: "diagnostics",
            llmUsage: res.usage,
            usageSnapshot: usageTracker.snapshot(),
          });
          return { ...res.reply, streamedSentences: res.streamedSentences };
        },
    usageTracker,
    maxCallSeconds: env.WEB_CALL_MAX_DURATION_SECONDS,
    greetingDelayMs: env.VOICE_GREETING_DELAY_MS,
    keepAliveOnTtsError: true,
    onTtsError: (info) => {
      sendBrowserEvent({ type: "error", code: info.code, message: info.message });
    },
    log: (message, fields) => {
      logger.info(`[web-call] ${message}`, fields);
      if (fields && (fields.twoStagePhase || fields.state || fields.attendanceStatus)) {
        sendBrowserEvent({
          type: "state",
          twoStagePhase: fields.twoStagePhase,
          convState: fields.state,
          attendanceStatus: fields.attendanceStatus,
          attendeeCount: fields.attendeeCount,
        });
      }
    },
  });

  const streamSid = `web_stream_${sessionId}`;
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    try {
      const msg = JSON.parse(String(data)) as {
        type?: string;
        sampleRate?: number;
        pcm16Base64?: string;
        timestampMs?: number;
      };
      if (msg.type === "start") {
        void session.onMessage(
          JSON.stringify({
            event: "start",
            stream_sid: streamSid,
            start: {
              stream_sid: streamSid,
              call_sid: sessionId,
              media_format: { sample_rate: String(msg.sampleRate ?? 16000) },
            },
          })
        );
      } else if (msg.type === "audio" && msg.pcm16Base64) {
        void session.onMessage(
          JSON.stringify({
            event: "media",
            stream_sid: streamSid,
            media: { payload: msg.pcm16Base64 },
          })
        );
      } else if (msg.type === "playback_ack") {
        session.recordBrowserPlaybackAck(
          typeof msg.timestampMs === "number" ? msg.timestampMs : undefined
        );
        logger.debug("[web-call] Browser playback acknowledged", {
          sessionId,
        });
      } else if (msg.type === "stop") {
        void session.end("CALLER_ENDED");
      }
    } catch {
      /* ignore malformed browser frame */
    }
  });
  ws.on("close", () => {
    health.activeCalls = Math.max(0, health.activeCalls - 1);
    void session.onSocketClosed();
  });
  ws.on("error", () => ws.close());
}

const MAX_SWEEPER_RETRIES = 3;
const SWEEPER_BASE_BACKOFF_MS = 30_000;
const sweeperRetryState = new Map<string, { attempts: number; nextRetryAt: number }>();
let sweepInFlight = false;

export function resetSweeperStateForTests(): void {
  sweeperRetryState.clear();
  sweepInFlight = false;
}

/**
 * Safety net that survives restarts: any call past its stored deadline that is still open is
 * hung up through the Exotel API, with bounded retries, backoff, and deferred terminal state.
 * Never marks a call COMPLETED merely because hangup failed.
 */
export async function sweepOverdueCalls(deps?: {
  hangupFn?: typeof hangupExotelCall;
  now?: () => number;
}): Promise<number> {
  if (sweepInFlight) {
    return 0;
  }
  sweepInFlight = true;
  const nowFn = deps?.now ?? Date.now;
  const hangupFn = deps?.hangupFn ?? hangupExotelCall;

  try {
    const { exotel } = getRuntime();
    if (!exotel) return 0;
    const overdue = await prisma.callAttempt.findMany({
      where: {
        provider: "exotel",
        deadlineAt: { lt: new Date(nowFn() - 5_000) },
        endedAt: null,
        status: { in: ["INITIATED", "RINGING", "ANSWERED"] },
        providerCallSid: { not: null },
        OR: [{ endReason: null }, { endReason: { not: "HANGUP_FAILED_DEFERRED" } }],
      },
      select: { id: true, providerCallSid: true },
      take: 50,
    });

    let processed = 0;
    for (const attempt of overdue) {
      const state = sweeperRetryState.get(attempt.id);
      const currentNow = nowFn();
      if (state && currentNow < state.nextRetryAt) {
        continue;
      }

      const result = await hangupFn(exotel, attempt.providerCallSid as string);
      processed += 1;

      if (result.ok) {
        sweeperRetryState.delete(attempt.id);
        health.sweeperHangups += 1;
        await prisma.callAttempt.update({
          where: { id: attempt.id },
          data: { endReason: "MAX_DURATION_REACHED", endedAt: new Date(currentNow) },
        });
        logger.info("Sweeper hung up an overdue call", { attemptId: attempt.id, ok: true });
      } else {
        const attempts = (state?.attempts ?? 0) + 1;
        if (result.retryable === false || attempts >= MAX_SWEEPER_RETRIES) {
          sweeperRetryState.delete(attempt.id);
          await prisma.callAttempt.update({
            where: { id: attempt.id },
            data: { endReason: "HANGUP_FAILED_DEFERRED" },
          });
          logger.warn("Sweeper deferred overdue call", {
            attemptId: attempt.id,
            attempts,
            retryable: result.retryable ?? true,
            diagnosticCategory: result.diagnosticCategory ?? null,
            error: result.error ?? "hangup_failed",
          });
        } else {
          const backoffMs = SWEEPER_BASE_BACKOFF_MS * 2 ** (attempts - 1);
          sweeperRetryState.set(attempt.id, {
            attempts,
            nextRetryAt: currentNow + backoffMs,
          });
          await prisma.callAttempt.update({
            where: { id: attempt.id },
            data: { endReason: "MAX_DURATION_REACHED" },
          });
          logger.warn("Sweeper hangup failed; backing off", {
            attemptId: attempt.id,
            attempts,
            backoffMs,
            error: result.error ?? "hangup_failed",
          });
        }
      }
    }
    return processed;
  } catch (error) {
    logger.warn("Sweeper query/update failed safely", {
      error: error instanceof Error ? error.message : "unknown_db_error",
    });
    return 0;
  } finally {
    sweepInFlight = false;
  }
}
