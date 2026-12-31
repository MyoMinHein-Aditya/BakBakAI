export type CompatibilityStatus =
  | "COMPATIBLE"
  | "DOCUMENTED_UNVERIFIED"
  | "INCOMPATIBLE"
  | "UNKNOWN";

export interface VoiceCompatibilityEntry {
  provider: string;
  modelId: string;
  voiceId: string;
  displayName: string;
  gender: "Male" | "Female";
  style: string;
  primaryLanguage: string;
  supportedLanguages: readonly string[];
  supportedOutputFormats: readonly string[];
  supportedSampleRates: readonly number[];
  status: CompatibilityStatus;
  evidenceSource: string;
  lastVerifiedAt: string;
  reason?: string;
}

export interface TtsModelDefinition {
  provider: string;
  modelId: string;
  displayName: string;
  defaultVoiceId: string;
  supportedLanguages: readonly string[];
  supportedOutputFormats: readonly string[];
  supportedSampleRates: readonly number[];
  status: "COMPATIBLE";
  evidenceSource: string;
  lastVerifiedAt: string;
}

const VERIFIED_AT = "2026-12-25T00:00:00Z";
export const OFFICIAL_SARVAM_CATALOG_SOURCE =
  "Sarvam AI official Voices catalog (https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices) — 8 approved bulbul:v4-flash voices (4 Male, 4 Female)";

export const SARVAM_SUPPORTED_LANGUAGES = [
  "en-IN",
  "hi-IN",
  "bn-IN",
  "ta-IN",
  "te-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "gu-IN",
  "pa-IN",
  "od-IN",
] as const;

export const SARVAM_SUPPORTED_OUTPUT_FORMATS = [
  "linear16",
  "pcm_s16le",
  "wav",
  "mp3",
  "aac",
  "opus",
  "flac",
  "mulaw",
  "alaw",
] as const;

export const SARVAM_SUPPORTED_SAMPLE_RATES = [8000, 16000, 22050, 24000] as const;

export const APPROVED_VOICE_IDS = [
  "shubh_enhi_ads",
  "aayan_hi_conversational",
  "kabir_hi_conversational",
  "rahul_hi_conversational",
  "kavya_hi_conversational",
  "simran_enhi_customer",
  "ishita_enhi_companion",
  "ritu_hi_customer",
] as const;

export type ApprovedVoiceId = (typeof APPROVED_VOICE_IDS)[number];

/**
 * Legacy bulbul:v3 short names (blocked on bulbul:v4-flash and removed from selectable catalog).
 */
export const LEGACY_INCOMPATIBLE_SPEAKERS = [
  "shubh",
  "aditya",
  "ritu",
  "priya",
  "neha",
  "rahul",
  "pooja",
  "rohan",
  "simran",
  "kavya",
  "amit",
  "dev",
  "ishita",
  "shreya",
  "ratan",
  "varun",
  "manan",
  "sumit",
  "roopa",
  "kabir",
  "aayan",
  "ashutosh",
  "advait",
  "anand",
  "tanya",
  "tarun",
  "sunny",
  "mani",
  "gokul",
  "vijay",
  "shruti",
  "suhani",
  "mohit",
  "kavitha",
  "rehan",
  "soham",
  "rupali",
] as const;

/** Only live selectable TTS model: sarvam + bulbul:v4-flash. */
export const TTS_MODELS: readonly TtsModelDefinition[] = [
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    displayName: "Sarvam Bulbul v4 Flash",
    defaultVoiceId: "shubh_enhi_ads",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
];

export const REMOVED_UNSUPPORTED_MODELS = [
  {
    provider: "sarvam",
    modelId: "bulbul:v2",
    status: "REMOVED" as const,
    reason:
      "Sarvam Bulbul v2 has been removed from live TTS offerings and is excluded from selectable models.",
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v3",
    status: "REMOVED" as const,
    reason:
      "Sarvam Bulbul v3 is excluded by the strict 4-voice bulbul:v4-flash allowlist policy.",
  },
] as const;

