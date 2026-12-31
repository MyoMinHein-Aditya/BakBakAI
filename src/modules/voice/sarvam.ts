import WebSocket from "ws";
import { z } from "zod";
import { assertSupportedSarvamLlmModel, DEFAULT_SARVAM_LLM_MODEL } from "@/config/env";
import { logger } from "@/lib/logger";
import { stripWavHeader, type SampleRate } from "@/modules/voice/audio";
import type { StructuredVoiceReply } from "@/modules/voice/providers/contracts";

export interface SarvamConfig {
  apiKey: string;
  baseUrl: string; // https://api.sarvam.ai
  sttModel: string;
  ttsModel: string;
  ttsSpeaker: string;
  llmModel: string;
}

const wsBase = (baseUrl: string) => baseUrl.replace(/^http/, "ws").replace(/\/+$/, "");

/* ------------------------------ Speech to text ------------------------------ */

export type SttEvent =
  | { type: "speech_start" }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string; fatal: boolean }
  | { type: "closed" };

export interface SttStream {
  sendAudio(pcm: Buffer): void;
  close(): void;
}

/** Realtime Saaras stream (`/speech-to-text-realtime/ws`), Hindi, VAD endpointing. */
export function openSttStream(
  config: SarvamConfig,
  rate: SampleRate,
  onEvent: (event: SttEvent) => void,
  options?: { languageCode?: string; silenceDurationMs?: number }
): SttStream {
  const params = new URLSearchParams({
    language_code: options?.languageCode || "hi-IN",
    model: config.sttModel,
    stream_type: "fast",
    mode: "transcribe",
    endpointing: "vad",
    encoding: "linear16",
    sample_rate: String(rate),
    silence_duration_ms: String(options?.silenceDurationMs ?? 450),
  });
  const ws = new WebSocket(`${wsBase(config.baseUrl)}/speech-to-text-realtime/ws?${params}`, {
    headers: { "API-SUBSCRIPTION-KEY": config.apiKey },
  });
  const pending: Buffer[] = [];
  let open = false;

  ws.on("open", () => {
    open = true;
    for (const chunk of pending.splice(0)) ws.send(JSON.stringify({ event: "audio_input", audio: chunk.toString("base64") }));
  });
  ws.on("message", (data) => {
    let msg: { event?: string; text?: string; message?: string; is_fatal?: boolean };
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (msg.event === "vad.speech_start") onEvent({ type: "speech_start" });
    else if (msg.event === "transcript.partial" && msg.text) onEvent({ type: "partial", text: msg.text });
    else if (msg.event === "transcript.final" && msg.text) onEvent({ type: "final", text: msg.text });
    else if (msg.event === "error") onEvent({ type: "error", message: msg.message ?? "STT error", fatal: Boolean(msg.is_fatal) });
  });
  ws.on("unexpected-response", (_req, res) => {
    logger.warn("Sarvam STT WebSocket unexpected HTTP response", {
      statusCode: res.statusCode ?? null,
      model: config.sttModel,
    });
    onEvent({ type: "error", message: `STT HTTP ${res.statusCode ?? "error"}`, fatal: true });
  });
  ws.on("error", (err) => {
    logger.warn("Sarvam STT WebSocket error", {
      error: err instanceof Error ? err.message : "unknown",
      model: config.sttModel,
    });
    onEvent({ type: "error", message: err instanceof Error ? err.message : "STT connection error", fatal: true });
  });
  ws.on("close", () => onEvent({ type: "closed" }));

  return {
    sendAudio(pcm) {
      if (!open) {
        if (pending.length < 100) pending.push(pcm); // bounded: ~2 s of audio
        return;
      }
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event: "audio_input", audio: pcm.toString("base64") }));
      }
    },
    close() {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: "end" }));
        ws.close();
      } catch {
        /* already closed */
      }
    },
  };
}

/* ------------------------------ Text to speech ------------------------------ */

export interface TtsHandle {
  /** Resolves when all audio was delivered. Rejects on error. */
  done: Promise<void>;
  /** Stops now (barge-in or call end). Closes the socket, since TTS has no cancel message. */
  cancel(reason?: string): void;
}

