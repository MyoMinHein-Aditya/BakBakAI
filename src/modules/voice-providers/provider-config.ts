import { ServiceUnavailableError, ValidationError } from "@/shared/errors/errors";
import {
  VOICE_PACKS,
  type VoicePack,
  type VoiceProviderName,
} from "@/modules/voice-providers/voice-providers.types";

export interface ResolvedBolnaConfig {
  provider: "bolna";
  apiKey: string;
  baseUrl: string;
  /** Optional fallback agent ID; event-scoped agents are created automatically per event. */
  agentId?: string;
  fromNumber?: string;
  telephonyEnabled: boolean;
  webhookSecret?: string;
  voiceMappings: Partial<Record<VoicePack, string>>;
}

export interface ResolvedSarvamConfig {
  provider: "sarvam";
  apiKey: string;
  baseUrl: string;
  telephonyEnabled: boolean;
  voiceMappings: Partial<Record<VoicePack, string>>;
}

export interface ResolvedDemoConfig {
  provider: "demo";
  voiceMappings: Record<VoicePack, string>;
}

export type ResolvedVoiceProviderConfig =
  | ResolvedBolnaConfig
  | ResolvedSarvamConfig
  | ResolvedDemoConfig;

export type RawProviderEnv = Record<string, string | undefined>;

/**
 * Resolves the active voice provider strictly from server environment config.
 * Never silently falls back to a different provider when misconfigured.
 */
export function resolveVoiceProviderConfig(
  rawEnv: RawProviderEnv = process.env
): ResolvedVoiceProviderConfig {
  const providerRaw = (rawEnv.VOICE_PROVIDER ?? "demo").trim().toLowerCase();

  if (providerRaw === "demo") {
    return {
      provider: "demo",
      voiceMappings: {
        adult_male: "demo-adult-male",
        adult_female: "demo-adult-female",
        child_male: "demo-child-male",
        child_female: "demo-child-female",
        custom: "demo-custom",
      },
    };
  }

  if (providerRaw === "bolna") {
    const apiKey = rawEnv.BOLNA_API_KEY?.trim();
    const agentId = rawEnv.BOLNA_AGENT_ID?.trim();
    const baseUrl = (rawEnv.BOLNA_BASE_URL ?? "https://api.bolna.ai").trim().replace(/\/+$/, "");
    const telephonyEnabled = rawEnv.BOLNA_TELEPHONY_ENABLED?.trim().toLowerCase() === "true";

    if (!apiKey) {
      throw new ServiceUnavailableError(
        "Voice provider 'bolna' is selected, but BOLNA_API_KEY is not configured."
      );
    }

    return {
      provider: "bolna",
      apiKey,
      baseUrl,
      agentId: agentId || undefined,
      fromNumber: rawEnv.BOLNA_FROM_NUMBER?.trim() || undefined,
      telephonyEnabled,
      webhookSecret: rawEnv.BOLNA_WEBHOOK_SECRET?.trim() || undefined,
      voiceMappings: {
        adult_male: rawEnv.BOLNA_VOICE_ADULT_MALE?.trim() || undefined,
        adult_female: rawEnv.BOLNA_VOICE_ADULT_FEMALE?.trim() || undefined,
        child_male: rawEnv.BOLNA_VOICE_CHILD_MALE?.trim() || undefined,
        child_female: rawEnv.BOLNA_VOICE_CHILD_FEMALE?.trim() || undefined,
        custom: rawEnv.BOLNA_VOICE_CUSTOM?.trim() || undefined,
      },
    };
  }

  if (providerRaw === "sarvam") {
    const apiKey = rawEnv.SARVAM_API_KEY?.trim();
    const baseUrl = (rawEnv.SARVAM_BASE_URL ?? "https://api.sarvam.ai").trim().replace(/\/+$/, "");
    const telephonyEnabled = rawEnv.SARVAM_TELEPHONY_ENABLED?.trim().toLowerCase() === "true";

    if (!apiKey) {
      throw new ServiceUnavailableError(
        "Voice provider 'sarvam' is selected, but SARVAM_API_KEY is not configured."
      );
    }
    if (!telephonyEnabled) {
      throw new ServiceUnavailableError(
        "Voice provider 'sarvam' telephony is disabled (set SARVAM_TELEPHONY_ENABLED=true once Sarvam telephony credentials are provisioned)."
      );
    }

    return {
      provider: "sarvam",
      apiKey,
      baseUrl,
      telephonyEnabled,
      voiceMappings: {
        adult_male: rawEnv.SARVAM_VOICE_ADULT_MALE?.trim() || undefined,
        adult_female: rawEnv.SARVAM_VOICE_ADULT_FEMALE?.trim() || undefined,
        child_male: rawEnv.SARVAM_VOICE_CHILD_MALE?.trim() || undefined,
        child_female: rawEnv.SARVAM_VOICE_CHILD_FEMALE?.trim() || undefined,
        custom: rawEnv.SARVAM_VOICE_CUSTOM?.trim() || undefined,
      },
    };
  }

  throw new ValidationError(
    `Unsupported VOICE_PROVIDER '${providerRaw}'. Expected one of: bolna, sarvam, demo.`
  );
}

/**
 * Resolves a logical VoicePack to the active provider's configured voice ID.
 * Throws a ValidationError rather than silently substituting an incorrect voice.
 */
export function resolveProviderVoiceId(
  provider: VoiceProviderName,
  voiceMappings: Partial<Record<VoicePack, string>>,
  voicePack: VoicePack,
  customVoiceOverride?: string
): string {
  if (!VOICE_PACKS.includes(voicePack)) {
    throw new ValidationError(`Unsupported voice pack '${voicePack}'.`);
  }

  if (voicePack === "custom") {
    const customId = customVoiceOverride?.trim() || voiceMappings.custom?.trim();
    if (!customId) {
      throw new ValidationError(
        `Voice pack 'custom' is not configured for provider '${provider}'.`
      );
    }
    return customId;
  }

  const mapped = voiceMappings[voicePack]?.trim();
  if (!mapped) {
    throw new ValidationError(
      `Voice pack '${voicePack}' is not mapped for active provider '${provider}'.`
    );
  }
  return mapped;
}

/**
 * Validates that a requested LLM model is supported by the active provider.
 * Never silently substitutes a different model.
 */
export function validateProviderModel(
  provider: VoiceProviderName,
  supportedModels: string[],
  requestedModel?: string
): void {
  if (!requestedModel || requestedModel.trim().length === 0) {
    return;
  }
  if (supportedModels.length === 0) {
    throw new ValidationError(
      `Provider '${provider}' does not advertise model override '${requestedModel}'.`
    );
  }
  if (!supportedModels.includes(requestedModel.trim())) {
    throw new ValidationError(
      `LLM model '${requestedModel}' is not supported by provider '${provider}'. Supported: ${supportedModels.join(", ")}.`
    );
  }
}
