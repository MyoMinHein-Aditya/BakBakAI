import type { CallStatus } from "@/shared/types/common";

/**
 * Developer-controlled active voice provider.
 * Customers never see or choose the underlying provider.
 */
export type VoiceProviderName = "bolna" | "sarvam" | "demo";

/**
 * Exactly five customer-facing logical voice packs.
 * Mapped server-side to provider-specific voice IDs.
 */
export type VoicePack =
  | "adult_male"
  | "adult_female"
  | "child_male"
  | "child_female"
  | "custom";

export const VOICE_PACKS: readonly VoicePack[] = [
  "adult_male",
  "adult_female",
  "child_male",
  "child_female",
  "custom",
] as const;

export const VOICE_PACK_LABELS: Record<VoicePack, string> = {
  adult_male: "Adult Male",
  adult_female: "Adult Female",
  child_male: "Child Male",
  child_female: "Child Female",
  custom: "Custom Voice",
};

/**
 * Internal product-level RSVP classification used for reporting/extraction.
 */
export type NormalizedRsvpOutcome =
  | "ATTENDING"
  | "NOT_ATTENDING"
  | "PENDING"
  | "UNKNOWN";

export interface ProviderCapabilities {
  outboundCalling: boolean;
  webhooks: boolean;
  voiceCloning: boolean;
  callStatusPolling: boolean;
  supportedVoicePacks: VoicePack[];
  supportedModels: string[];
}

export interface ScriptTemplateVariables {
  guestName?: string | null;
  hostName?: string | null;
  eventName?: string | null;
  eventType?: string | null;
  eventDate?: string | null;
  eventTime?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  venue?: string | null;
  eventDescription?: string | null;
  agentGender?: "female" | "male" | null;
}

export interface NormalizedAgentInput {
  eventId: string;
  agentName: string;
  prompt: string;
  welcomeMessage?: string;
  languageCode: string;
  voicePack: VoicePack;
  customVoiceId?: string;
  webhookUrl?: string;
}

export interface NormalizedAgentResult {
  provider: VoiceProviderName;
  providerAgentId: string;
  agentName: string;
}

export interface NormalizedCallInput {
  callJobId: string;
  attemptNo: number;
  idempotencyKey: string;
  eventId: string;
  guestId: string;
  providerAgentId?: string;
  recipientPhoneE164: string;
  guestName: string | null;
  promptTemplate: string;
  variables: ScriptTemplateVariables;
  voicePack: VoicePack;
  customVoiceId?: string;
  languageCode: string;
  llmModel?: string;
  scheduledAtIso?: string;
}

export interface NormalizedCallResult {
  provider: VoiceProviderName;
  providerCallId: string;
  status: CallStatus;
  rawStatus: string;
  queued: boolean;
}

export interface NormalizedCallStatus {
  provider: VoiceProviderName;
  providerCallId: string;
  status: CallStatus;
  rawStatus: string;
  durationSeconds?: number;
  transcript?: string;
  recordingUrl?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface NormalizedWebhookEvent {
  provider: VoiceProviderName;
  providerEventId: string;
  providerCallId: string;
  status: CallStatus;
  rawStatus: string;
  durationSeconds?: number;
  transcript?: string;
  recordingUrl?: string;
  extractedData?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  rawPayload: unknown;
}

export interface VoiceProvider {
  readonly name: VoiceProviderName;
  readonly capabilities: ProviderCapabilities;

  createAgent?(input: NormalizedAgentInput): Promise<NormalizedAgentResult>;
  updateAgent?(providerAgentId: string, input: NormalizedAgentInput): Promise<NormalizedAgentResult>;
  createCall(input: NormalizedCallInput): Promise<NormalizedCallResult>;
  getCallStatus?(providerCallId: string): Promise<NormalizedCallStatus>;
  endCall?(providerCallId: string): Promise<void>;
  normalizeWebhook(
    payload: unknown,
    headers: Record<string, string | undefined>
  ): Promise<NormalizedWebhookEvent>;
}

/**
 * Safely interpolates both single-brace (`{guest_name}`) and double-brace
 * (`{{customer_name}}`, `{{name}}`) placeholders so literal template tokens
 * are never spoken aloud to guests.
 */
export function interpolateScriptTemplate(
  template: string,
  variables: ScriptTemplateVariables
): string {
  const map: Record<string, string> = {
    guest_name: variables.guestName?.trim() || "Guest",
    customer_name: variables.guestName?.trim() || "Guest",
    name: variables.guestName?.trim() || "Guest",
    host_name: variables.hostName?.trim() || "your host",
    event_name: variables.eventName?.trim() || "the event",
    event_date: variables.eventDate?.trim() || "",
    event_time: variables.eventTime?.trim() || "",
    venue: variables.venue?.trim() || "",
  };

  return template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
      const normalized = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(map, normalized) ? (map[normalized] ?? "") : match;
    })
    .replace(/\{\s*([a-zA-Z0-9_]+)\s*\}/g, (match, key: string) => {
      const normalized = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(map, normalized) ? (map[normalized] ?? "") : match;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}
