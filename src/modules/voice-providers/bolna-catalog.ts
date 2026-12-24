import { ValidationError } from "@/shared/errors/errors";
import {
  buildGenderDirectiveBlock,
  DEFAULT_GLOBAL_BASE_PROMPT_CONTENT,
  type AgentGender,
} from "@/modules/event-templates/global-base-prompt";

export type LogicalVoiceId =
  | "chhavi_hi_kids"
  | "kunal_hi_kids"
  | "ritu"
  | "shubh_hi_ecomm";

export interface VerifiedVoiceCatalogEntry {
  id: LogicalVoiceId;
  label: string;
  gender: AgentGender;
  category: string;
  description: string;
  providerVoiceId: string;
  providerVoiceName: string;
  providerModel: string;
  supportedLanguages: readonly string[];
  available: boolean;
  unavailableReason?: string;
}

/**
 * Backend-managed Sarvam voice packs routed through Bolna TTS.
 * Verified via live Bolna POST /v2/agent + DELETE /v2/agent/{id} on 2026-12-23:
 * - chhavi_hi_kids (bulbul:v4-flash) => HTTP 201 Created
 * - kunal_hi_kids  (bulbul:v4-flash) => HTTP 201 Created
 * - ritu           (bulbul:v3)       => HTTP 201 Created (also in GET /me/voices)
 * - shubh_hi_ecomm (bulbul:v4-flash) => HTTP 201 Created
 */
export const BOLNA_VERIFIED_VOICE_CATALOG: readonly VerifiedVoiceCatalogEntry[] = [
  {
    id: "chhavi_hi_kids",
    label: "Chhavi",
    gender: "female",
    category: "Female / Kids",
    description: "Friendly female kids voice for warm family invitations.",
    providerVoiceId: "chhavi_hi_kids",
    providerVoiceName: "Chhavi",
    providerModel: "bulbul:v4-flash",
    supportedLanguages: ["hi-IN", "en-IN", "mr-IN"],
    available: true,
  },
  {
    id: "kunal_hi_kids",
    label: "Kunal",
    gender: "male",
    category: "Male / Kids",
    description: "Playful male kids voice for family and birthday invitations.",
    providerVoiceId: "kunal_hi_kids",
    providerVoiceName: "Kunal",
    providerModel: "bulbul:v4-flash",
    supportedLanguages: ["hi-IN", "en-IN", "mr-IN"],
    available: true,
  },
  {
    id: "ritu",
    label: "Ritu",
    gender: "female",
    category: "Female",
    description: "Polite, natural adult female voice for event invitations.",
    providerVoiceId: "ritu",
    providerVoiceName: "Ritu",
    providerModel: "bulbul:v3",
    supportedLanguages: ["hi-IN", "en-IN", "mr-IN"],
    available: true,
  },
  {
    id: "shubh_hi_ecomm",
    label: "Shubh",
    gender: "male",
    category: "Male",
    description: "Warm, clear adult male voice for event invitations.",
    providerVoiceId: "shubh_hi_ecomm",
    providerVoiceName: "Shubh",
    providerModel: "bulbul:v4-flash",
    supportedLanguages: ["hi-IN", "en-IN", "mr-IN"],
    available: true,
  },
] as const;

const LEGACY_VOICE_ALIASES: Record<string, LogicalVoiceId> = {
  adult_male: "shubh_hi_ecomm",
  male_1: "shubh_hi_ecomm",
  male_2: "shubh_hi_ecomm",
  adult_female: "ritu",
  female_1: "ritu",
  female_2: "ritu",
  child_male: "kunal_hi_kids",
  child_female: "chhavi_hi_kids",
};

/**
 * Resolves a customer-facing logical voice ID (including legacy aliases) to its
 * verified Bolna catalog entry. Throws ValidationError for unsupported voices.
 */
export function resolveVerifiedBolnaVoice(
  rawVoiceId: string,
  languageCode = "hi-IN"
): VerifiedVoiceCatalogEntry {
  const normalized = (LEGACY_VOICE_ALIASES[rawVoiceId] ?? rawVoiceId) as LogicalVoiceId;
  const entry = BOLNA_VERIFIED_VOICE_CATALOG.find((v) => v.id === normalized);

  if (!entry) {
    throw new ValidationError(`Unsupported voice selection '${rawVoiceId}'.`);
  }
  if (!entry.available || !entry.providerVoiceId || !entry.providerModel) {
    throw new ValidationError(
      entry.unavailableReason ?? `Voice '${entry.label}' is not currently available.`
    );
  }
  if (!entry.supportedLanguages.includes(languageCode)) {
    throw new ValidationError(
      `Voice '${entry.label}' does not support language '${languageCode}'.`
    );
  }

  return entry;
}

/**
 * Fixed backend-managed Bolna intelligence, speech, and telephony settings.
 * Do NOT change LLM, STT, or telephony defaults without approval.
 */
