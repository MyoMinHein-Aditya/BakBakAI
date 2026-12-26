import { z } from "zod";
import { logger } from "@/lib/logger";
import type { ChatMessage } from "@/modules/voice/sarvam";

export interface GroqConfig {
  apiKey: string;
  baseUrl: string; // https://api.groq.com/openai/v1
  model: string;
  timeoutMs: number;
  maxTokens: number;
}

export class GroqApiError extends Error {
  readonly status: number;
  readonly providerCode: string | null;
  readonly retryable: boolean;

  constructor(input: {
    status: number;
    providerCode: string | null;
    message: string;
    retryable: boolean;
  }) {
    super(input.message);
    this.name = "GroqApiError";
    this.status = input.status;
    this.providerCode = input.providerCode;
    this.retryable = input.retryable;
  }
}

export const VOICE_INTENTS = [
  "GREETING",
  "RSVP_ACCEPT",
  "RSVP_DECLINE",
  "RSVP_MAYBE",
  "EVENT_QUESTION",
  "UNKNOWN",
  "GOODBYE",
] as const;

export type VoiceIntent = (typeof VOICE_INTENTS)[number];

export const structuredVoiceReplySchema = z
  .object({
    response_text: z.string().trim().min(1).max(400),
    intent: z.enum(VOICE_INTENTS),
    attendance_status: z.enum(["YES", "NO", "UNKNOWN"]),
    attendee_count: z.number().int().min(0).max(50).nullable(),
    requires_clarification: z.boolean(),
    should_end_call: z.boolean(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.attendance_status === "NO" && val.attendee_count !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["attendee_count"],
        message: "NO attendance_status requires attendee_count = 0",
      });
    }
    if (val.attendance_status === "UNKNOWN" && val.attendee_count !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["attendee_count"],
        message: "UNKNOWN attendance_status requires attendee_count = null",
      });
    }
    if (
      val.attendance_status === "YES" &&
      val.should_end_call &&
      (val.attendee_count === null || val.attendee_count < 1)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["attendee_count"],
        message: "YES confirmation before ending call requires attendee_count >= 1",
      });
    }
  });

export type StructuredVoiceReply = z.infer<typeof structuredVoiceReplySchema>;

export interface LlmTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface GroqStructuredResult {
  reply: StructuredVoiceReply;
  usage: LlmTokenUsage;
}

const VALID_CHAT_ROLES = new Set(["system", "user", "assistant"]);

/**
 * Sanitizes and compacts conversation history to the system prompt + most recent turns
 * so Groq latency, message roles, and token usage stay valid and tightly bounded.
 */
export function compactConversationHistory(
  messages: ChatMessage[],
  maxRecentMessages = 6
): ChatMessage[] {
  const sanitized = messages
    .filter(
      (m) =>
        m &&
        VALID_CHAT_ROLES.has(m.role) &&
        typeof m.content === "string" &&
        m.content.trim().length > 0
    )
    .map((m) => ({
      role: m.role,
      content: m.content.trim(),
    }));

  if (sanitized.length <= maxRecentMessages + 1) {
    return sanitized;
  }
  const system = sanitized.find((m) => m.role === "system");
  const rest = sanitized.filter((m) => m.role !== "system").slice(-maxRecentMessages);
  return system ? [system, ...rest] : rest;
}

function isReasoningModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  return m.includes("gpt-oss") || m.includes("deepseek-r1") || m.includes("qwen");
}

function sanitizeProviderErrorMessage(raw: string | undefined): string {
  if (!raw) return "Unknown Groq error";
  return raw
    .replace(/Bearer\s+[A-Za-z0-9_\-.]+/gi, "Bearer [REDACTED]")
    .replace(/gsk_[A-Za-z0-9]+/g, "[REDACTED]")
    .slice(0, 240);
}

async function parseGroqErrorResponse(
  response: Response,
  model: string,
  correlationId?: string
): Promise<GroqApiError> {
  const text = await response.text().catch(() => "");
  let providerCode: string | null = null;
  let providerMessage: string | undefined;
  try {
    const parsed = JSON.parse(text) as {
      error?: { code?: string; type?: string; message?: string };
    };
    providerCode = parsed.error?.code ?? parsed.error?.type ?? null;
    providerMessage = parsed.error?.message;
  } catch {
    providerMessage = text || undefined;
  }

  const sanitizedMessage = sanitizeProviderErrorMessage(providerMessage);
  const retryable = response.status === 429 || response.status >= 500;

  logger.warn("Groq API returned non-OK response", {
    httpStatus: response.status,
    providerErrorCode: providerCode,
    sanitizedMessage,
    model,
    correlationId: correlationId ?? null,
    retryable,
  });

  return new GroqApiError({
    status: response.status,
    providerCode,
    message: `Groq chat HTTP ${response.status}${providerCode ? ` (${providerCode})` : ""}: ${sanitizedMessage}`,
    retryable,
  });
}

