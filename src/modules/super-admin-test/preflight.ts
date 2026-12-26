import type { ServerEnv } from "@/config/env";
import { validateTtsCompatibility, type CompatibilityStatus } from "@/modules/voice/tts-compatibility";

export interface PreflightCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface CallPreflightResult {
  ready: boolean;
  checks: PreflightCheckItem[];
  failures: string[];
  config: {
    telephonyProvider: string;
    ttsProvider: string;
    ttsModel: string;
    ttsSpeaker: string;
    languageCode: string;
    outputFormat: string;
    sampleRate: number;
    maxCallSeconds: number;
    compatibilityStatus: CompatibilityStatus;
  };
  costEstimate: {
    maxSttSeconds: number;
    maxTtsChars: number;
    estimatedSarvamSttPaise: number;
    estimatedSarvamTtsPaise: number;
    estimatedTotalSarvamPaise: number;
    configuredSoftBudgetPaise: number;
    withinSoftBudget: boolean;
    disclaimer: string;
  };
}

export function runCallPreflightValidation(
  env: Pick<
    ServerEnv,
    | "VOICE_PROVIDER"
    | "EXOTEL_TELEPHONY_ENABLED"
    | "EXOTEL_ACCOUNT_SID"
    | "EXOTEL_API_KEY"
    | "EXOTEL_API_TOKEN"
    | "EXOTEL_CALLER_ID"
    | "EXOTEL_APP_ID"
    | "SARVAM_API_KEY"
    | "TTS_PROVIDER"
    | "TTS_MODEL"
    | "SARVAM_TTS_MODEL"
    | "SARVAM_TTS_SPEAKER"
    | "SARVAM_DEFAULT_SPEAKER"
    | "SARVAM_ALLOWED_VOICES"
    | "SARVAM_MAX_STT_SECONDS_PER_CALL"
    | "SARVAM_MAX_TTS_CHARS_PER_CALL"
    | "SARVAM_EST_STT_PAISE_PER_MIN"
    | "SARVAM_EST_TTS_PAISE_PER_1K_CHARS"
    | "SARVAM_ESTIMATED_BUDGET_PAISE"
    | "MAX_CALL_SECONDS"
  >,
  overrides: {
    languageCode?: string;
    speakerId?: string;
    ttsModel?: string;
    outputFormat?: string;
    sampleRate?: number;
    maxCallSeconds?: number;
  } = {}
): CallPreflightResult {
  const ttsProvider = (env.TTS_PROVIDER || "sarvam").trim().toLowerCase();
  const ttsModel = (overrides.ttsModel ?? env.TTS_MODEL ?? env.SARVAM_TTS_MODEL ?? "bulbul:v4-flash").trim();
  const ttsSpeaker = (
    overrides.speakerId ??
    env.SARVAM_TTS_SPEAKER ??
    env.SARVAM_DEFAULT_SPEAKER ??
    ""
  ).trim();
  const languageCode = (overrides.languageCode ?? "hi-IN").trim();
  const outputFormat = (overrides.outputFormat ?? "linear16").trim().toLowerCase();
  const sampleRate = overrides.sampleRate ?? 16000;
  const maxCallSeconds = Math.min(50, overrides.maxCallSeconds ?? env.MAX_CALL_SECONDS ?? 50);

  const checks: PreflightCheckItem[] = [];

  const exotelCredsOk = Boolean(
    env.EXOTEL_ACCOUNT_SID?.trim() &&
      env.EXOTEL_API_KEY?.trim() &&
      env.EXOTEL_API_TOKEN?.trim() &&
      env.EXOTEL_CALLER_ID?.trim() &&
      env.EXOTEL_APP_ID?.trim()
  );
  checks.push({
    name: "exotel_credentials",
    passed: exotelCredsOk,
    detail: exotelCredsOk
      ? "Exotel account, API credentials, ExoPhone, and Flow App ID are configured."
      : "Exotel credentials or Flow App ID are missing.",
  });

  const exotelEnabled = env.VOICE_PROVIDER === "exotel" && Boolean(env.EXOTEL_TELEPHONY_ENABLED);
  checks.push({
    name: "exotel_enabled",
    passed: exotelEnabled,
    detail: exotelEnabled
      ? "VOICE_PROVIDER=exotel and EXOTEL_TELEPHONY_ENABLED=true."
      : `Exotel telephony is disabled (VOICE_PROVIDER=${env.VOICE_PROVIDER}, EXOTEL_TELEPHONY_ENABLED=${String(env.EXOTEL_TELEPHONY_ENABLED)}).`,
  });

  const sarvamKeyOk = Boolean(env.SARVAM_API_KEY?.trim());
  checks.push({
    name: "sarvam_credentials",
    passed: sarvamKeyOk,
    detail: sarvamKeyOk ? "SARVAM_API_KEY is configured." : "SARVAM_API_KEY is missing.",
  });

  const compat = validateTtsCompatibility({
    provider: ttsProvider,
    modelId: ttsModel,
    voiceId: ttsSpeaker,
    languageCode,
    outputFormat,
    sampleRate,
    allowedVoicesCsv: env.SARVAM_ALLOWED_VOICES,
  });

  checks.push({
    name: "tts_model_voice_language_format",
    passed: compat.compatible,
    detail: compat.reason,
  });

  // Conservative worst-case cost estimate for one 50s test call (application estimate only).
  const maxSttSeconds = Math.min(env.SARVAM_MAX_STT_SECONDS_PER_CALL ?? 30, maxCallSeconds);
  const maxTtsChars = env.SARVAM_MAX_TTS_CHARS_PER_CALL ?? 1000;
  const estSttPaise = Math.ceil((maxSttSeconds / 60) * (env.SARVAM_EST_STT_PAISE_PER_MIN ?? 49));
  const estTtsPaise = Math.ceil((maxTtsChars / 1000) * (env.SARVAM_EST_TTS_PAISE_PER_1K_CHARS ?? 200));
  const estTotalPaise = estSttPaise + estTtsPaise;
  const softBudget = env.SARVAM_ESTIMATED_BUDGET_PAISE ?? 8000;
  const withinBudget = softBudget > 0 && estTotalPaise <= softBudget;

  checks.push({
    name: "estimated_budget",
    passed: withinBudget,
    detail: withinBudget
      ? `Worst-case Sarvam estimate (${estTotalPaise} paise) is within soft test budget (${softBudget} paise).`
      : `Worst-case Sarvam estimate (${estTotalPaise} paise) exceeds soft test budget (${softBudget} paise).`,
  });

  const failures = checks.filter((c) => !c.passed).map((c) => c.detail);

  return {
    ready: failures.length === 0,
    checks,
    failures,
    config: {
      telephonyProvider: env.VOICE_PROVIDER,
      ttsProvider,
      ttsModel,
      ttsSpeaker,
      languageCode,
      outputFormat,
      sampleRate,
      maxCallSeconds,
      compatibilityStatus: compat.status,
    },
    costEstimate: {
      maxSttSeconds,
      maxTtsChars,
      estimatedSarvamSttPaise: estSttPaise,
      estimatedSarvamTtsPaise: estTtsPaise,
      estimatedTotalSarvamPaise: estTotalPaise,
      configuredSoftBudgetPaise: softBudget,
      withinSoftBudget: withinBudget,
      disclaimer:
        "Application soft budget estimate only — not a provider-side Exotel/Sarvam/Groq spending cap. Actual provider billing is recorded separately.",
    },
  };
}