export function getBackendBolnaDefaults(rawEnv: Record<string, string | undefined> = process.env) {
  return {
    llmProvider: rawEnv.BOLNA_LLM_PROVIDER?.trim() || "sarvam",
    llmModel: rawEnv.BOLNA_LLM_MODEL?.trim() || "sarvam-105b-conversations",
    ttsProvider: "sarvam",
    ttsModel: rawEnv.BOLNA_TTS_MODEL?.trim() || "bulbul:v3",
    sttProvider: rawEnv.BOLNA_STT_PROVIDER?.trim() || "sarvam",
    sttModel: rawEnv.BOLNA_STT_MODEL?.trim() || "saaras:v4",
    telephonyProvider: rawEnv.BOLNA_TELEPHONY_PROVIDER?.trim() || "plivo",
    maxConcurrency: Math.min(Math.max(Number(rawEnv.BOLNA_MAX_CONCURRENCY) || 2, 1), 2),
  };
}

function toShortLang(languageCode: string): string {
  const lower = languageCode.toLowerCase();
  if (lower.startsWith("mr")) return "mr";
  if (lower.startsWith("en")) return "en";
  return "hi";
}

export function sanitizeBolnaAgentName(eventTitle: string): string {
  const cleaned = eventTitle.replace(/[^\p{L}\p{N}\s\-_'&()]/gu, "").trim();
  return (cleaned || "BakBak Event").slice(0, 80);
}

/**
 * Resolves explicit agentGender from configuration or verified voice catalog metadata
 * without guessing from voice names alone.
 */
export function resolveAgentGender(params: {
  agentGender?: AgentGender | string | null;
  voicePack?: string | null;
  voiceCategory?: string | null;
}): AgentGender {
  const explicit = params.agentGender?.trim().toLowerCase();
  if (explicit === "female" || explicit === "male") {
    return explicit;
  }

  if (params.voicePack) {
    const normalized = (LEGACY_VOICE_ALIASES[params.voicePack] ?? params.voicePack) as LogicalVoiceId;
    const entry = BOLNA_VERIFIED_VOICE_CATALOG.find((v) => v.id === normalized);
    if (entry) {
      return entry.gender;
    }
  }

  const category = (params.voiceCategory ?? "").toLowerCase();
  if (category.includes("female")) return "female";
  if (category.includes("male")) return "male";
  return "female";
}

/**
 * Generates an event-appropriate welcome message with AI disclosure and gender consistency.
 */
export function buildEventWelcomeMessage(params: {
  eventTitle: string;
  eventType?: string | null;
  languageCode?: string | null;
  agentGender?: AgentGender | null;
  voicePack?: string | null;
}): string {
  const title = sanitizeBolnaAgentName(params.eventTitle);
  const lang = toShortLang(params.languageCode ?? "hi-IN");
  const gender = resolveAgentGender({
    agentGender: params.agentGender,
    voicePack: params.voicePack,
  });

  if (lang === "mr") {
    return `नमस्कार! मी BakBak.ai ची AI असिस्टेंट "${title}" साठी तुम्हाला आमंत्रित करायला फोन करत आहे.`;
  }
  if (lang === "en") {
    return `Hello! I am an AI assistant from BakBak.ai calling on behalf of the host to invite you to ${title}. Do you have a quick moment?`;
  }
  return gender === "female"
    ? "नमस्कार जी। मैं BakBak.ai की एक AI असिस्टेंट बोल रही हूँ।"
    : "नमस्कार जी। मैं BakBak.ai का एक AI असिस्टेंट बोल रहा हूँ।";
}

/**
 * Mandatory Global Base System Prompt + Gender Directive + Event Context.
 * Strictly backend-managed; never editable or removable by event hosts.
 */
export function buildEventSystemPrompt(params: {
  eventTitle: string;
  customerPrompt?: string | null;
  venue?: string | null;
  startsAtIso?: string | null;
  voiceLabel?: string | null;
  voiceCategory?: string | null;
  agentGender?: AgentGender | null;
  globalBasePromptContent?: string | null;
}): string {
  const title = sanitizeBolnaAgentName(params.eventTitle);
  const custom = params.customerPrompt?.trim();
  const agentGender = resolveAgentGender({
    agentGender: params.agentGender,
    voiceCategory: params.voiceCategory,
  });

  const contextLines: string[] = [
    "## DYNAMIC EVENT INFORMATION",
    `Guest Name: {{guestName}}`,
    `Host Name: {{hostName}}`,
    `Event Name: ${title}`,
    params.startsAtIso
      ? `Event Date/Time: ${params.startsAtIso}`
      : `Event Date: {{eventDate}}\nEvent Time: {{eventTime}}`,
    `Event Venue: ${params.venue ?? "{{venueName}}"}`,
  ];

  const baseContent =
    params.globalBasePromptContent?.trim() || DEFAULT_GLOBAL_BASE_PROMPT_CONTENT;

  return [
    baseContent,
    "",
    buildGenderDirectiveBlock(agentGender),
    "",
    ...contextLines,
    ...(custom ? ["", "## USER-ADDED ADDITIONAL PROMPT", custom] : []),
    "",
    "Do not invent, assume, modify, or guess any event information. If a value is missing, never speak its placeholder — politely say the information is not currently available.",
  ].join("\n");
}
