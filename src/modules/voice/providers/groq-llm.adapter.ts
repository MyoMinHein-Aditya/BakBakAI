import {
  chatStructuredWithGroq,
  extractRsvpWithGroq,
  GroqApiError,
  type GroqConfig,
} from "@/modules/voice/groq";
import {
  NormalizedProviderError,
  type LlmGenerateRequest,
  type LlmGenerateResult,
  type LLMProvider,
  type RsvpExtractRequest,
  type RsvpExtractResult,
} from "@/modules/voice/providers/contracts";

export class GroqLLMAdapter implements LLMProvider {
  readonly name = "groq";
  readonly model: string;
  readonly capabilities = {
    structuredJson: true,
    streaming: false,
  };

  constructor(
    private readonly config: GroqConfig,
    private readonly fetchFn?: typeof fetch
  ) {
    this.model = config.model;
  }

  async generateStructuredReply(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    try {
      const result = await chatStructuredWithGroq(this.config, request.messages, {
        maxTtsCharsPerResponse: request.maxTtsCharsPerResponse,
        temperature: request.temperature,
        correlationId: request.correlationId,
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
      throw new NormalizedProviderError({
        provider: this.name,
        capability: "llm",
        code: error instanceof GroqApiError && error.providerCode ? error.providerCode : "GROQ_LLM_ERROR",
        message: error instanceof Error ? error.message : "Groq LLM failed",
        retryable: error instanceof GroqApiError ? error.retryable : false,
        correlationId: request.correlationId,
      });
    }
  }

  async extractRsvp(request: RsvpExtractRequest): Promise<RsvpExtractResult> {
    try {
      return await extractRsvpWithGroq(this.config, request.systemPrompt, request.transcript, {
        fetchFn: this.fetchFn,
        correlationId: request.correlationId,
      });
    } catch (error) {
      throw new NormalizedProviderError({
        provider: this.name,
        capability: "llm",
        code: error instanceof GroqApiError && error.providerCode ? error.providerCode : "GROQ_RSVP_ERROR",
        message: error instanceof Error ? error.message : "Groq RSVP extraction failed",
        retryable: error instanceof GroqApiError ? error.retryable : false,
        correlationId: request.correlationId,
      });
    }
  }
}