const APPROVED_VOICE_ENTRIES: readonly VoiceCompatibilityEntry[] = [
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "shubh_enhi_ads",
    displayName: "Shubh",
    gender: "Male",
    style: "ads",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "aayan_hi_conversational",
    displayName: "Aayan",
    gender: "Male",
    style: "conversational",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "kabir_hi_conversational",
    displayName: "Kabir",
    gender: "Male",
    style: "conversational",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "rahul_hi_conversational",
    displayName: "Rahul",
    gender: "Male",
    style: "conversational",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "kavya_hi_conversational",
    displayName: "Kavya",
    gender: "Female",
    style: "conversational",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "simran_enhi_customer",
    displayName: "Simran",
    gender: "Female",
    style: "customer",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "ishita_enhi_companion",
    displayName: "Ishita",
    gender: "Female",
    style: "companion",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
  {
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: "ritu_hi_customer",
    displayName: "Ritu",
    gender: "Female",
    style: "customer",
    primaryLanguage: "hi-IN",
    supportedLanguages: SARVAM_SUPPORTED_LANGUAGES,
    supportedOutputFormats: SARVAM_SUPPORTED_OUTPUT_FORMATS,
    supportedSampleRates: SARVAM_SUPPORTED_SAMPLE_RATES,
    status: "COMPATIBLE",
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
  },
];

export interface VoiceRegistryEntry {
  voiceId: string;
  displayName: string;
  gender: "male" | "female";
  provider: "sarvam";
  model: "bulbul:v4-flash";
  languageSupport: readonly string[];
  active: boolean;
  isDefault: boolean;
  status: CompatibilityStatus;
}

export const VOICE_REGISTRY: readonly VoiceRegistryEntry[] = APPROVED_VOICE_ENTRIES.map((v) => ({
  voiceId: v.voiceId,
  displayName: v.displayName,
  gender: v.gender === "Female" ? "female" : "male",
  provider: "sarvam",
  model: "bulbul:v4-flash",
  languageSupport: v.supportedLanguages,
  active: v.status === "COMPATIBLE",
  isDefault: v.voiceId === "shubh_enhi_ads",
  status: v.status,
}));

export function getVoiceRegistry(filter?: { gender?: "male" | "female"; activeOnly?: boolean }): VoiceRegistryEntry[] {
  return VOICE_REGISTRY.filter((v) => {
    if (filter?.gender && v.gender !== filter.gender) return false;
    if (filter?.activeOnly && !v.active) return false;
    return true;
  });
}

export const VOICE_COMPATIBILITY_CATALOG: readonly VoiceCompatibilityEntry[] = [
  ...APPROVED_VOICE_ENTRIES,
  ...LEGACY_INCOMPATIBLE_SPEAKERS.map((speaker) => ({
    provider: "sarvam",
    modelId: "bulbul:v4-flash",
    voiceId: speaker,
    displayName: `${speaker} (legacy v3)`,
    gender: "Male" as const,
    style: "legacy",
    primaryLanguage: "hi-IN",
    supportedLanguages: [] as const,
    supportedOutputFormats: [] as const,
    supportedSampleRates: [] as const,
    status: "INCOMPATIBLE" as const,
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    lastVerifiedAt: VERIFIED_AT,
    reason: `Speaker "${speaker}" is a legacy bulbul:v3 short name and is rejected with HTTP 400 by bulbul:v4-flash.`,
  })),
];

export function parseAllowedVoicesEnv(raw?: string | null): Set<string> {
  if (!raw || !raw.trim()) {
    return new Set(APPROVED_VOICE_IDS);
  }
  const approvedSet = new Set<string>(APPROVED_VOICE_IDS);
  const parsed = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => approvedSet.has(s));
  return new Set(parsed.length > 0 ? parsed : APPROVED_VOICE_IDS);
}

export interface CompatibilityValidationInput {
  provider: string;
  modelId: string;
  voiceId: string;
  languageCode?: string | null;
  outputFormat?: string | null;
  sampleRate?: number | null;
  allowedVoicesCsv?: string | null;
}

export interface CompatibilityValidationResult {
  compatible: boolean;
  status: CompatibilityStatus;
  reason: string;
  entry?: VoiceCompatibilityEntry;
}

