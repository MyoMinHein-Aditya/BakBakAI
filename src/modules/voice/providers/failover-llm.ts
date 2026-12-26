import { logger } from "@/lib/logger";
import { compactConversationHistory } from "@/modules/voice/groq";
import {
  NormalizedProviderError,
  type ChatMessage,
  type LlmGenerateRequest,
  type LlmGenerateResult,
  type LLMProvider,
  type RsvpExtractRequest,
  type RsvpExtractResult,
} from "@/modules/voice/providers/contracts";

function isRetryableError(error: unknown): boolean {
  if (error instanceof NormalizedProviderError) {
    return error.details.retryable;
  }
  if (typeof error === "object" && error !== null && "retryable" in error) {
    return Boolean((error as { retryable?: boolean }).retryable);
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return true;
  }
  return false;
}

function errorReason(error: unknown): string {
  if (error instanceof NormalizedProviderError) {
    return `${error.details.code}: ${error.details.message}`;
  }
  return error instanceof Error ? error.message : "unknown_error";
}

/**
 * Centralized sequential LLM orchestration:
 * Primary = Groq -> (only on failure) Fallback = Sarvam LLM.
 * Never calls primary and fallback in parallel.
 */
export class FailoverLLMOrchestrator implements LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly capabilities = {
    structuredJson: true,
    streaming: false,
  };

  constructor(
    private readonly primary: LLMProvider,
    private readonly fallback: LLMProvider | null,
    private readonly now: () => number = Date.now
  ) {
    this.name = fallback ? `${primary.name}->${fallback.name}` : primary.name;
    this.model = primary.model;
  }

  async generateResponse(
    messages: ChatMessage[],
    context: {
      correlationId?: string;
      maxTtsCharsPerResponse?: number;
      temperature?: number;
    } = {}
  ): Promise<LlmGenerateResult> {
    return this.generateStructuredReply({
      messages,
      correlationId: context.correlationId,
      maxTtsCharsPerResponse: context.maxTtsCharsPerResponse,
      temperature: context.temperature,
    });
  }

  async generateStructuredReply(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    const normalizedMessages = compactConversationHistory(request.messages, 6);
    if (!normalizedMessages.some((m) => m.role === "user" || m.role === "assistant")) {
      throw new NormalizedProviderError({
        provider: this.primary.name,
        capability: "llm",
        code: "INVALID_MESSAGES",
        message: "At least one non-empty user or assistant turn is required.",
        retryable: false,
        correlationId: request.correlationId,
      });
    }

    const normalizedReq: LlmGenerateRequest = {
      ...request,
      messages: normalizedMessages,
    };

    const primaryStart = this.now();
    let primaryError: unknown = null;

    try {
      const res = await this.primary.generateStructuredReply(normalizedReq);
      const primaryLatencyMs = this.now() - primaryStart;
      logger.info("LLM orchestration completed", {
        primaryProvider: this.primary.name,
        primaryOutcome: "ok",
        primaryLatencyMs,
        selectedProvider: this.primary.name,
        finalStatus: "ok",
        correlationId: request.correlationId ?? null,
      });
      return res;
    } catch (firstErr) {
      primaryError = firstErr;
      // Bounded single retry only for transient errors (429 / 5xx / timeout); never retry HTTP 400/401/403.
      if (isRetryableError(firstErr)) {
        try {
          const retryRes = await this.primary.generateStructuredReply(normalizedReq);
          const primaryLatencyMs = this.now() - primaryStart;
          logger.info("LLM orchestration completed after transient retry", {
            primaryProvider: this.primary.name,
            primaryOutcome: "ok_retry",
            primaryLatencyMs,
            selectedProvider: this.primary.name,
            finalStatus: "ok",
            correlationId: request.correlationId ?? null,
          });
          return retryRes;
        } catch (retryErr) {
          primaryError = retryErr;
        }
      }
    }

    const primaryLatencyMs = this.now() - primaryStart;
    const reason = errorReason(primaryError);

    if (!this.fallback) {
      logger.warn("LLM primary failed and no fallback configured", {
        primaryProvider: this.primary.name,
        primaryOutcome: "error",
        primaryLatencyMs,
        fallbackActivationReason: reason,
        selectedProvider: "none",
        finalStatus: "failed",
        correlationId: request.correlationId ?? null,
      });
      throw primaryError;
    }

    logger.warn("Activating sequential LLM fallback", {
      primaryProvider: this.primary.name,
      primaryOutcome: "error",
      primaryLatencyMs,
      fallbackProvider: this.fallback.name,
      fallbackActivationReason: reason,
      correlationId: request.correlationId ?? null,
    });

    const fallbackStart = this.now();
    try {
      const fbRes = await this.fallback.generateStructuredReply(normalizedReq);
      const fallbackLatencyMs = this.now() - fallbackStart;
      logger.info("LLM orchestration completed via fallback", {
        primaryProvider: this.primary.name,
        primaryOutcome: "error",
        primaryLatencyMs,
        fallbackProvider: this.fallback.name,
        fallbackOutcome: "ok",
        fallbackLatencyMs,
        selectedProvider: this.fallback.name,
        finalStatus: "ok",
        correlationId: request.correlationId ?? null,
      });
      return fbRes;
    } catch (fbErr) {
      const fallbackLatencyMs = this.now() - fallbackStart;
      logger.error("Both primary and fallback LLM providers failed", {
        primaryProvider: this.primary.name,
        primaryLatencyMs,
        fallbackProvider: this.fallback.name,
        fallbackOutcome: "error",
        fallbackLatencyMs,
        fallbackError: errorReason(fbErr),
        selectedProvider: "none",
        finalStatus: "failed",
        correlationId: request.correlationId ?? null,
      });
      throw new NormalizedProviderError({
        provider: this.name,
        capability: "llm",
        code: "ALL_LLM_PROVIDERS_FAILED",
        message: `Primary (${reason}); Fallback (${errorReason(fbErr)})`,
        retryable: false,
        correlationId: request.correlationId,
      });
    }
  }

  async extractRsvp(request: RsvpExtractRequest): Promise<RsvpExtractResult> {
    try {
      return await this.primary.extractRsvp(request);
    } catch (primaryErr) {
      if (!this.fallback) throw primaryErr;
      logger.warn("Activating Sarvam LLM fallback for RSVP extraction", {
        primaryProvider: this.primary.name,
        fallbackProvider: this.fallback.name,
        reason: errorReason(primaryErr),
        correlationId: request.correlationId ?? null,
      });
      return await this.fallback.extractRsvp(request);
    }
  }
}
