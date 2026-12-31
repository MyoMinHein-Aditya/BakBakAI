import {
  chat,
  chatStructuredWithSarvam,
  SarvamLlmError,
  type SarvamConfig,
} from "@/modules/voice/sarvam";
import {
  NormalizedProviderError,
  type LlmGenerateRequest,
  type LlmGenerateResult,
  type LLMProvider,
  type RsvpExtractRequest,
  type RsvpExtractResult,
} from "@/modules/voice/providers/contracts";
import { logger } from "@/lib/logger";
import { assertSupportedSarvamLlmModel, DEFAULT_SARVAM_LLM_MODEL } from "@/config/env";

import { z } from "zod";

const rsvpExtractionSchema = z.object({
  attending: z.enum(["yes", "no", "maybe", "callback", "na"]),
  guest_count: z.number().int().min(1).max(50).nullable(),
});

export class SarvamLLMAdapter implements LLMProvider {
  readonly name = "sarvam";
  readonly model: string;
  readonly capabilities = {
    structuredJson: true,
    streaming: false,
  };

  constructor(
    private readonly config: SarvamConfig,
    private readonly fetchFn?: typeof fetch
  ) {
    this.model = assertSupportedSarvamLlmModel(
      config.llmModel || DEFAULT_SARVAM_LLM_MODEL,
      "SarvamConfig.llmModel"
    );
  }

  async generateStructuredReply(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    try {
      const result = await chatStructuredWithSarvam(this.config, request.messages, {
        maxTtsCharsPerResponse: request.maxTtsCharsPerResponse,
        temperature: request.temperature,
        correlationId: request.correlationId,
        signal: request.signal,
        fetchFn: this.fetchFn,
      });
      return {
        reply: result.reply,
        usage: result.usage,
        finishReason: "stop",
        provider: this.name,
        model: this.model,
        correlationId: request.correlationId,
      };
    } catch (error) {
      const httpStatus = error instanceof SarvamLlmError ? error.status : null;
      const retryable = error instanceof SarvamLlmError ? error.retryable : false;
      const sanitizedError = (error instanceof Error ? error.message : "Sarvam LLM failed").slice(0, 240);
      logger.warn("SarvamLLMAdapter generateStructuredReply failed", {
        provider: this.name,
        model: this.model,
        correlationId: request.correlationId ?? null,
        httpStatus,
        retryable,
        sanitizedError,
      });
      throw new NormalizedProviderError({
        provider: this.name,
        capability: "llm",
        code: error instanceof SarvamLlmError ? `SARVAM_HTTP_${error.status}` : "SARVAM_LLM_ERROR",
        message: error instanceof Error ? error.message : "Sarvam LLM failed",
        retryable,
        correlationId: request.correlationId,
      });
    }
  }

  async extractRsvp(request: RsvpExtractRequest): Promise<RsvpExtractResult> {
    try {
      const raw = await chat(
        this.config,
        [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.transcript },
        ],
        { maxTokens: 120, temperature: 0, json: true, fetchFn: this.fetchFn }
      );
      const parsed = rsvpExtractionSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        throw new Error("Sarvam RSVP failed schema validation");
      }
      return parsed.data;
    } catch (error) {
      throw new NormalizedProviderError({
        provider: this.name,
        capability: "llm",
        code: "SARVAM_RSVP_ERROR",
        message: error instanceof Error ? error.message : "Sarvam RSVP extraction failed",
        retryable: false,
        correlationId: request.correlationId,
      });
    }
  }
}
