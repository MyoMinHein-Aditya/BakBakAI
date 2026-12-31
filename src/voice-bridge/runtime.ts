/**
 * Shared voice bridge logic. Used by two front doors:
 *   - src/app/api/voice/media/route.ts  (Vercel / `vc dev`)
 *   - src/voice-bridge/server.ts        (standalone Node process, local with a tunnel)
 * Per call: guest <-> Exotel <-> bridge <-> Sarvam STT / LLM / TTS
 */
import { timingSafeEqual } from "node:crypto";
import { getServerEnv } from "@/config/env";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { hangupExotelCall } from "@/modules/telephony/exotel.adapter";
import { hangupPlivoCall, verifyPlivoStreamToken } from "@/modules/telephony/plivo.adapter";

import { buildOpeningLine, buildSystemPrompt } from "@/modules/voice/prompt";
import { plivoStreamProtocol } from "@/modules/voice/plivo-protocol";
import { CallSession, type CallRecord } from "@/modules/voice/session";
import { exotelStreamProtocol } from "@/modules/voice/stream-protocol";
import { chat, openSttStream, speak, type SarvamConfig } from "@/modules/voice/sarvam";
import { createWebhooksService } from "@/modules/webhooks";

/** The telephony provider a media stream belongs to. */
export type StreamProvider = "exotel" | "plivo";

function requireEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Voice bridge is not configured: ${name} is not set`);
  return value;
}

export function getRuntime() {
  const env = getServerEnv();
  const sarvam: SarvamConfig = {
    apiKey: env.SARVAM_API_KEY,
    baseUrl: env.SARVAM_BASE_URL,
    sttModel: env.SARVAM_STT_MODEL,
    ttsModel: env.SARVAM_TTS_MODEL,
    ttsSpeaker: requireEnv("SARVAM_TTS_SPEAKER", env.SARVAM_TTS_SPEAKER),
    llmModel: env.SARVAM_LLM_MODEL,
  };
  // Exotel is optional: a Plivo-only bridge runs without its credentials. Exotel paths check for it.
  const exotel =
    env.EXOTEL_ACCOUNT_SID && env.EXOTEL_API_KEY && env.EXOTEL_API_TOKEN
      ? {
          accountSid: env.EXOTEL_ACCOUNT_SID,
          apiKey: env.EXOTEL_API_KEY,
          apiToken: env.EXOTEL_API_TOKEN,
          subdomain: env.EXOTEL_SUBDOMAIN,
        }
      : null;
  return { env, sarvam, exotel };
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

function formatWhen(date: Date | null, timezone: string): { date: string; time: string } {
  if (!date) return { date: "", time: "" };
  try {
    return {
      date: new Intl.DateTimeFormat("hi-IN", { dateStyle: "full", timeZone: timezone }).format(date),
      time: new Intl.DateTimeFormat("hi-IN", { timeStyle: "short", timeZone: timezone }).format(date),
    };
  } catch {
    return { date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16) };
  }
}

export async function loadCall(
  callKey: string,
  provider: StreamProvider = "exotel"
): Promise<(CallRecord & { speakerId: string | null }) | null> {
  const attempt = await prisma.callAttempt.findFirst({
    where: { providerCallSid: callKey, provider },
    select: {
      id: true,
      callJob: {
        select: {
          guest: { select: { name: true } },
          campaign: { select: { scriptTemplate: true, voiceProfile: { select: { speakerId: true } } } },
          event: {
            select: {
              title: true,
              startsAt: true,
              venue: true,
              timezone: true,
              scriptTemplate: true,
              user: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  if (!attempt) return null;
  const { guest, campaign, event } = attempt.callJob;
  const when = formatWhen(event.startsAt, event.timezone);
  const input = {
    context: {
      guestName: guest.name,
      hostName: event.user.name,
      eventTitle: event.title,
      date: when.date,
      time: when.time,
      venue: event.venue,
    },
    userPrompt: campaign.scriptTemplate ?? event.scriptTemplate ?? null,
  };
  return {
    attemptId: attempt.id,
    systemPrompt: buildSystemPrompt(input),
    openingLine: buildOpeningLine(input),
    speakerId: campaign.voiceProfile?.speakerId ?? null,
  };
}

const EXTRACT_PROMPT = `Read this phone call between an assistant and a guest invited to an event.
Reply with JSON only: {"attending":"yes"|"no"|"maybe"|"callback"|"na","guest_count":number|null}
- "yes" only if the guest clearly said they will come. "no" only if they clearly declined.
- "maybe" if unsure, "callback" if they asked to be called later, "na" if there is no clear answer.
- guest_count is the total number of people coming, including the guest, or null if not said.
Never guess from a greeting or a short "okay".`;

async function extractRsvp(transcript: string, sarvam: SarvamConfig) {
  const text = await chat(
    sarvam,
    [
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: transcript },
    ],
    { maxTokens: 80, temperature: 0, json: true }
  );
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;
  const parsed = JSON.parse(match[0]) as { attending?: string; guest_count?: number | null };
  const map = { yes: "CONFIRMED", no: "DECLINED", maybe: "MAYBE", callback: "CALLBACK_REQUESTED", na: "UNCLEAR" } as const;
  const status = map[(parsed.attending ?? "na").toLowerCase() as keyof typeof map] ?? "UNCLEAR";
  const count = Number.isFinite(parsed.guest_count) ? Math.trunc(parsed.guest_count as number) : null;
  const headcount = count !== null && count >= 0 && count <= 50 ? count : null;
  return { status, headcount: status === "DECLINED" ? 0 : headcount, confidence: null };
}


/** Basic auth check. Exotel sends the API key and token as a Basic header on the handshake. */
export function isAuthorisedHeader(header: string | null | undefined): boolean {
  const { exotel } = getRuntime();
  if (!exotel || !header || !header.toLowerCase().startsWith("basic ")) return false;
  const expected = Buffer.from(`${exotel.apiKey}:${exotel.apiToken}`);
  const actual = Buffer.from(Buffer.from(header.slice(6), "base64").toString("utf8"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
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
  const { env, sarvam, exotel } = getRuntime();
  const provider = options.provider ?? "exotel";
  health.activeCalls += 1;
  health.totalCalls += 1;
  let speaker = sarvam.ttsSpeaker;
  const session = new CallSession({
    protocol: provider === "plivo" ? plivoStreamProtocol : exotelStreamProtocol,
    providerCallKey: options.providerCallKey,
    send: (text) => {
      if (ws.readyState === ws.OPEN) ws.send(text);
    },
    closeSocket: () => ws.close(),
    loadCall: async (key) => {
      const record = await loadCall(key, provider);
      // Profiles made by hand carry a "custom_" id that Sarvam does not know.
      if (record?.speakerId && !record.speakerId.startsWith("custom_")) speaker = record.speakerId;
      return record;
    },
    markAnswered: async (attemptId, answeredAt, deadlineAt) => {
      await prisma.callAttempt.update({ where: { id: attemptId }, data: { answeredAt, deadlineAt } });
    },
    markEnded: async (attemptId, reason) => {
      if (reason === "MAX_DURATION_REACHED") health.maxDurationHits += 1;
      if (reason === "BRIDGE_ERROR" || reason === "UNSUPPORTED_AUDIO") health.failedCalls += 1;
      await prisma.callAttempt.update({ where: { id: attemptId }, data: { endReason: reason } });
    },
    finish: async ({ callSid, transcript, endReason }) => {
      const rsvp = await extractRsvp(transcript, sarvam).catch(() => null);
      await webhooks.recordBridgeOutcome({ providerCallSid: callSid, provider, transcript, rsvp, endReason });
    },
    hangup: async (callId) => {
      // Plivo needs the CallUUID from the stream, which is the id passed here.
      const result =
        provider === "plivo"
          ? await hangupPlivoCall(getPlivoCredentials(), callId)
          : exotel
            ? await hangupExotelCall(exotel, callId)
            : { ok: false as const, error: "Exotel is not configured" };
      if (!result.ok) logger.warn(`${provider} hangup did not confirm`, { error: result.error });
    },
    openStt: (rate, onEvent) => openSttStream(sarvam, rate, onEvent),
    speak: (rate, text, onPcm) => speak({ ...sarvam, ttsSpeaker: speaker }, rate, text, onPcm),
    chat: (messages) => chat(sarvam, messages),
    maxCallSeconds: env.MAX_CALL_SECONDS,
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
 * Safety net that survives restarts: any call past its stored deadline that is still open is
 * hung up through the Exotel API, even if no WebSocket is connected any more.
 */
export async function sweepOverdueCalls(): Promise<number> {
  const { exotel } = getRuntime();
  if (!exotel) return 0;
  const overdue = await prisma.callAttempt.findMany({
    where: {
      provider: "exotel",
      deadlineAt: { lt: new Date(Date.now() - 5_000) },
      endedAt: null,
      status: { in: ["INITIATED", "RINGING", "ANSWERED"] },
      providerCallSid: { not: null },
    },
    select: { id: true, providerCallSid: true },
    take: 50,
  });
  for (const attempt of overdue) {
    const result = await hangupExotelCall(exotel, attempt.providerCallSid as string);
    health.sweeperHangups += 1;
    await prisma.callAttempt.update({
      where: { id: attempt.id },
      data: { endReason: "MAX_DURATION_REACHED", ...(result.ok ? { endedAt: new Date() } : {}) },
    });
    logger.warn("Sweeper hung up an overdue call", { attemptId: attempt.id, ok: result.ok });
  }
  return overdue.length;
}
