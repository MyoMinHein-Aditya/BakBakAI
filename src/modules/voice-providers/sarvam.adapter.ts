import { ServiceUnavailableError } from "@/shared/errors/errors";
import {
  resolveProviderVoiceId,
  type ResolvedSarvamConfig,
} from "@/modules/voice-providers/provider-config";
import type {
  NormalizedCallInput,
  NormalizedCallResult,
  NormalizedWebhookEvent,
  VoicePack,
  VoiceProvider,
} from "@/modules/voice-providers/voice-providers.types";

/**
 * Sarvam AI VoiceProvider adapter boundary (future interchangeable provider).
 * Does NOT invent unverified telephony endpoints or fake successful calls.
 */
export function createSarvamVoiceProvider(config: ResolvedSarvamConfig): VoiceProvider {
  const supportedVoicePacks = (Object.keys(config.voiceMappings) as VoicePack[]).filter(
    (pack) => Boolean(config.voiceMappings[pack])
  );

  return {
    name: "sarvam",
    capabilities: {
      outboundCalling: false,
      webhooks: false,
      voiceCloning: false,
      callStatusPolling: false,
      supportedVoicePacks,
      supportedModels: [],
    },

    async createCall(input: NormalizedCallInput): Promise<NormalizedCallResult> {
      // Validate voice pack mapping early so config errors are surfaced clearly.
      resolveProviderVoiceId("sarvam", config.voiceMappings, input.voicePack, input.customVoiceId);

      throw new ServiceUnavailableError(
        "Sarvam live outbound telephony adapter is pending verified telephony credentials and API documentation."
      );
    },

    async normalizeWebhook(
      _payload: unknown,
      _headers: Record<string, string | undefined>
    ): Promise<NormalizedWebhookEvent> {
      throw new ServiceUnavailableError(
        "Sarvam webhook normalization is pending verified Sarvam telephony webhook documentation."
      );
    },
  };
}