/**
 * Speaks `text` with Bulbul over WebSocket, returning raw PCM chunks as they arrive.
 * One connection per turn, so cancelling is just closing it.
 */
export function speak(
  config: SarvamConfig,
  rate: SampleRate,
  text: string,
  onPcm: (pcm: Buffer, firstChunk: boolean) => void,
  options?: {
    speaker?: string;
    languageCode?: string;
    timeoutMs?: number;
    firstChunkTimeoutMs?: number;
    inactivityTimeoutMs?: number;
    maxStreamTimeoutMs?: number;
    requestId?: string;
    signal?: AbortSignal;
  }
): TtsHandle {
  const ttsRequestId = options?.requestId ?? `tts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const resolvedSpeaker = options?.speaker || config.ttsSpeaker || "shubh";
  const baseTimeoutMs = options?.timeoutMs ?? 15_000;
  const firstChunkTimeoutMs = options?.firstChunkTimeoutMs ?? Math.min(baseTimeoutMs, 10_000);
  const inactivityTimeoutMs = options?.inactivityTimeoutMs ?? Math.min(baseTimeoutMs, 8_000);
  const maxStreamTimeoutMs = options?.maxStreamTimeoutMs ?? Math.max(baseTimeoutMs, 45_000);

  if (options?.signal?.aborted) {
    logger.info("Sarvam TTS aborted before start", {
      ttsRequestId,
      model: config.ttsModel,
      speaker: resolvedSpeaker,
      cancellationReason: "CALL_ENDED",
    });
    return {
      done: Promise.resolve(),
      cancel: () => undefined,
    };
  }

  const ws = new WebSocket(
    `${wsBase(config.baseUrl)}/text-to-speech/ws?model=${encodeURIComponent(config.ttsModel)}&send_completion_event=true`,
    { headers: { "Api-Subscription-Key": config.apiKey } }
  );
  let first = true;
  let firstChunkReceived = false;
  let cancelled = false;
  let cancellationReason: string | null = null;
  let settled = false;
  let finalEventReceived = false;
  let decodedBytes = 0;
  let providerBase64Bytes = 0;
  let chunksReceived = 0;
  let lastChunkAt = 0;
  let finishResolveFn: () => void = () => undefined;

  const closeSocketSafely = () => {
    try {
      if (ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      } else if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CLOSING) {
        ws.close();
      }
    } catch {
      /* ignore */
    }
  };

  const done = new Promise<void>((resolve, reject) => {
    let firstChunkTimer: ReturnType<typeof setTimeout> | null = null;
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAllTimers = () => {
      if (firstChunkTimer) {
        clearTimeout(firstChunkTimer);
        firstChunkTimer = null;
      }
      if (inactivityTimer) {
        clearTimeout(inactivityTimer);
        inactivityTimer = null;
      }
      if (overallTimer) {
        clearTimeout(overallTimer);
        overallTimer = null;
      }
    };

    const cleanupSignal = () => {
      options?.signal?.removeEventListener("abort", onAbort);
    };

    const finishResolve = () => {
      if (settled) return;
      settled = true;
      clearAllTimers();
      cleanupSignal();
      resolve();
    };
    finishResolveFn = finishResolve;

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearAllTimers();
      cleanupSignal();
      reject(err);
    };

    const triggerTimeout = (reason: "FIRST_CHUNK_TIMEOUT" | "INACTIVITY_TIMEOUT" | "MAX_STREAM_TIMEOUT", ms: number, msg: string) => {
      if (settled || cancelled) return;
      cancellationReason = reason;
      logger.warn("Sarvam TTS timed out", {
        ttsRequestId,
        model: config.ttsModel,
        speaker: resolvedSpeaker,
        chunksReceived,
        providerBase64Bytes,
        decodedBytes,
        firstChunkReceived,
        lastChunkAgeMs: lastChunkAt > 0 ? Date.now() - lastChunkAt : null,
        finalEventReceived,
        timeoutMs: ms,
        cancellationReason,
      });
      closeSocketSafely();
      finishReject(new Error(msg));
    };

    const resetInactivityTimer = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        triggerTimeout(
          "INACTIVITY_TIMEOUT",
          inactivityTimeoutMs,
          `TTS stream stalled after ${inactivityTimeoutMs}ms of inactivity`
        );
      }, inactivityTimeoutMs);
    };

    firstChunkTimer = setTimeout(() => {
      if (!firstChunkReceived) {
        triggerTimeout(
          "FIRST_CHUNK_TIMEOUT",
          firstChunkTimeoutMs,
          `TTS timed out after ${firstChunkTimeoutMs}ms waiting for first audio chunk`
        );
      }
    }, firstChunkTimeoutMs);

    overallTimer = setTimeout(() => {
      triggerTimeout(
        "MAX_STREAM_TIMEOUT",
        maxStreamTimeoutMs,
        `TTS exceeded max stream duration of ${maxStreamTimeoutMs}ms`
      );
    }, maxStreamTimeoutMs);

    const onAbort = () => {
      if (cancelled) return;
      cancelled = true;
      cancellationReason = "CALL_ENDED";
      finishResolve();
      closeSocketSafely();
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });

    ws.on("open", () => {
      if (settled || cancelled) return;
      ws.send(
        JSON.stringify({
          type: "config",
          data: {
            language_code: options?.languageCode || "hi-IN",
            speaker: resolvedSpeaker,
            pace: 1.0,
            speech_sample_rate: rate,
            output_audio_codec: "linear16",
          },
        })
      );
      ws.send(JSON.stringify({ type: "text", data: { text } }));
      ws.send(JSON.stringify({ type: "flush" }));
      resetInactivityTimer();
    });
    ws.on("message", (data) => {
      if (cancelled || settled) return;
      let msg: { type?: string; data?: { audio?: string; event_type?: string; message?: string } };
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === "audio" && msg.data?.audio) {
        if (!firstChunkReceived) {
          firstChunkReceived = true;
          if (firstChunkTimer) {
            clearTimeout(firstChunkTimer);
            firstChunkTimer = null;
          }
        }
        resetInactivityTimer();
        chunksReceived += 1;
        providerBase64Bytes += msg.data.audio.length;
        lastChunkAt = Date.now();
        const pcm = stripWavHeader(Buffer.from(msg.data.audio, "base64"));
        decodedBytes += pcm.length;
        onPcm(pcm, first);
        first = false;
      } else if (msg.type === "event" && msg.data?.event_type === "final") {
        finalEventReceived = true;
        logger.info("Sarvam TTS provider stream completed", {
          ttsRequestId,
          model: config.ttsModel,
          speaker: resolvedSpeaker,
          success: true,
          chunksReceived,
          providerBase64Bytes,
          decodedBytes,
          audioDurationMs: Math.round((decodedBytes / (rate * 2)) * 1000),
          finalEventReceived: true,
        });
        finishResolve();
        closeSocketSafely();
      } else if (msg.type === "error") {
        cancellationReason = "PROVIDER_ERROR";
        finishReject(new Error(`TTS error: ${msg.data?.message ?? "unknown"}`));
        closeSocketSafely();
      }
    });
    ws.on("unexpected-response", (_req, res) => {
      logger.warn("Sarvam TTS WebSocket unexpected HTTP response", {
        ttsRequestId,
        statusCode: res.statusCode ?? null,
        model: config.ttsModel,
        speaker: resolvedSpeaker,
      });
      if (cancelled) finishResolve();
      else finishReject(new Error(`TTS HTTP ${res.statusCode ?? "error"}`));
    });
    ws.on("error", (err) => {
      logger.warn("Sarvam TTS WebSocket error", {
        ttsRequestId,
        error: err instanceof Error ? err.message : "unknown",
        model: config.ttsModel,
        speaker: resolvedSpeaker,
      });
      if (cancelled) finishResolve();
      else finishReject(new Error(err instanceof Error ? err.message : "TTS connection error"));
    });
    ws.on("close", () => {
      if (cancelled || finalEventReceived || decodedBytes > 0) {
        finishResolve();
      } else {
        finishReject(new Error("TTS stream closed without receiving audio"));
      }
    });
  });

  return {
    done,
    cancel(reason = "CANCELLED") {
      if (cancelled || settled) return;
      cancelled = true;
      cancellationReason = reason;
      logger.info("Sarvam TTS cancelled", {
        ttsRequestId,
        model: config.ttsModel,
        speaker: resolvedSpeaker,
        decodedBytes,
        cancellationReason,
      });
      finishResolveFn();
      closeSocketSafely();
    },
  };
}

/* ----------------------------------- LLM ----------------------------------- */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export function sanitizeProviderError(raw: string): string {
  return raw
    .replace(/sk_[A-Za-z0-9_-]+/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(api-subscription-key["':=\s]+)[^\s"',}]+/gi, "$1[REDACTED]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

/** Sarvam chat completion (`/v1/chat/completions`). Not streamed in this version. */
export async function chat(
  config: SarvamConfig,
  messages: ChatMessage[],
  options: {
    maxTokens?: number;
    temperature?: number;
    json?: boolean;
    correlationId?: string;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
  } = {}
): Promise<string> {
  if (options.signal?.aborted) {
    throw new SarvamLlmError(499, "Sarvam chat aborted before request");
  }
  const model = assertSupportedSarvamLlmModel(
    config.llmModel || DEFAULT_SARVAM_LLM_MODEL,
    "SarvamConfig.llmModel"
  );
  logger.info("Sarvam LLM request started", {
    provider: "sarvam",
    model,
    correlationId: options.correlationId ?? null,
    mode: "chat",
  });
  const timeoutSignal = AbortSignal.timeout(12_000);
  const combinedSignal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
  const response = await (options.fetchFn ?? fetch)(`${config.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-subscription-key": config.apiKey,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: options.temperature ?? 0.6,
      max_tokens: options.maxTokens ?? 160,
      stream: false,
      ...(model === "sarvam-105b" ? { reasoning_effort: null } : {}),
      ...(options.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: combinedSignal,
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const sanitizedError = sanitizeProviderError(errText);
    logger.warn("Sarvam LLM returned non-OK response", {
      provider: "sarvam",
      model,
      correlationId: options.correlationId ?? null,
      httpStatus: response.status,
      retryable: response.status === 429 || response.status >= 500,
      sanitizedError,
    });
    throw new SarvamLlmError(response.status, `Sarvam chat HTTP ${response.status}${sanitizedError ? `: ${sanitizedError}` : ""}`);
  }
  const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new SarvamLlmError(502, "Sarvam chat returned no text");
  return text;
}

export class SarvamLlmError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SarvamLlmError";
    this.status = status;
    this.retryable = status === 429 || status >= 500;
  }
}

