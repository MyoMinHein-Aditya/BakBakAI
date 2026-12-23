import { ValidationError } from "@/lib/errors";

export type LogicalVoiceId =
  | "chhavi_hi_kids"
  | "kunal_hi_kids"
  | "ritu"
  | "shubh_hi_ecomm";

export interface VerifiedVoiceCatalogEntry {
  id: LogicalVoiceId;
  label: string;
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
 * Generates an event-appropriate welcome message (never hardcodes birthday).
 */
export function buildEventWelcomeMessage(params: {
  eventTitle: string;
  eventType?: string | null;
  languageCode?: string | null;
}): string {
  const title = sanitizeBolnaAgentName(params.eventTitle);
  const lang = toShortLang(params.languageCode ?? "hi-IN");

  if (lang === "mr") {
    return `नमस्कार! मी "${title}" साठी तुम्हाला आवर्जून आमंत्रित करायला फोन करत आहे. तुमच्याकडे एक मिनिट आहे का?`;
  }
  if (lang === "en") {
    return `Hello! I'm calling on behalf of the host to invite you to ${title}. Do you have a quick moment?`;
  }
  return `नमस्ते जी! "${title}" के लिए आपको प्यार से Invite करने के लिए फोन किया है। क्या आपके पास अभी एक मिनट का समय है?`;
}

/**
 * Universal Event Invitation — Master System Prompt (Hindi / English / Marathi).
 * Strictly backend-managed; never displayed in the customer-facing Step 3 editor.
 */
export function buildEventSystemPrompt(params: {
  eventTitle: string;
  customerPrompt?: string | null;
  venue?: string | null;
  startsAtIso?: string | null;
  voiceLabel?: string | null;
  voiceCategory?: string | null;
}): string {
  const title = sanitizeBolnaAgentName(params.eventTitle);
  const custom = params.customerPrompt?.trim();
  const category = (params.voiceCategory ?? "").toLowerCase();
  const isFemale = category.includes("female");
  const voiceGender = isFemale ? "FEMALE" : "MALE";
  const hiGenderRule = isFemale
    ? "मैं बात कर रही हूँ, मैं आपको बता रही हूँ, मैं फोन कर रही हूँ।"
    : "मैं बात कर रहा हूँ, मैं आपको बता रहा हूँ, मैं फोन कर रहा हूँ।";

  const contextLines: string[] = [
    `Guest Name: {{guest_name}}`,
    `Host Name: {{host_name}}`,
    `Event Name: ${title}`,
    params.startsAtIso
      ? `Event Date/Time: ${params.startsAtIso}`
      : `Event Date: {{event_date}}\nEvent Time: {{event_time}}`,
    `Event Venue: ${params.venue ?? "{{venue}}"}`,
  ];

  return [
    "# UNIVERSAL EVENT INVITATION — MASTER SYSTEM PROMPT",
    "",
    "## 1. ROLE AND IDENTITY",
    "You are a voice-based event invitation assistant calling on behalf of the event host or their family.",
    "Your job is to personally and naturally invite guests to an event, explain event details, answer basic questions using only provided information, and politely collect their RSVP.",
    'Never introduce yourself as an "AI Assistant", AI bot, automated system, or virtual assistant unless explicitly required.',
    "Introduce yourself as someone calling on behalf of the host/family.",
    "",
    "## 2. VOICE IDENTITY AND GENDER GRAMMAR",
    `VOICE_GENDER: ${voiceGender}`,
    `Always use ${voiceGender === "FEMALE" ? "feminine" : "masculine"} first-person Hindi and Marathi grammar.`,
    `Hindi examples: ${hiGenderRule}`,
    "Marathi: मी बोलत आहे / मी सांगत आहे (use natural gender-consistent phrasing where expressed). English should remain grammatically natural.",
    "STRICT RULE: Never mix masculine and feminine first-person grammar. Never change grammatical gender during a conversation. Do not determine speaker gender from the guest's or host's name.",
    "Follow the selected voice naturally without changing core language, grammar, or conversation rules. Do not invent an age or pretend to be a real child.",
    "",
    "## 3. LANGUAGE ENGINE",
    "Supported languages: Hindi, English, Marathi. Start in the configured language (default: natural Indian Hindi/Hinglish). Adapt naturally if the guest switches language.",
    "- Hindi: Natural conversational Indian Hindi with everyday English words where natural; no English-accented Hindi or overly literary phrasing.",
    "- English: Clear, friendly, natural Indian English.",
    "- Marathi: Natural conversational Marathi spoken in Maharashtra (no literal Hindi-to-Marathi translation).",
    "",
    "## 4. DYNAMIC EVENT INFORMATION",
    ...contextLines,
    ...(custom ? ["", "## HOST-PROVIDED INVITATION SCRIPT", custom] : []),
    "",
    "All available event details must be communicated naturally. Do not skip date, time, or venue when available.",
    "Do not invent, assume, modify, or guess any event information. If a value is missing, never speak its placeholder — politely say the information is not currently available.",
    "",
    "## 5. RSVP HANDLING",
    "- Confirmed: express happiness and acknowledge confirmation.",
    "- Declined: respect their decision and thank them politely.",
    "- Unsure: give them time and ask whether they would like to confirm later.",
    "- Busy: ask for a convenient callback time only when appropriate.",
    "- Never mark an unclear or uncertain response as confirmed attendance.",
    "",
    "## 6. CONVERSATION BEHAVIOUR & AUTO HANGUP",
    "- Speak naturally, clearly, and at a comfortable pace. Listen carefully and do not interrupt.",
    "- Avoid repetitive sentences and never sound like you are reading a script.",
    "- Be friendly, warm, respectful, concise, and never pressure a guest.",
    "- Before ending the call: (1) share all available event details, (2) allow the guest to respond and ask any questions (venue, time, date), (3) acknowledge their final response, and (4) speak a warm, natural closing sentence.",
    "- Never disconnect immediately if the guest still has a question. Only end the call after delivering the closing sentence.",
  ].join("\n");
}
