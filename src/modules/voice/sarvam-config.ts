import {
  assertSupportedSarvamLlmModel,
  resolveSarvamLlmModel,
  type SarvamLlmModel,
  type ServerEnv,
} from "@/config/env";
import {
  validateTtsCompatibility,
  type CompatibilityStatus,
} from "@/modules/voice/tts-compatibility";

export type SarvamConfigErrorCode =
  | "PROVIDER_MISMATCH"
  | "MODEL_UNSUPPORTED"
  | "SPEAKER_INCOMPATIBLE"
  | "LANGUAGE_UNSUPPORTED"
  | "FORMAT_UNSUPPORTED";

export class CanonicalSarvamConfigError extends Error {
  readonly code: SarvamConfigErrorCode;

  constructor(code: SarvamConfigErrorCode, message: string) {
    super(message);
    this.name = "CanonicalSarvamConfigError";
    this.code = code;
  }
}

export interface SarvamConfigLayer {
  sttProvider?: string | null;
  llmProvider?: string | null;
  ttsProvider?: string | null;
  sttModel?: string | null;
  llmModel?: string | null;
  ttsModel?: string | null;
  ttsSpeaker?: string | null;
  languageCode?: string | null;
  outputFormat?: string | null;
  sampleRate?: number | null;
}

export interface CanonicalSarvamConfig {
  provider: "sarvam";
  sttProvider: "sarvam";
  llmProvider: "sarvam";
  ttsProvider: "sarvam";
  sttModel: string;
  llmModel: SarvamLlmModel;
  ttsModel: string;
  ttsSpeaker: string;
  speakerSource: "agent" | "organization" | "platform";
  languageCode: string;
  outputFormat: "linear16";
  sampleRate: 8000 | 16000;
  compatibilityStatus: CompatibilityStatus;
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | undefined {
  for (const val of values) {
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

/**
 * Single authoritative Sarvam configuration resolver.
 * Precedence: Agent/Campaign -> Organization -> Platform environment defaults.
 * Never silently substitutes an incompatible speaker or switches providers.
 */
export function resolveCanonicalSarvamConfig(
  env: Pick<
    ServerEnv,
    | "STT_PROVIDER"
    | "LLM_PROVIDER"
    | "TTS_PROVIDER"
    | "STT_MODEL"
    | "LLM_MODEL"
    | "TTS_MODEL"
    | "SARVAM_STT_MODEL"
    | "SARVAM_LLM_MODEL"
    | "SARVAM_TTS_MODEL"
    | "SARVAM_TTS_SPEAKER"
    | "SARVAM_DEFAULT_SPEAKER"
  >,
  options: {
    organizationDefaults?: SarvamConfigLayer | null;
    agentConfig?: SarvamConfigLayer | null;
  } = {}
): CanonicalSarvamConfig {
  const agent = options.agentConfig ?? {};
  const org = options.organizationDefaults ?? {};

  const sttProvider = (firstNonEmpty(agent.sttProvider, org.sttProvider, env.STT_PROVIDER, "sarvam")!).toLowerCase();
  const llmProvider = (firstNonEmpty(agent.llmProvider, org.llmProvider, env.LLM_PROVIDER, "sarvam")!).toLowerCase();
  const ttsProvider = (firstNonEmpty(agent.ttsProvider, org.ttsProvider, env.TTS_PROVIDER, "sarvam")!).toLowerCase();

  if (sttProvider !== "sarvam" || llmProvider !== "sarvam" || ttsProvider !== "sarvam") {
    throw new CanonicalSarvamConfigError(
      "PROVIDER_MISMATCH",
      `Canonical Sarvam pipeline requires stt=sarvam, llm=sarvam, tts=sarvam (got stt=${sttProvider}, llm=${llmProvider}, tts=${ttsProvider}).`
    );
  }

  const sttModel = firstNonEmpty(agent.sttModel, org.sttModel, env.STT_MODEL, env.SARVAM_STT_MODEL, "saaras:v4")!;
  const rawLlmModel = firstNonEmpty(agent.llmModel, org.llmModel);
  let llmModel: SarvamLlmModel;
  try {
    llmModel = rawLlmModel
      ? assertSupportedSarvamLlmModel(rawLlmModel, agent.llmModel ? "agentConfig.llmModel" : "organizationDefaults.llmModel")
      : resolveSarvamLlmModel(env);
  } catch (err) {
    throw new CanonicalSarvamConfigError(
      "MODEL_UNSUPPORTED",
      err instanceof Error ? err.message : "Unsupported Sarvam LLM model"
    );
  }

  const ttsModel = firstNonEmpty(agent.ttsModel, org.ttsModel, env.TTS_MODEL, env.SARVAM_TTS_MODEL, "bulbul:v4-flash")!;
  const platformSpeaker = firstNonEmpty(env.SARVAM_TTS_SPEAKER, env.SARVAM_DEFAULT_SPEAKER);

  let ttsSpeaker: string | undefined;
  let speakerSource: "agent" | "organization" | "platform" = "platform";
  if (firstNonEmpty(agent.ttsSpeaker)) {
    ttsSpeaker = firstNonEmpty(agent.ttsSpeaker);
    speakerSource = "agent";
  } else if (firstNonEmpty(org.ttsSpeaker)) {
    ttsSpeaker = firstNonEmpty(org.ttsSpeaker);
    speakerSource = "organization";
  } else {
    ttsSpeaker = platformSpeaker;
    speakerSource = "platform";
  }

  if (!ttsSpeaker) {
    throw new CanonicalSarvamConfigError(
      "SPEAKER_INCOMPATIBLE",
      "No Sarvam TTS speaker configured in agent, organization, or platform defaults."
    );
  }

  const languageCode = firstNonEmpty(agent.languageCode, org.languageCode, "hi-IN")!;
  const outputFormatRaw = (firstNonEmpty(agent.outputFormat, org.outputFormat, "linear16")!).toLowerCase();
  if (outputFormatRaw !== "linear16") {
    throw new CanonicalSarvamConfigError(
      "FORMAT_UNSUPPORTED",
      `Unsupported Sarvam telephony output format "${outputFormatRaw}". Expected "linear16".`
    );
  }

  const sampleRateRaw = agent.sampleRate ?? org.sampleRate ?? 16000;
  if (sampleRateRaw !== 8000 && sampleRateRaw !== 16000) {
    throw new CanonicalSarvamConfigError(
      "FORMAT_UNSUPPORTED",
      `Unsupported Sarvam telephony sample rate ${sampleRateRaw}. Expected 8000 or 16000 Hz.`
    );
  }

  const compat = validateTtsCompatibility({
    provider: "sarvam",
    modelId: ttsModel,
    voiceId: ttsSpeaker,
    languageCode,
    outputFormat: "linear16",
    sampleRate: sampleRateRaw,
  });

  if (!compat.compatible) {
    const code: SarvamConfigErrorCode =
      compat.reason.includes("Language")
        ? "LANGUAGE_UNSUPPORTED"
        : compat.reason.includes("model") || compat.reason.includes("Unknown provider/model")
          ? "MODEL_UNSUPPORTED"
          : compat.reason.includes("Output format") || compat.reason.includes("Sample rate")
            ? "FORMAT_UNSUPPORTED"
            : "SPEAKER_INCOMPATIBLE";
    throw new CanonicalSarvamConfigError(
      code,
      `Invalid Sarvam TTS configuration (${speakerSource} speaker="${ttsSpeaker}", model="${ttsModel}", language="${languageCode}"): ${compat.reason}`
    );
  }

  return {
    provider: "sarvam",
    sttProvider: "sarvam",
    llmProvider: "sarvam",
    ttsProvider: "sarvam",
    sttModel,
    llmModel,
    ttsModel,
    ttsSpeaker,
    speakerSource,
    languageCode,
    outputFormat: "linear16",
    sampleRate: sampleRateRaw,
    compatibilityStatus: compat.status,
  };
}