export function buildGroqChatPayload(
  config: GroqConfig,
  messages: ChatMessage[],
  temperature = 0.3
) {
  const compacted = compactConversationHistory(messages, 6);
  const hasNonSystem = compacted.some((m) => m.role === "user" || m.role === "assistant");
  if (!config.model?.trim() || compacted.length === 0 || !hasNonSystem) {
    throw new GroqApiError({
      status: 400,
      providerCode: "invalid_local_payload",
      message: "Invalid Groq request payload: non-empty model and at least one conversation turn are required.",
      retryable: false,
    });
  }

  const reasoning = isReasoningModel(config.model);
  // Reasoning models (e.g. openai/gpt-oss-20b) consume reasoning tokens before emitting JSON;
  // capping at 160 tokens causes truncation and HTTP 400 json_validate_failed.
  const effectiveMaxTokens = reasoning ? Math.max(config.maxTokens, 512) : config.maxTokens;

  return {
    model: config.model.trim(),
    messages: compacted,
    temperature,
    max_tokens: effectiveMaxTokens,
    stream: false as const,
    response_format: { type: "json_object" as const },
    ...(reasoning ? { reasoning_effort: "low" as const } : {}),
  };
}

/**
 * Calls Groq's OpenAI-compatible chat completions endpoint with strict JSON output,
 * explicit timeout, token cap, and ZERO automatic retries inside the HTTP client.
 */
export async function chatStructuredWithGroq(
  config: GroqConfig,
  messages: ChatMessage[],
  options: {
    maxTtsCharsPerResponse?: number;
    temperature?: number;
    correlationId?: string;
    fetchFn?: typeof fetch;
  } = {}
): Promise<GroqStructuredResult> {
  const payload = buildGroqChatPayload(config, messages, options.temperature ?? 0.3);
  const response = await (options.fetchFn ?? fetch)(
    `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs),
    }
  );

  if (!response.ok) {
    throw await parseGroqErrorResponse(response, payload.model, options.correlationId);
  }

  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const rawContent = json.choices?.[0]?.message?.content?.trim();
  if (!rawContent) {
    throw new Error("Groq chat returned no content");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawContent);
  } catch {
    throw new Error("Groq chat returned invalid JSON");
  }

  const validated = structuredVoiceReplySchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new Error("Groq structured output failed schema validation");
  }

  const cap = options.maxTtsCharsPerResponse ?? 240;
  const responseText =
    validated.data.response_text.length > cap
      ? `${validated.data.response_text.slice(0, Math.max(1, cap - 1)).trimEnd()}।`
      : validated.data.response_text;

  return {
    reply: {
      ...validated.data,
      response_text: responseText,
    },
    usage: {
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
      totalTokens: json.usage?.total_tokens ?? 0,
    },
  };
}

const rsvpExtractionSchema = z.object({
  attending: z.enum(["yes", "no", "maybe", "callback", "na"]),
  guest_count: z.number().int().min(1).max(50).nullable(),
});

/** Extracts final RSVP outcome from the call transcript using Groq (no Sarvam LLM call). */
export async function extractRsvpWithGroq(
  config: GroqConfig,
  systemPrompt: string,
  transcript: string,
  options: { fetchFn?: typeof fetch; correlationId?: string } = {}
): Promise<{ attending: "yes" | "no" | "maybe" | "callback" | "na"; guest_count: number | null }> {
  const reasoning = isReasoningModel(config.model);
  const response = await (options.fetchFn ?? fetch)(
    `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: transcript },
        ],
        temperature: 0,
        max_tokens: reasoning ? 256 : 80,
        stream: false,
        response_format: { type: "json_object" },
        ...(reasoning ? { reasoning_effort: "low" } : {}),
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    }
  );
  if (!response.ok) {
    throw await parseGroqErrorResponse(response, config.model, options.correlationId);
  }
  const json = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const raw = json.choices?.[0]?.message?.content?.trim();
  if (!raw) throw new Error("Groq RSVP returned no content");
  const parsed = rsvpExtractionSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error("Groq RSVP failed schema validation");
  return parsed.data;
}