const SARVAM_VOICE_INTENTS = [
  "GREETING",
  "RSVP_ACCEPT",
  "RSVP_DECLINE",
  "RSVP_MAYBE",
  "EVENT_QUESTION",
  "UNKNOWN",
  "GOODBYE",
] as const;

export const sarvamStructuredReplySchema = z.object({
  response_text: z.string().trim().min(1).max(400),
  intent: z.enum(SARVAM_VOICE_INTENTS).default("UNKNOWN"),
  attendance_status: z.enum(["YES", "NO", "UNKNOWN"]).default("UNKNOWN"),
  attendee_count: z.number().int().min(0).max(50).nullable().default(null),
  requires_clarification: z.boolean().default(false),
  should_end_call: z.boolean().default(false),
});

function sanitizeAndCompactSarvamMessages(messages: ChatMessage[], maxRecent = 16): ChatMessage[] {
  const validRoles = new Set(["system", "user", "assistant"]);
  const clean = messages
    .filter((m) => m && validRoles.has(m.role) && typeof m.content === "string" && m.content.trim().length > 0)
    .map((m) => ({ role: m.role, content: m.content.trim() }));
  if (clean.length <= maxRecent + 1) return clean;
  const sys = clean.find((m) => m.role === "system");
  const rest = clean.filter((m) => m.role !== "system").slice(-maxRecent);
  return sys ? [sys, ...rest] : rest;
}