export function validateTtsCompatibility(
  input: CompatibilityValidationInput
): CompatibilityValidationResult {
  const provider = input.provider.trim().toLowerCase();
  const modelId = input.modelId.trim();
  const voiceId = input.voiceId.trim();

  if (!provider || !modelId || !voiceId) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: "Provider, modelId, and voiceId are all required.",
    };
  }

  const removed = REMOVED_UNSUPPORTED_MODELS.find(
    (m) => m.provider === provider && m.modelId === modelId
  );
  if (removed) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: removed.reason,
    };
  }

  const model = TTS_MODELS.find(
    (m) => m.provider.toLowerCase() === provider && m.modelId === modelId
  );
  if (!model) {
    return {
      compatible: false,
      status: "UNKNOWN",
      reason: `Unknown provider/model combination: ${provider} + ${modelId}. Only sarvam + bulbul:v4-flash is permitted.`,
    };
  }

  const entry = VOICE_COMPATIBILITY_CATALOG.find(
    (e) =>
      e.provider.toLowerCase() === provider &&
      e.modelId === modelId &&
      e.voiceId === voiceId
  );

  if (!entry) {
    return {
      compatible: false,
      status: "UNKNOWN",
      reason: `Voice "${voiceId}" is not in the 8-voice allowlist (${APPROVED_VOICE_IDS.join(", ")}).`,
    };
  }

  if (entry.status !== "COMPATIBLE") {
    return {
      compatible: false,
      status: entry.status,
      reason:
        entry.status === "DOCUMENTED_UNVERIFIED"
          ? `Voice "${voiceId}" is DOCUMENTED_UNVERIFIED and blocked by the verified-voices-only policy. Only live-verified voices (shubh_enhi_ads) are permitted.`
          : (entry.reason ?? `Voice "${voiceId}" is ${entry.status} with ${provider} (${modelId}).`),
      entry,
    };
  }

  const allowedSet = parseAllowedVoicesEnv(
    input.allowedVoicesCsv ?? process.env.SARVAM_ALLOWED_VOICES
  );
  if (!allowedSet.has(voiceId)) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: `Voice "${voiceId}" is not enabled in SARVAM_ALLOWED_VOICES.`,
      entry,
    };
  }

  if (input.languageCode && !entry.supportedLanguages.includes(input.languageCode)) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: `Language "${input.languageCode}" is not supported by ${provider} (${modelId}) + "${voiceId}".`,
      entry,
    };
  }

  if (
    input.outputFormat &&
    !entry.supportedOutputFormats.includes(input.outputFormat.trim().toLowerCase())
  ) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: `Audio format "${input.outputFormat}" is not supported by ${provider} (${modelId}).`,
      entry,
    };
  }

  if (
    input.sampleRate !== undefined &&
    input.sampleRate !== null &&
    !entry.supportedSampleRates.includes(input.sampleRate)
  ) {
    return {
      compatible: false,
      status: "INCOMPATIBLE",
      reason: `Sample rate ${input.sampleRate} Hz is not supported by ${provider} (${modelId}).`,
      entry,
    };
  }

  return {
    compatible: true,
    status: entry.status,
    reason:
      entry.status === "COMPATIBLE"
        ? `Live-verified compatible: ${provider} + ${modelId} + ${voiceId}`
        : `Officially documented (unverified live) for ${provider} + ${modelId}: ${voiceId}`,
    entry,
  };
}

export function listCompatibleVoices(filter: {
  provider?: string;
  modelId?: string;
  languageCode?: string;
  allowedVoicesCsv?: string | null;
} = {}): VoiceCompatibilityEntry[] {
  const provider = filter.provider?.trim().toLowerCase();
  const modelId = filter.modelId?.trim();
  const languageCode = filter.languageCode?.trim();
  const allowedSet = parseAllowedVoicesEnv(
    filter.allowedVoicesCsv ?? process.env.SARVAM_ALLOWED_VOICES
  );

  return APPROVED_VOICE_ENTRIES.filter((e) => {
    if (e.status !== "COMPATIBLE") return false;
    if (!allowedSet.has(e.voiceId)) return false;
    if (provider && e.provider.toLowerCase() !== provider) return false;
    if (modelId && e.modelId !== modelId) return false;
    if (languageCode && !e.supportedLanguages.includes(languageCode)) return false;
    return true;
  });
}

export function getCompatibilityMatrixSummary() {
  const compatibleVoices = listCompatibleVoices();
  const liveVerified = compatibleVoices.filter((e) => e.status === "COMPATIBLE").length;
  const documentedUnverified = compatibleVoices.filter(
    (e) => e.status === "DOCUMENTED_UNVERIFIED"
  ).length;
  const incompatible = VOICE_COMPATIBILITY_CATALOG.filter((e) => e.status === "INCOMPATIBLE").length;

  return {
    providers: ["sarvam"],
    models: TTS_MODELS,
    removedModels: REMOVED_UNSUPPORTED_MODELS,
    allowedVoiceIds: [...APPROVED_VOICE_IDS],
    evidenceSource: OFFICIAL_SARVAM_CATALOG_SOURCE,
    counts: {
      providers: 1,
      models: TTS_MODELS.length,
      allowedVoices: compatibleVoices.length,
      liveVerified,
      documentedUnverified,
      incompatible,
    },
  };
}