export function parseSarvamReplyContent(rawContent: string): StructuredVoiceReply {
  // Strip <think>...</think> reasoning blocks and markdown code fences if present.
  const stripped = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  if (!stripped) {
    throw new SarvamLlmError(502, "Sarvam LLM returned empty content");
  }

  let candidateJson: unknown = null;
  try {
    candidateJson = JSON.parse(stripped);
  } catch {
    const startIdx = stripped.indexOf("{");
    const endIdx = stripped.lastIndexOf("}");
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        candidateJson = JSON.parse(stripped.slice(startIdx, endIdx + 1));
      } catch {
        candidateJson = null;
      }
    }
  }

  if (candidateJson && typeof candidateJson === "object") {
    const obj = candidateJson as Record<string, unknown>;
    // Support Universal Event Invitation Agent camelCase JSON schema
    if (typeof obj.responseText === "string" && obj.responseText.trim().length > 0) {
      const attRaw = String(obj.attendanceStatus ?? "UNKNOWN").toUpperCase();
      const mappedAttendance: "YES" | "NO" | "UNKNOWN" =
        attRaw === "COMING" ? "YES" : attRaw === "NOT_COMING" ? "NO" : "UNKNOWN";
      const universalAtt: "COMING" | "NOT_COMING" | "MAYBE" | "UNKNOWN" =
        attRaw === "COMING" || attRaw === "NOT_COMING" || attRaw === "MAYBE"
          ? (attRaw as "COMING" | "NOT_COMING" | "MAYBE")
          : "UNKNOWN";
      const intentRaw = String(obj.intent ?? "UNKNOWN").toUpperCase();
      const mappedIntent = (
        attRaw === "MAYBE"
          ? "RSVP_MAYBE"
          : (SARVAM_VOICE_INTENTS as readonly string[]).includes(intentRaw)
            ? intentRaw
            : "UNKNOWN"
      ) as (typeof SARVAM_VOICE_INTENTS)[number];
      const count =
        typeof obj.guestCount === "number" && Number.isFinite(obj.guestCount) && obj.guestCount >= 0
          ? Math.min(50, Math.trunc(obj.guestCount))
          : null;
      return {
        response_text: obj.responseText.trim().slice(0, 400),
        intent: mappedIntent,
        attendance_status: mappedAttendance,
        attendee_count: mappedAttendance === "NO" ? 0 : count,
        requires_clarification: universalAtt === "MAYBE" || mappedIntent === "UNKNOWN",
        should_end_call: Boolean(obj.shouldHangup),
        next_conversation_state:
          typeof obj.nextConversationState === "string"
            ? (obj.nextConversationState as
                | "WAITING_FOR_GREETING"
                | "INTRODUCTION"
                | "EVENT_INVITATION"
                | "EVENT_DETAILS"
                | "ATTENDANCE_QUESTION"
                | "GUEST_COUNT_QUESTION"
                | "CLOSING"
                | "COMPLETED")
            : undefined,
        universal_attendance_status: universalAtt,
      };
    }

    const validated = sarvamStructuredReplySchema.safeParse(candidateJson);
    if (validated.success) {
      return validated.data;
    }
    if (typeof obj.response_text === "string" && obj.response_text.trim().length > 0) {
      return {
        response_text: obj.response_text.trim().slice(0, 400),
        intent: "UNKNOWN" as const,
        attendance_status: "UNKNOWN" as const,
        attendee_count: null,
        requires_clarification: false,
        should_end_call: false,
      };
    }
  }

  // If Sarvam responded with clean spoken Hindi/English text instead of JSON, speak it instead of failing.
  if (!stripped.startsWith("{")) {
    return {
      response_text: stripped.slice(0, 400),
      intent: "EVENT_QUESTION" as const,
      attendance_status: "UNKNOWN" as const,
      attendee_count: null,
      requires_clarification: false,
      should_end_call: false,
    };
  }

  throw new SarvamLlmError(502, "Sarvam LLM output failed schema validation");
}

/**
 * Calls Sarvam's verified `/v1/chat/completions` endpoint with `api-subscription-key`
 * (`sarvam-105b`, `reasoning_effort: null` per official docs so content is never empty).
 */
export async function chatStructuredWithSarvam(
  config: SarvamConfig,
  messages: ChatMessage[],
  options: {
    maxTtsCharsPerResponse?: number;
    temperature?: number;
    timeoutMs?: number;
    correlationId?: string;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
  } = {}
) {
  if (options.signal?.aborted) {
    throw new SarvamLlmError(499, "Sarvam LLM aborted before request");
  }
  const compacted = sanitizeAndCompactSarvamMessages(messages, 6);
  const model = assertSupportedSarvamLlmModel(
    config.llmModel || DEFAULT_SARVAM_LLM_MODEL,
    "SarvamConfig.llmModel"
  );
  const url = `${config.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    "api-subscription-key": config.apiKey,
  };
  logger.info("Sarvam LLM request started", {
    provider: "sarvam",
    model,
    correlationId: options.correlationId ?? null,
    mode: "structured",
  });
  const sendOnce = async (useJsonFormat: boolean) => {
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
    const combinedSignal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
    return (options.fetchFn ?? fetch)(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: compacted,
        temperature: options.temperature ?? 0.3,
        max_tokens: 600,
        stream: false,
        ...(model === "sarvam-105b" ? { reasoning_effort: null } : {}),
        ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: combinedSignal,
    });
  };

  let response = await sendOnce(true);
  if (response.status === 400) {
    const errText = await response.text().catch(() => "");
    const sanitizedError = sanitizeProviderError(errText);
    if (/response_format|json_object/i.test(errText)) {
      logger.warn("Sarvam LLM HTTP 400 with json_object; retrying once without response_format", {
        provider: "sarvam",
        httpStatus: 400,
        model,
        correlationId: options.correlationId ?? null,
        retryable: false,
        sanitizedError,
      });
      response = await sendOnce(false);
    } else {
      logger.error("Sarvam LLM HTTP 400 (non-retryable)", {
        provider: "sarvam",
        httpStatus: 400,
        model,
        correlationId: options.correlationId ?? null,
        retryable: false,
        sanitizedError,
      });
      throw new SarvamLlmError(400, `Sarvam LLM HTTP 400${sanitizedError ? `: ${sanitizedError}` : ""}`);
    }
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const sanitizedError = sanitizeProviderError(errText);
    logger.warn("Sarvam LLM returned non-OK response", {
      provider: "sarvam",
      httpStatus: response.status,
      model,
      correlationId: options.correlationId ?? null,
      retryable: response.status === 429 || response.status >= 500,
      sanitizedError,
    });
    throw new SarvamLlmError(
      response.status,
      `Sarvam LLM HTTP ${response.status}${sanitizedError ? `: ${sanitizedError}` : ""}`
    );
  }
  const json = (await response.json()) as {
    choices?: { message?: { content?: string | null; reasoning_content?: string | null } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  logger.info("Sarvam LLM request succeeded", {
    provider: "sarvam",
    model,
    correlationId: options.correlationId ?? null,
    httpStatus: response.status,
    totalTokens: json.usage?.total_tokens ?? 0,
  });
  const rawContent = json.choices?.[0]?.message?.content?.trim();
  if (!rawContent) {
    throw new SarvamLlmError(502, "Sarvam LLM returned no content");
  }
  const parsedReply = parseSarvamReplyContent(rawContent);
  const cap = options.maxTtsCharsPerResponse ?? 240;
  const responseText =
    parsedReply.response_text.length > cap
      ? `${parsedReply.response_text.slice(0, Math.max(1, cap - 1)).trimEnd()}।`
      : parsedReply.response_text;

  return {
    reply: {
      ...parsedReply,
      response_text: responseText,
    },
    usage: {
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
      totalTokens: json.usage?.total_tokens ?? 0,
    },
  };
}

/**
 * Incrementally extracts the spoken `responseText` / `response_text` string value
 * from a streaming JSON object so TTS can begin on the first complete sentence
 * before the entire LLM JSON finishes generating.
 */
export function extractIncrementalResponseText(partialJson: string): string {
  const match = partialJson.match(/"response(?:Text|_text)"\s*:\s*"/);
  if (!match || match.index === undefined) return "";
  let i = match.index + match[0].length;
  let out = "";
  while (i < partialJson.length) {
    const ch = partialJson[i]!;
    if (ch === "\\") {
      if (i + 1 >= partialJson.length) break;
      const next = partialJson[i + 1]!;
      if (next === "n") out += " ";
      else if (next === "t") out += " ";
      else if (next === '"' || next === "\\" || next === "/") out += next;
      else if (next === "u" && i + 5 < partialJson.length) {
        const hex = partialJson.slice(i + 2, i + 6);
        const code = Number.parseInt(hex, 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        i += 4;
      }
      i += 2;
      continue;
    }
    if (ch === '"') break;
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Streams Sarvam `/v1/chat/completions` (`stream: true` SSE) and emits complete spoken
 * sentences incrementally while preserving strict structured JSON output and non-SSE fallback.
 */
export async function chatStructuredStreamWithSarvam(
  config: SarvamConfig,
  messages: ChatMessage[],
  options: {
    maxTtsCharsPerResponse?: number;
    temperature?: number;
    timeoutMs?: number;
    correlationId?: string;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    onFirstToken?: () => void;
    onSentence?: (sentence: string) => void;
  } = {}
) {
  if (options.signal?.aborted) {
    throw new SarvamLlmError(499, "Sarvam LLM aborted before request");
  }
  const compacted = sanitizeAndCompactSarvamMessages(messages, 6);
  const model = assertSupportedSarvamLlmModel(
    config.llmModel || DEFAULT_SARVAM_LLM_MODEL,
    "SarvamConfig.llmModel"
  );
  const url = `${config.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    "api-subscription-key": config.apiKey,
  };
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const combinedSignal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;

  const response = await (options.fetchFn ?? fetch)(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: compacted,
      temperature: options.temperature ?? 0.3,
      max_tokens: 600,
      stream: true,
      ...(model === "sarvam-105b" ? { reasoning_effort: null } : {}),
      response_format: { type: "json_object" },
    }),
    signal: combinedSignal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const sanitizedError = sanitizeProviderError(errText);
    throw new SarvamLlmError(
      response.status,
      `Sarvam LLM HTTP ${response.status}${sanitizedError ? `: ${sanitizedError}` : ""}`
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    // Non-streaming JSON response (e.g. provider fallback or mocked JSON response).
    const json = (await response.json()) as {
      choices?: { message?: { content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const rawContent = json.choices?.[0]?.message?.content?.trim();
    if (!rawContent) throw new SarvamLlmError(502, "Sarvam LLM returned no content");
    options.onFirstToken?.();
    const parsedReply = parseSarvamReplyContent(rawContent);
    return {
      reply: parsedReply,
      usage: {
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
        totalTokens: json.usage?.total_tokens ?? 0,
      },
      streamedSentences: [] as string[],
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = "";
  let fullContent = "";
  let firstTokenFired = false;
  let emittedLength = 0;
  const streamedSentences: string[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });
    const lines = sseBuffer.split(/\r?\n/);
    sseBuffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === "[DONE]") continue;
      try {
        const chunk = JSON.parse(dataStr) as {
          choices?: { delta?: { content?: string | null } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
          completionTokens = chunk.usage.completion_tokens ?? completionTokens;
          totalTokens = chunk.usage.total_tokens ?? totalTokens;
        }
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          if (!firstTokenFired) {
            firstTokenFired = true;
            options.onFirstToken?.();
          }
          fullContent += delta;
          const extracted = extractIncrementalResponseText(fullContent);
          if (extracted.length > emittedLength) {
            const unemitted = extracted.slice(emittedLength);
            const boundary = unemitted.search(/[।?!\.]\s/);
            if (boundary >= 0) {
              const sentence = unemitted.slice(0, boundary + 1).trim();
              emittedLength += boundary + 2;
              if (sentence.length >= 4) {
                streamedSentences.push(sentence);
                options.onSentence?.(sentence);
              }
            }
          }
        }
      } catch {
        /* ignore partial SSE JSON */
      }
    }
  }

  const parsedReply = parseSarvamReplyContent(fullContent);
  return {
    reply: parsedReply,
    usage: { promptTokens, completionTokens, totalTokens },
    streamedSentences,
  };
}
